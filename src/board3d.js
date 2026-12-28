import {boardInteraction} from './board-interaction.js';
import {portHitShape,spriteOpaqueAt} from './visuals/sprite-hit.js';
import {roadSiteHeight} from './visuals/road-geometry.js';
import {AnimationStutterMonitor,normalizeQuality,boardPixelRatio} from './graphics-quality.js';
import {SceneClock, HOME_DAY_MS} from './visuals/day-night.js';
import {createPostprocessing} from './visuals/postprocessing.js';
import {createNightLights,coastalLights} from './visuals/night-lights.js';
import {createRoadLights} from './visuals/road-lights.js';
import {portGeometry} from './ports.js';
import {ROBBER_URL,createRobberHighlight} from './visuals/robber.js';
import {BoardModels, ARCHITECTURE_URL, PIER_URL, TERRAIN_URL, buildingAsset} from './visuals/board-models.js';
import {TERRAIN_SURFACE,terrainFitPoints} from './visuals/terrain-readability.js';
import {NUMBER_TOKEN_RADIUS,addNumberTokens,orientNumberTokens} from './visuals/number-tokens.js';
import {ProgressiveTerrain} from './visuals/progressive-terrain.js';
import {LivingIsland,oceanScale} from './visuals/living-island.js';
import {createBoardEnvironment} from './visuals/board-environment.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LABELS } from '../shared/board.js';
import { resourceIllustration } from './icons.js';
import { BoardAssets, Batches, buildTerrain, clearLayer } from './terrain.js';
import { boardFrame } from './board-frame.js';
import { feedbackPoints, planActionCamera } from './action-camera.js';
import { feedbackAnchor, mapViewKey } from './map-feedback.js';
import { addRoadNetwork, addBoardBuildings } from './pieces.js';
import {createHomePieces} from './visuals/home-pieces.js';
import {DiceTray3D} from './visuals/dice3d.js';
import {createPivotFrame,applyPivotTransform,roadStretchScale,buildingDropTransform,robberHopPose,blockedTileShakeOffset,
  ROAD_STRETCH_DURATION,buildingDropDuration,ROBBER_HOP_DURATION,BLOCKED_SHAKE_DURATION} from './visuals/piece-animations.js';
import { ORBIT_SECONDS, SHOWCASE_SETTLED_SECONDS, showcasePose, showcaseEnvelope } from './home-showcase.js';

export const IDLE_AFTER_MS=15_000;
// Reserve the endpoints for completely hidden and fully settled buildings.
const shadowHeight=value=>value===0?0:value===1?16:Math.max(1,Math.min(15,Math.round(value*16)));
const demoLevel=({city,village})=>city>=.99?2:village>=.99?1:0;
const cameraViewFields=['enabled','fullWidth','fullHeight','offsetX','offsetY','width','height'];
const hintHeights=[.90,.92,.86];
const isPlacement=mode=>mode==='settlement'||mode==='road'||mode==='city';
const numberOutline=Array.from({length:28},(_,i)=>{
  const angle=i*Math.PI/14;
  return [NUMBER_TOKEN_RADIUS*Math.sin(angle),NUMBER_TOKEN_RADIUS*Math.cos(angle)];
});
export function resolveDiagnosticsEnabled(){
  const query=new URLSearchParams(globalThis.location?.search);
  const switches=query.getAll('boardDebug');
  if(switches.includes('0'))return false;
  if(switches.includes('1')||query.getAll('debug').includes('1'))return true;
  return typeof globalThis.__CATAN_BOARD_DEBUG__==='boolean'?globalThis.__CATAN_BOARD_DEBUG__:Boolean(globalThis.navigator?.webdriver);
}

function gableRoof(){
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([
    -.5,-.5,.5,.5,-.5,.5,0,.5,.5, .5,-.5,-.5,-.5,-.5,-.5,0,.5,-.5,
    -.5,-.5,-.5,-.5,-.5,.5,0,.5,.5, -.5,-.5,-.5,0,.5,.5,0,.5,-.5,
    .5,-.5,.5,.5,-.5,-.5,0,.5,-.5, .5,-.5,.5,0,.5,-.5,0,.5,.5,
    -.5,-.5,-.5,.5,-.5,-.5,.5,-.5,.5, -.5,-.5,-.5,.5,-.5,.5,-.5,-.5,.5,
  ],3));geometry.computeVertexNormals();return geometry;
}

export class Board {
  constructor(container,onSelect,onHover,{quality='cinematic'}={}) {
    this.container=container;this.onSelect=onSelect;this.onHover=onHover;
    this.diagnosticsEnabled=resolveDiagnosticsEnabled();
    this.demoRoadReveals=new Map();this.demoShadowState=null;this.lastDemoSnapshot=null;
    this.sceneTimer=0;this.sceneIntervalMs=0;this.ambientTimer=0;this.ambientLast=0;
    this.lastActivityAt=performance.now();this.idleAfterMs=IDLE_AFTER_MS;
    this.contextLost=false;this.contextLostTimer=0;this.contextLostTimeoutMs=6000;
    this.frame=0;this.visible=true;this.quality=normalizeQuality(quality);this.lowPower=this.quality==='smooth';this.stutter=new AnimationStutterMonitor();this.stutter.suspend(performance.now());
    this.metrics={renders:0,landBuilds:0,pieceBuilds:0,roadBuilds:0,buildingBuilds:0,robberBuilds:0,robberMoves:0,markerBuilds:0,shadowUpdates:0};
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'default'});
    this.assets=new BoardAssets();this.models=new BoardModels({terrainTier:'lod',maxAnisotropy:this.renderer.capabilities.getMaxAnisotropy()});
    this.assets.geometries.roof.dispose();this.assets.geometries.roof=gableRoof();
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color('#b8d8d2');
    this.diceTray=new DiceTray3D({assets:this.assets,scene:this.scene,onWake:()=>this.invalidate()});
    this.pieceAnimations=[];
    this.pieceLocalMatrix=new THREE.Matrix4();this.pieceAnimationMatrix=new THREE.Matrix4();
    this.blockedFxLayer=new THREE.Group();this.harvestFxLayer=new THREE.Group();this.scene.add(this.blockedFxLayer,this.harvestFxLayer);
    this.camera=new THREE.PerspectiveCamera(34,1,.1,150);
    container.append(this.renderer.domElement);
    const canvas=this.renderer.domElement;
    canvas.setAttribute('aria-label','卡坦岛 3D 棋盘，拖动旋转，双指或滚轮缩放；加减键缩放，0 回到全局；也可切换二维棋盘用键盘落子');canvas.tabIndex=0;
    this.controls=new OrbitControls(this.camera,canvas);
    this.controls.enableDamping=!matchMedia('(prefers-reduced-motion:reduce)').matches;
    this.controls.enablePan=false;this.controls.minPolarAngle=.15;this.controls.maxPolarAngle=1.12;
    this.controls.addEventListener('change',()=>{
      if(!this.homeShowcase||!this.ambientEnabled||this.ambientInterrupted)this.invalidate(1000/60);
    });
    this.controls.addEventListener('start',()=>this.cancelFocus());
    this.seaBase=new THREE.Mesh(this.assets.geometries.sea,this.assets.material('sea'));
    this.seaBase.userData.gtaoIgnore=true;
    this.seaBase.position.y=-.04;this.scene.add(this.seaBase);
    this.environment=createBoardEnvironment({scene:this.scene,camera:this.camera,renderer:this.renderer,seaMesh:this.seaBase,invalidate:()=>this.invalidate()});
    this.sun=this.environment.lighting.sun;this.sceneClock=new SceneClock();this.homeSceneElapsed=0;
    this.nightLights=createNightLights(this.scene);
    this.roadLights=createRoadLights(this.scene);
    this.land=new THREE.Group();this.pieces=new THREE.Group();this.markers=new THREE.Group();this.selectionLayer=new THREE.Group();this.feedbackLayer=new THREE.Group();
    this.roadPieces=new THREE.Group();this.buildingPieces=new THREE.Group();this.robberPieces=new THREE.Group();
    this.pieces.add(this.roadPieces,this.buildingPieces,this.robberPieces);
    this.scene.add(this.land,this.pieces,this.markers,this.selectionLayer,this.feedbackLayer);
    for(const layer of [this.markers,this.selectionLayer,this.feedbackLayer,this.blockedFxLayer,this.harvestFxLayer]){
      layer.userData.gtaoIgnore=true;
    }
    this.terrainPresentation=new ProgressiveTerrain(this.models,this.assets,this.land);
    this.livingIsland=new LivingIsland(this.scene,this.models);
    this.createSiteAssets();
    // Painted pieces use depth so their pale plinth cannot draw over a roof or
    // tower. They keep one shared material and do not add mobile shadow passes.
    this.assets.materials.set('pieces',new THREE.MeshStandardMaterial({color:0xffffff,roughness:.62,metalness:.04,flatShading:true}));
    this.raycaster=new THREE.Raycaster();this.pointer=new THREE.Vector2();this.pointers=new Set();
    this.interaction=boardInteraction(this);
    this.events=new AbortController();const options={signal:this.events.signal};
    canvas.addEventListener('webglcontextlost',event=>this.webglcontextlost(event),options);
    canvas.addEventListener('webglcontextrestored',()=>this.webglcontextrestored(),options);
    canvas.addEventListener('pointerdown',()=>{if(this.homeShowcase)this.manualInput();else {this.markActivity();this.cancelFocus();}},{...options,capture:true});
    canvas.addEventListener('wheel',()=>{this.interaction.wheel();this.manualInput();},{...options,capture:true,passive:true});
    canvas.addEventListener('keydown',e=>{
      this.markActivity();
      if(!['+','=','-','0'].includes(e.key))return;e.preventDefault();
      if(e.key==='0'){this.reset();this.onReset?.();}else this.zoomBy(e.key==='-'?.8:1.25);
    },options);
    canvas.addEventListener('pointerdown',e=>{
      this.pointers.add(e.pointerId);this.down=this.pointers.size===1?{id:e.pointerId,x:e.clientX,y:e.clientY}:null;
      if(this.pointers.size===1){this.pointerManual=false;this.selectSite(this.pick(e,e.pointerType==='touch',false));}else {this.pointerManual=true;this.selectSite(null);this.interaction.startPointer();this.manualInput();}
    },options);
    const cancelPointer=e=>{
      if(!this.pointers.delete(e.pointerId))return;
      this.down=null;this.selectSite(null);
      if(!this.pointers.size)this.interaction.endPointer();
    };
    canvas.addEventListener('pointercancel',cancelPointer,options);
    canvas.addEventListener('lostpointercapture',cancelPointer,options);
    canvas.addEventListener('pointerup',e=>{
      this.pointers.delete(e.pointerId);const down=this.down;this.down=null;
      if(!this.pointers.size)this.interaction.endPointer();
      if(!down||down.id!==e.pointerId||this.pointers.size||this.pointerManual||Math.hypot(e.clientX-down.x,e.clientY-down.y)>7)return;
      const target=this.pick(e,e.pointerType==='touch');this.selectSite(target);if(target)this.onSelect(target);else if(!this.ambiguousPick)this.onBlankTap?.();
    },options);
    canvas.addEventListener('pointermove',e=>{
      if(this.pointers.has(e.pointerId))this.markActivity();
      if(this.down&&this.pointers.has(e.pointerId)&&!this.pointerManual&&Math.hypot(e.clientX-this.down.x,e.clientY-this.down.y)>3){this.pointerManual=true;this.selectSite(null);this.interaction.startPointer();this.manualInput();}
      if(e.pointerType==='touch'||this.pointers.size)return;
      const hit=this.hit(e),data=hit?.object.userData,tile=data?.tile;
      const target=this.pick(e,false,false,hit),previous=this.selectedSiteKey;
      this.selectSite(target);canvas.style.cursor=target?'pointer':'grab';
      if(this.selectedSiteKey&&previous!==this.selectedSiteKey)this.markActivity();
      this.onHover(data?.port!==undefined?(data.port==='any'?'普通港口 3:1':`${LABELS[data.port]}港口 2:1`)
        :tile===undefined?'':`${LABELS[this.board.tiles[tile].resource]}${this.board.tiles[tile].number?` · ${this.board.tiles[tile].number} 点生产`:' · 不生产资源'}`);
    },options);
    canvas.addEventListener('pointerleave',()=>{if(!this.pointers.size)this.selectSite(null);},options);
    window.addEventListener('blur',()=>this.stutter.suspend(performance.now()),options);
    window.addEventListener('focus',()=>this.stutter.suspend(performance.now()),options);
    document.addEventListener('visibilitychange',()=>{this.stutter.suspend(performance.now());if(document.hidden){this.clearTransientAnimations();this.update(0);this.environmentLast=0;this.stopFrame();this.stopAmbient();this.stopScene();}else {this.markActivity();this.scheduleAmbient();this.syncScene();this.invalidate();}},options);
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(container);
    this.intersection=new IntersectionObserver(entries=>{
      this.stutter.suspend(performance.now());this.visible=entries[0].isIntersecting;if(this.visible){this.scheduleAmbient();this.syncScene();this.invalidate();}else {this.stopFrame();this.stopAmbient();this.stopScene();}
    });this.intersection.observe(container);
    this.resize();
  }
  createSiteAssets(){
    this.assets.geometries['site-ring']=new THREE.RingGeometry(.095,.125,24);
    this.assets.geometries['site-city-ring']=new THREE.RingGeometry(.225,.25,24);
    // Ground feedback mirrors tokens.css: select/gain #c99b3f, robber #493e57.
    // These are small ground inlays. Depth remains enabled so a nearby roof,
    // tree or rock naturally hides an inlay instead of being crossed by it.
    for(const [key,color,opacity] of [['marker',0xc99b3f,.88],['outline',0xc99b3f,.7],['selected',0xc99b3f,1],['feedback',0xc99b3f,1],['robber-feedback',0x493e57,1]])
      this.assets.materials.set(key,new THREE.MeshBasicMaterial({color,opacity,transparent:opacity<1,depthTest:true,depthWrite:false,toneMapped:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));
  }
  stopFrame() {cancelAnimationFrame(this.frame);this.frame=0;this.animationFrameMs=0;this.stutter.suspend(performance.now());}
  webglcontextlost(event){
    if(this.disposed)return;
    event.preventDefault();
    if(this.contextLost)return;
    this.contextLost=true;
    this.cancelDiceWarmup();
    this.clearTransientAnimations();this.cancelFocus();
    this.stopFrame();this.stopAmbient();this.stopScene();this.environmentLast=0;
    this.contextLostTimer=setTimeout(()=>{
      this.contextLostTimer=0;
      if(this.contextLost&&!this.disposed)this.onContextLostFallback?.();
    },this.contextLostTimeoutMs??6000);
  }
  webglcontextrestored(){
    clearTimeout(this.contextLostTimer);this.contextLostTimer=0;
    if(this.disposed)return;
    this.contextLost=false;
    try{this.restoreContext();}
    catch{this.onContextLostFallback?.();}
  }
  restoreContext(){
    this.environment.restoreContext?.();
    this.postprocessing?.dispose();this.postprocessing=null;
    this.appliedQuality=null;this.sharpBandGrade=null;
    // A GLB can be cached without being attached to the current LOD.
    const textures=new Set(this.assets.textures.values());
    for(const texture of this.diceTray.textures())textures.add(texture);
    const materials=new Set();
    const collect=({material})=>{
      if(Array.isArray(material))material.forEach(part=>materials.add(part));
      else if(material)materials.add(material);
    };
    this.scene.traverse(collect);
    for(const model of this.models.ready.values())model.traverse(collect);
    for(const material of materials){
      for(const value of Object.values(material))if(value?.isTexture&&!value.isRenderTargetTexture)textures.add(value);
    }
    for(const texture of textures)texture.needsUpdate=true;
    this.diceTray.warmed=false;
    this.resize();this.environment.lighting.markDirty();
    this.scheduleDiceWarmup();this.scheduleAmbient();this.syncScene();this.invalidate();
  }
  cancelDiceWarmup(){
    this.cancelPendingWarmup?.();this.cancelPendingWarmup=null;
  }
  scheduleDiceWarmup(){
    if(this.disposed||this.contextLost||this.homeShowcase||!this.board||this.lowPower||this.reducedMotion||!this.diceTray||this.diceTray.warmed){
      this.cancelDiceWarmup();return;
    }
    if(this.cancelPendingWarmup)return;
    const warm=()=>{
      this.cancelPendingWarmup=null;
      // A failed precompile can still fall back to the regular first draw.
      this.diceTray.warm({renderer:this.renderer,camera:this.camera}).catch(()=>{});
    };
    if(typeof requestIdleCallback==='function'){
      const id=requestIdleCallback(warm,{timeout:1500});
      this.cancelPendingWarmup=()=>cancelIdleCallback(id);
    }else{
      const id=setTimeout(warm,180);
      this.cancelPendingWarmup=()=>clearTimeout(id);
    }
  }
  setAmbient(enabled,{reducedMotion=false,sceneEnabled=enabled}={}) {
    if(reducedMotion&&!this.reducedMotion)this.clearTransientAnimations();
    this.reducedMotion=reducedMotion;this.syncEnvironmentQuality();if(reducedMotion)this.environment.update(0,true);
    this.syncWarmLights(this.environment.getState());
    this.autoOrbitEnabled=Boolean(enabled);
    this.ambientEnabled=Boolean(sceneEnabled)&&this.homeShowcase&&!reducedMotion;
    this.controls.enableDamping=!reducedMotion&&!(this.ambientEnabled&&this.autoOrbitEnabled&&!this.ambientInterrupted);
    this.scheduleDiceWarmup();
    if(reducedMotion&&this.demoParts){this.homeTime=SHOWCASE_SETTLED_SECONDS;this.animateDemo(this.homeTime);this.invalidate();}
    if(this.ambientEnabled)this.scheduleAmbient();
    else {this.stopAmbient();this.syncScene();}
  }
  markActivity(now=performance.now()){
    this.lastActivityAt=now;
    if(this.sceneTimer&&this.sceneIntervalMs>1000/(this.mobile?15:18))this.syncScene({render:false});
  }
  schedulerInterval(now=performance.now()){
    if(this.disposed||this.contextLost||globalThis.document?.hidden||!this.visible)return 0;
    if(this.environmentPaused&&!this.environment?.getState?.().transitionActive)return 0;
    if(this.homeShowcase)return this.ambientEnabled?1000/24:0;
    if(this.reducedMotion||this.lowPower)return 0;
    const active=now-this.lastActivityAt<(this.idleAfterMs??IDLE_AFTER_MS)||
      this.pointers?.size||this.focusAnimation||this.hasActiveGameFeel();
    return 1000/(active?(this.mobile?15:18):(this.mobile?6:8));
  }
  stopScene(){
    clearTimeout(this.sceneTimer);this.sceneTimer=0;this.sceneIntervalMs=0;
    this.ambientLast=0;this.livingIsland?.freeze();
  }
  syncEnvironmentQuality(){
    this.environment.setQuality({quality:this.quality,lowPower:this.lowPower,reducedMotion:this.reducedMotion,paused:this.environmentPaused});
  }
  syncWarmLights({night,warmth}){
    const settings={lowPower:this.lowPower,warmth};
    this.models.setNight(night,settings);this.nightLights.setNight(night,settings);this.roadLights.setNight(night,settings);
    this.syncUiAtmosphere(warmth);
  }
  syncUiAtmosphere(warmth=0){
    const root=typeof document!=='undefined'?document.documentElement:null;
    if(!root?.style)return;
    const clamped=Math.max(0,Math.min(1,Number(warmth)||0));
    const quantized=Math.round(clamped*50)/50;
    if(this.uiWarmth===quantized)return;
    this.uiWarmth=quantized;
    root.style.setProperty('--scene-warmth',String(quantized));
    root.dataset.sceneAtmosphere=quantized>=.72?'night':quantized>=.25?'dusk':'day';
  }
  syncScene({render=true,scheduledMs=0}={}){
    if(this.disposed||this.contextLost||!this.latestState||document.hidden||!this.visible){this.stopScene();return;}
    const now=performance.now(),interval=this.schedulerInterval(now);
    const home=this.homeShowcase,hideSmoke=this.lowPower||this.reducedMotion;
    if(home&&interval&&scheduledMs){
      const dt=Math.min(.1,(now-this.ambientLast)/1000);
      this.ambientLast=now;
      this.homeTime+=dt;
      if(this.autoOrbitEnabled&&!this.ambientInterrupted){
        this.homeAngle+=dt*Math.PI*2/ORBIT_SECONDS;
        const radius=this.camera.position.distanceTo(this.controls.target),polar=.78;
        this.controls.target.set(0,0,0);
        this.camera.position.set(Math.sin(this.homeAngle)*Math.sin(polar)*radius,Math.cos(polar)*radius,Math.cos(this.homeAngle)*Math.sin(polar)*radius);
      }
      this.animateDemo(this.homeTime);
      if(!this.sceneOverride)this.homeSceneElapsed+=dt*1000;
    }
    if(!this.sceneOverride){
      const appearance=this.environment.setCycle(home?this.homeSceneElapsed:this.sceneClock.elapsed(now),home?HOME_DAY_MS:undefined);
      this.syncWarmLights(appearance);
    }
    this.livingIsland?.tick(now,{active:Boolean(interval)&&!hideSmoke,hideSmoke});
    if(render)this.invalidate(scheduledMs||interval);
    if(!interval){this.stopScene();return;}
    // A UI refresh must not postpone an already scheduled tick.
    if(this.sceneTimer&&this.sceneIntervalMs===interval)return;
    clearTimeout(this.sceneTimer);
    this.sceneIntervalMs=interval;
    this.sceneTimer=setTimeout(()=>{
      this.sceneTimer=0;
      this.syncScene({scheduledMs:interval});
    },interval);
  }
  syncLivingIsland(){
    const vertices=this.homeShowcase?this.demoVertices||[]:this.board.vertices;
    this.environment.setNightLights?.(coastalLights(this.board,vertices));
    this.livingIsland?.sync(this.terrainPresentation.displayedGroups(),vertices);
  }
  stopAmbient(interrupted=false) {
    this.ambientTimer=0;this.ambientLast=0;
    if(interrupted)this.ambientInterrupted=true;
    if(this.homeShowcase)this.stopScene();
    if(this.renderer?.domElement)this.renderer.domElement.dataset.ambient='stopped';
  }
  scheduleAmbient() {
    if(this.disposed||this.contextLost||!this.homeShowcase||!this.ambientEnabled||document.hidden||!this.visible)return;
    this.renderer.domElement.dataset.ambient=this.autoOrbitEnabled&&!this.ambientInterrupted?'running':'stopped';
    if(!this.ambientLast)this.ambientLast=performance.now();
    this.syncScene({render:false});
  }
  resumeShowcase() {
    if(!this.homeShowcase)return;
    this.ambientInterrupted=false;this.reset({defaultOrientation:true});this.scheduleAmbient();
  }
  clearDemo() {
    this.demoParts?.dispose();
    if(this.demoLayer)this.scene.remove(this.demoLayer);
    this.demoLayer=null;this.demoParts=null;this.demoVertices=null;
    this.demoRoadReveals?.clear();this.demoShadowState=null;this.lastDemoSnapshot=null;
    if(this.renderer){
      if(this.diagnosticsEnabled)this.renderer.domElement.dataset.demo='none';
      else delete this.renderer.domElement.dataset.demo;
    }
  }
  buildDemo(state) {
    this.clearDemo();this.demoRoadReveals??=new Map();
    const layer=this.demoLayer=new THREE.Group();
    this.roadLights.setBoard(state.board);this.scene.add(layer);
    this.demoParts=createHomePieces(state,{assets:this.assets,models:this.models,layer});
    this.animateDemo(this.reducedMotion?SHOWCASE_SETTLED_SECONDS:this.homeTime||0);
  }
  animateDemo(time) {
    if(!this.demoParts)return;const pose=showcasePose(time,this.latestState.homeDemo);this.demoParts.animate(pose);
    const shadow=this.demoShadowState??={heights:[],roads:[],robber:null};
    const robber=this.latestState?.robber??null;
    let changed=shadow.robber!==robber,levelsChanged=false;
    shadow.robber=robber;
    for(let i=0;i<pose.buildings.length;i++){
      const {village,city}=pose.buildings[i],v=shadowHeight(village),c=shadowHeight(city);
      if(demoLevel(pose.buildings[i])!==this.demoVertices?.[i].level)levelsChanged=true;
      if(shadow.heights[2*i]!==v||shadow.heights[2*i+1]!==c)changed=true;
      shadow.heights[2*i]=v;shadow.heights[2*i+1]=c;
    }
    if(this.livingIsland&&levelsChanged){
      this.demoVertices=pose.buildings.map((building,i)=>({
        ...this.board.vertices[this.latestState.homeDemo.buildings[i].vertex],level:demoLevel(building),
      }));
      this.syncLivingIsland();
    }
    for(let i=0;i<pose.roads.length;i++){
      const amount=pose.roads[i],visible=amount>.001;
      this.demoRoadReveals.set(this.latestState.homeDemo.roads[i].edge,amount);
      if(shadow.roads[i]!==visible)changed=true;
      shadow.roads[i]=visible;
    }
    this.roadLights.setReveal(this.demoRoadReveals);
    if(changed)this.environment.lighting.markDirty();
    this.lastDemoSnapshot={time,pose};
    if(this.diagnosticsEnabled)this.renderer.domElement.dataset.demo=JSON.stringify(this.lastDemoSnapshot);
  }
  invalidate(animationFrameMs=0) {
    if(this.contextLost||this.disposed)return;
    if(animationFrameMs)this.animationFrameMs=Math.min(this.animationFrameMs||Infinity,animationFrameMs);
    if(this.frame||document.hidden||!this.visible)return;
    this.frame=requestAnimationFrame(now=>{
      this.frame=0;const scheduledAnimationMs=this.animationFrameMs||0;this.animationFrameMs=0;
      this.flushModels({immediate:false,now});
      const hadReveal=this.terrainPresentation.fades.length>0;
      const terrainAnimating=this.terrainPresentation.tick(now,{reducedMotion:this.reducedMotion||this.environmentPaused});
      if(hadReveal)this.environment.lighting.markDirty();
      const dt=this.environmentLast?Math.min(.1,(now-this.environmentLast)/1000):0;
      const environmentActive=this.environment.update(dt,this.reducedMotion||this.environmentPaused);
      if(environmentActive||this.environmentLast)this.syncWarmLights(this.environment.getState());
      this.environmentLast=environmentActive?now:0;
      const shot=this.focusAnimation;
      if(shot) {
        const t=Math.min(1,(now-shot.start)/650),ease=t*t*(3-2*t);
        this.controls.target.lerpVectors(shot.fromTarget,shot.target,ease);this.camera.position.lerpVectors(shot.from,shot.position,ease);
        if(t===1)this.focusAnimation=null;
      }
      const fxActive=this.tickGameFeel(now);
      const feedbackAge=now-(this.feedbackStart||0);
      if(this.feedback&&feedbackAge<1250&&!this.reducedMotion&&!this.lowPower){const opacity=.72+.28*Math.sin(Math.PI*feedbackAge/1250);this.assets.materials.get('feedback').transparent=true;this.assets.materials.get('feedback').opacity=opacity;}
      const controlsChanged=this.controls.update();
      const projectionChanged=this.captureProjectionChange();
      if(this.board)this.syncTerrainTier();
      if(projectionChanged)orientNumberTokens(this.numberFaces,this.camera.position,this.controls.target);
      if(this.siteHintsDirty||projectionChanged)this.refreshSiteHints();
      const renderStart=performance.now();
      if(this.renderer.shadowMap.enabled&&this.renderer.shadowMap.needsUpdate)this.metrics.shadowUpdates++;
      if(this.postprocessing)this.postprocessing.render(this.tiltShift(projectionChanged));
      else this.renderer.render(this.scene,this.camera);
      this.metrics.renders++;
      this.metrics.renderMs=Number((performance.now()-renderStart).toFixed(2));
      if(this.diagnosticsEnabled)this.flushDiagnostics();
      if(projectionChanged)this.onProjectionChange?.();
      const directAnimation=Boolean((controlsChanged&&this.pointers.size)||this.focusAnimation||environmentActive||fxActive||(this.feedback&&!this.reducedMotion&&feedbackAge<1250));
      const slow=this.stutter.sample(now,{
        active:!this.lowPower&&!this.reducedMotion&&!this.environmentPaused&&(directAnimation||scheduledAnimationMs>0),
        targetMs:directAnimation?1000/60:(scheduledAnimationMs||1000/60),
        foreground:!document.hidden&&document.hasFocus()&&this.visible&&!document.querySelector('dialog[open]'),
        settled:Boolean(this.renderer.domElement.dataset.modelLoad)&&!this.modelsDirty&&!hadReveal&&!terrainAnimating,
      });
      if(slow)this.onQualitySuggestion?.();
      if(this.terrainPresentation.hasPendingSwaps?.()||terrainAnimating||environmentActive||fxActive||this.focusAnimation||(this.feedback&&!this.reducedMotion&&!this.lowPower&&feedbackAge<1250))this.invalidate();
    });
  }
  tiltShift(projectionChanged){
    const grade=this.postprocessing.grade;
    if(!grade||!this.board||!this.fitDistance)return 0;
    // Expand the sharp band past the projected island, including the near
    // edges of every printed token in an off-centre portrait or HUD view.
    if(projectionChanged||this.sharpBandGrade!==grade){
      const band=grade.uniforms.uSharpBand.value;
      band.set(.12,.88);
      const point=this.gradePoint??=new THREE.Vector3();
      this.camera.updateMatrixWorld();
      for(const vertex of this.board.vertices)for(const y of [0,.58]){
        point.set(vertex.x,y,vertex.z).project(this.camera);
        const v=point.y*.5+.5;
        band.x=Math.min(band.x,v-.012);band.y=Math.max(band.y,v+.012);
      }
      this.sharpBandGrade=grade;
    }
    if(this.mode||this.pointers.size||this.focusAnimation||this.reducedMotion)return 0;
    const ratio=this.camera.position.distanceTo(this.controls.target)/this.fitDistance;
    return THREE.MathUtils.smoothstep(ratio,.83,1);
  }
  canAnimateGameFeel(){
    return Boolean(this.board&&!this.disposed&&!this.contextLost&&!this.reducedMotion&&!this.lowPower&&!this.homeShowcase&&
      !this.environmentPaused&&!globalThis.document?.hidden);
  }
  hasActiveGameFeel(){
    return Boolean(this.diceTray?.active||this.pieceAnimations?.length||this.robberHop||this.blockedShake||this.harvestGlow);
  }
  playDiceRoll(values,{rollId=0}={}){
    this.markActivity();
    if(!this.canAnimateGameFeel()||!this.diceTray)return false;
    const started=this.diceTray.roll(values,{board:this.board,camera:this.camera,target:this.controls.target,
      boardScale:this.playScale??this.boardScale,rollId});
    if(started)this.invalidate();
    return started;
  }
  animateNewRoad(edgeId){
    this.markActivity();
    if(!this.canAnimateGameFeel())return false;
    const board=this.board,edge=board.edges[edgeId];
    if(!edge?.owner)return false;
    const endpoints=[board.vertices[edge.a],board.vertices[edge.b]];
    const attached=vertex=>vertex.owner===edge.owner||(!vertex.owner&&
      vertex.edges.some(id=>id!==edgeId&&board.edges[id].owner===edge.owner));
    const from=endpoints.find(attached)||endpoints[0],to=endpoints.find(vertex=>vertex!==from);
    const rotation=-Math.atan2(to.z-from.z,to.x-from.x);
    const frames=new Map([['road',createPivotFrame(from.x,.2675,from.z,rotation)]]);
    return this.startPieceAnimation(this.roadPieces,'road',edgeId,ROAD_STRETCH_DURATION,piece=>{
      if(piece.kind==='road'&&piece.id===edgeId)return frames.get('road');
      if(piece.kind!=='junction'||piece.edges.length!==2||!piece.edges.includes(edgeId))return null;
      if(!frames.has(piece.id)){
        const vertex=board.vertices[piece.id];
        frames.set(piece.id,{...createPivotFrame(vertex.x,.2675,vertex.z),junction:true,far:vertex===to});
      }
      return frames.get(piece.id);
    });
  }
  animateNewBuilding(vertexId,{isCity=false}={}){
    this.markActivity();
    if(!this.canAnimateGameFeel())return false;
    const vertex=this.board.vertices[vertexId];
    if(!vertex?.owner)return false;
    const frame=createPivotFrame(vertex.x,.27,vertex.z);
    return this.startPieceAnimation(this.buildingPieces,'building',vertexId,buildingDropDuration(isCity),
      piece=>piece.kind==='building'&&piece.id===vertexId?frame:null,isCity);
  }
  startPieceAnimation(layer,kind,id,duration,frameFor,isCity=false){
    const animations=this.pieceAnimations??=[];
    const prior=animations.findIndex(animation=>animation.kind===kind&&animation.id===id);
    if(prior>=0){
      this.writePieceAnimation(animations[prior],1);
      animations.splice(prior,1);
    }
    const rows=[];
    for(const mesh of layer.children)mesh.userData.pieces?.forEach((piece,index)=>{
      const pivot=piece&&frameFor(piece);
      if(!pivot)return;
      // Two new roads in one snapshot can share a junction. Keep the first
      // reveal's original matrix as the only base for that instance.
      if(pivot.junction&&animations.some(animation=>animation.layer===layer&&
        animation.rows.some(row=>row.mesh===mesh&&row.index===index)))return;
      const base=new THREE.Matrix4();mesh.getMatrixAt(index,base);
      rows.push({mesh,index,base,...pivot});
    });
    if(!rows.length)return false;
    const animation={layer,kind,id,duration,isCity,rows,start:performance.now()};
    animations.push(animation);
    this.writePieceAnimation(animation,0);
    this.invalidate();
    return true;
  }
  writePieceAnimation(animation,progress){
    const local=this.pieceLocalMatrix??=new THREE.Matrix4(),out=this.pieceAnimationMatrix??=new THREE.Matrix4();
    if(animation.kind==='building'&&progress<1)buildingDropTransform(progress,animation,local);
    for(const {mesh,index,base,frame,inverse,junction,far} of animation.rows){
      if(progress===1)mesh.setMatrixAt(index,base);
      else {
        if(animation.kind==='road'){
          if(junction)local.makeScale(1,roadStretchScale(far?(progress-.55)/.45:progress),1);
          else local.makeScale(roadStretchScale(progress),1,1);
        }
        mesh.setMatrixAt(index,applyPivotTransform(base,frame,inverse,local,out));
      }
      mesh.instanceMatrix.needsUpdate=true;
    }
  }
  dropPieceAnimations(layer){
    if(!this.pieceAnimations)return;
    this.pieceAnimations=this.pieceAnimations.filter(animation=>animation.layer!==layer);
  }
  animateRobberHop(fromTileId,toTileId){
    this.markActivity();
    if(!this.canAnimateGameFeel()||fromTileId===toTileId||this.robberTile!==toTileId)return false;
    const fromTile=this.board.tiles[fromTileId],toTile=this.board.tiles[toTileId];
    if(!fromTile||!toTile)return false;
    const fromPose=this.models.robberPose(this.board,fromTile,this.terrainPresentation.displayedGroups());
    const start=performance.now();
    this.robberHop={fromTile,toTile,fromPose,toPose:this.robberPose,start};
    this.tickRobberEffects(start);
    this.invalidate();
    return true;
  }
  animateBlockedTiles(tileIds){
    this.markActivity();
    if(!this.canAnimateGameFeel()||!Array.isArray(tileIds))return false;
    const tiles=[...new Set(tileIds)].map(id=>this.board.tiles[id]).filter(Boolean);
    if(!tiles.length)return false;
    this.clearBlockedShake();
    const layer=this.blockedFxLayer??=new THREE.Group();
    if(!layer.parent)this.scene.add(layer);
    const material=this.assets.materials.get('robber-feedback').clone();
    material.transparent=true;
    const rings=tiles.map(tile=>{
      const ring=new THREE.Group();ring.position.set(tile.x,0,tile.z);layer.add(ring);
      this.addTileFeedbackRing(ring,tile,material,true,{x:tile.x,z:tile.z,y:.303});
      return ring;
    });
    const start=performance.now();
    this.blockedShake={start,material,rings,tileIds:new Set(tiles.map(tile=>tile.id))};
    this.tickRobberEffects(start);
    this.invalidate();
    return true;
  }
  clearBlockedShake(){
    if(!this.blockedShake)return;
    this.blockedShake.material.dispose();
    clearLayer(this.blockedFxLayer);
    this.blockedShake=null;
  }
  animateHarvestTiles(tileIds){
    this.markActivity();
    if(!this.canAnimateGameFeel()||!Array.isArray(tileIds))return false;
    const tiles=[...new Set(tileIds)].map(id=>this.board.tiles[id]).filter(Boolean);
    if(!tiles.length)return false;
    this.clearHarvestGlow();
    const layer=this.harvestFxLayer??=new THREE.Group();
    if(!layer.parent)this.scene.add(layer);
    const material=this.assets.materials.get('feedback').clone();
    material.transparent=true;material.opacity=0;
    const sweep=new THREE.ShaderMaterial({
      name:'HarvestSunbeam',transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,
      uniforms:{progress:{value:0}},
      vertexShader:`varying vec2 local;
        void main(){local=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec2 local;uniform float progress;
        void main(){
          float r=length(local);
          float mask=smoothstep(.33,.43,r)*(1.-smoothstep(.70,.85,r));
          float d=dot(local,vec2(.94,.342))-mix(-.94,.94,progress);
          float pulse=sin(progress*3.14159265);
          float light=.15*exp(-24.*d*d)+1.08*exp(-820.*d*d);
          gl_FragColor=vec4(vec3(1.65,1.02,.32)*light,mask*pulse);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const disc=new THREE.CircleGeometry(.86,32);
    layer.userData.gtaoIgnore=true;
    const rings=tiles.map(tile=>{
      const ring=new THREE.Group();ring.position.set(tile.x,0,tile.z);layer.add(ring);
      this.addTileFeedbackRing(ring,tile,material,false,{x:tile.x,z:tile.z,y:.301});
      const beam=new THREE.Mesh(disc,sweep);
      beam.rotation.x=-Math.PI/2;beam.position.y=.31;beam.raycast=()=>{};
      ring.add(beam);
      return ring;
    });
    const start=performance.now();
    this.harvestGlow={start,duration:650,material,rings,sweep,disc};
    this.tickHarvestGlow(start);
    this.invalidate();
    return true;
  }
  clearHarvestGlow(){
    if(!this.harvestGlow)return;
    this.harvestGlow.material.dispose();this.harvestGlow.sweep.dispose();this.harvestGlow.disc.dispose();
    clearLayer(this.harvestFxLayer);
    this.harvestGlow=null;
  }
  tickHarvestGlow(now){
    const glow=this.harvestGlow;
    if(!glow)return false;
    if(now>=glow.start+glow.duration){this.clearHarvestGlow();return false;}
    const t=THREE.MathUtils.clamp((now-glow.start)/glow.duration,0,1);
    const envelope=t<.24?t/.24:t<.52?1:(1-(t-.52)/.48)**1.6;
    glow.material.opacity=.86*envelope;
    glow.sweep.uniforms.progress.value=t;
    const scale=1+.022*Math.sin(Math.PI*Math.min(1,t/.6));
    for(const ring of glow.rings){
      ring.scale.set(scale,1,scale);
      ring.children.at(-1).position.y=.31+.13*t;
    }
    return true;
  }
  restoreRobberPose(){
    const tile=this.board?.tiles[this.robberTile];
    if(tile&&this.robberPose)this.models.updateRobberTransform(this.robberPieces,tile,this.robberPose);
  }
  tickRobberEffects(now){
    const hop=this.robberHop,shake=this.blockedShake;
    if(!hop&&!shake)return false;
    const travel=hop?THREE.MathUtils.clamp((now-hop.start)/ROBBER_HOP_DURATION,0,1):1;
    const tremor=shake?THREE.MathUtils.clamp((now-shake.start)/BLOCKED_SHAKE_DURATION,0,1):1;
    const offset=tremor<1?blockedTileShakeOffset(tremor):null;
    if(hop&&travel===1){this.robberHop=null;this.environment.lighting.markDirty();}
    if(shake){
      if(!offset)this.clearBlockedShake();
      else {
        shake.material.opacity=(.48+offset.pulse*.34)*(1-tremor);
        for(const ring of shake.rings){const scale=1+.024*offset.pulse;ring.scale.set(scale,1,scale);}
      }
    }
    const shakeRobber=shake?.tileIds.has(this.robberTile);
    const tile=this.board.tiles[this.robberTile],pose=this.robberPose;
    if(tile&&pose&&(this.robberHop||shakeRobber&&offset)){
      const world=this.robberHop?robberHopPose(hop.fromTile,hop.fromPose,hop.toTile,hop.toPose,travel):
        {x:tile.x+pose.x,y:pose.y,z:tile.z+pose.z,rotationY:pose.rotationY};
      if(shakeRobber&&offset){world.x+=offset.dx;world.z+=offset.dz;}
      const haloY=this.robberHop?THREE.MathUtils.lerp(hop.fromPose.y,hop.toPose.y,travel):pose.y;
      this.models.applyRobberPose(this.robberPieces,world,tile,
        {x:world.x-tile.x,y:haloY,z:world.z-tile.z,rotationY:world.rotationY},world.haloScale);
    }else if(hop||shakeRobber){this.restoreRobberPose();this.environment.lighting.markDirty();}
    return Boolean(this.robberHop||this.blockedShake);
  }
  tickGameFeel(now){
    const diceAnimating=this.diceTray?.tick(now)&&this.diceTray.phase!=='resting';
    const animations=this.pieceAnimations;
    let shadowSettled=false;
    for(let i=(animations?.length??0)-1;i>=0;i--){
      const animation=animations[i],progress=THREE.MathUtils.clamp((now-animation.start)/animation.duration,0,1);
      this.writePieceAnimation(animation,progress);
      if(progress===1){
        if(animation.kind==='building')shadowSettled=true;
        animations.splice(i,1);
      }
    }
    if(shadowSettled)this.environment.lighting.markDirty();
    const robberAnimating=this.tickRobberEffects(now);
    const harvestAnimating=this.tickHarvestGlow(now);
    return Boolean(diceAnimating||animations?.length||robberAnimating||harvestAnimating);
  }
  clearTransientAnimations(){
    if(!this.hasActiveGameFeel())return;
    const hadShadowMotion=Boolean(this.robberHop||this.blockedShake?.tileIds.has(this.robberTile)||this.pieceAnimations?.some(animation=>animation.kind==='building'));
    this.diceTray?.clear();
    for(const animation of this.pieceAnimations||[])this.writePieceAnimation(animation,1);
    if(this.pieceAnimations)this.pieceAnimations.length=0;
    if(this.robberHop||this.blockedShake)this.restoreRobberPose();
    this.robberHop=null;
    this.clearBlockedShake();
    this.clearHarvestGlow();
    if(hadShadowMotion)this.environment.lighting.markDirty();
    this.invalidate();
  }
  captureProjectionChange(){
    const {position,view}=this.camera,target=this.controls.target;
    const last=this.projectionSnapshot??={position:new THREE.Vector3(),target:new THREE.Vector3(),view:{}};
    // OrbitControls round-trips through spherical coordinates on idle updates.
    // Sub-pixel roundoff (~1e-14 world units) is the same projection.
    let changed=last.position.distanceToSquared(position)>1e-20||last.target.distanceToSquared(target)>1e-20||last.width!==this.width||
      last.height!==this.height||last.landBuilds!==this.metrics.landBuilds;
    for(const key of cameraViewFields)if(last.view[key]!==view?.[key]){
      last.view[key]=view?.[key];changed=true;
    }
    if(changed){
      last.position.copy(position);last.target.copy(target);last.width=this.width;
      last.height=this.height;last.landBuilds=this.metrics.landBuilds;
    }
    return changed;
  }
  getDiagnostics(){
    const {info,domElement,shadowMap}=this.renderer;
    return {stats:{...this.metrics,calls:info.render.calls,triangles:info.render.triangles,...info.memory,
      programs:info.programs?.length||0,environment:this.environment.getState(),bufferWidth:domElement.width,
      bufferHeight:domElement.height,dpr:this.renderer.getPixelRatio(),shadows:shadowMap.enabled},
      camera:this.camera.position.toArray(),cameraTarget:this.controls.target.toArray(),cameraView:this.camera.view?{...this.camera.view}:null,
      gameFeel:{active:this.hasActiveGameFeel(),dice:this.diceTray?.getState()??{active:false,phase:'idle',values:[]},pieces:this.pieceAnimations?.length??0,
        robberHop:Boolean(this.robberHop),blockedShake:Boolean(this.blockedShake),harvestGlow:Boolean(this.harvestGlow)},
      cameraFocus:this.focusAnimation?'moving':this.viewMode||'overview',cameraEvent:this.focusEvent||'',roadLights:this.roadLights.getState()};
  }
  flushDiagnostics(){
    const {stats,gameFeel,...view}=this.getDiagnostics(),dataset=this.renderer.domElement.dataset;
    dataset.renderStats=JSON.stringify({...stats,gameFeel});
    for(const [key,value] of Object.entries(view))dataset[key]=typeof value==='string'?value:JSON.stringify(value);
  }
  setDiagnostics(enabled){
    this.diagnosticsEnabled=Boolean(enabled);
    const dataset=this.renderer.domElement.dataset;
    if(!this.diagnosticsEnabled){delete dataset.demo;return;}
    this.flushDiagnostics();
    if(this.homeShowcase)dataset.demo=this.lastDemoSnapshot?JSON.stringify(this.lastDemoSnapshot):'none';
  }
  desiredTerrainTier(){
    if(this.lowPower||this.mobile||this.homeShowcase||!this.fitDistance||this.viewMode==='overview')return 'lod';
    const ratio=this.camera.position.distanceTo(this.controls.target)/this.fitDistance;
    if(this.models.terrainTier==='high')return ratio>.78?'lod':'high';
    return ratio<.65?'high':'lod';
  }
  syncTerrainTier({request=true}={}){
    const next=this.desiredTerrainTier();
    if(next===this.models.terrainTier)return;
    this.models.setTerrainTier(next);
    this.terrainPresentation.retarget();
    if(request&&this.latestState)this.requestModels(this.latestState,this.landKey);
  }
  resize() {
    if(this.disposed||this.contextLost)return;
    const mobile=this.mobile=matchMedia('(pointer:coarse)').matches||Math.min(innerWidth,innerHeight)<=600;
    this.syncTerrainTier();
    const w=this.container.clientWidth,h=this.container.clientHeight;if(!w||!h)return;
    const dpr=boardPixelRatio(w,h,devicePixelRatio,{quality:this.quality,lowPower:this.lowPower,mobile});
    const changed=w!==this.width||h!==this.height;
    this.width=w;this.height=h;
    // setPixelRatio also calls setSize: use the atomic API once, and avoid
    // resetting the drawing buffer for duplicate ResizeObserver notifications.
    const bufferChanged=changed||dpr!==this.renderer.getPixelRatio();
    if(bufferChanged)this.renderer.setDrawingBufferSize(w,h,dpr);
    const width=Math.max(1,Math.floor(w*dpr)),height=Math.max(1,Math.floor(h*dpr));
    // Resizing does not change lighting. Only an actual quality choice should
    // invalidate the shadow map or reconfigure the shared sky and lanterns.
    if(this.appliedQuality!==this.quality){
      this.postprocessing?.dispose();
      this.sharpBandGrade=null;
      this.postprocessing=createPostprocessing({renderer:this.renderer,scene:this.scene,camera:this.camera,
        quality:this.quality,width,height});
      this.syncEnvironmentQuality();
      this.syncWarmLights(this.environment.getState());
      this.appliedQuality=this.quality;
      if(this.latestState)this.syncScene();
    }else if(bufferChanged)this.postprocessing.setSize(width,height);
    this.renderer.domElement.dataset.quality=this.quality;
    if(changed){
      this.stutter.suspend(performance.now());this.cancelFocus();this.updateProjection();
      if(this.board&&(!this.viewMode||this.viewMode==='overview')){
        const offset=this.camera.position.clone().sub(this.controls.target);
        if(this.adjustPlacementPitch(offset))this.camera.position.copy(this.controls.target).add(offset);
        this.fit(true);return;
      }
    }
    this.invalidate();
  }
  setQuality({quality,lowPower}={}){
    this.quality=normalizeQuality(quality??(lowPower===undefined?this.quality:lowPower?'smooth':'cinematic'));
    const low=this.quality==='smooth';
    if(low&&!this.lowPower)this.clearTransientAnimations?.();
    this.lowPower=low;
    this.scheduleDiceWarmup?.();
    this.stutter.suspend(performance.now());this.resize();
  }
  setEnvironment(next={}) {
    this.sceneOverride=true;this.stopScene();
    this.environment.setEnvironment(next,this.reducedMotion||this.environmentPaused||document.hidden);
    this.syncWarmLights(this.environment.getState());this.environmentLast=0;this.invalidate();
    this.syncScene();
  }
  update(deltaSeconds) {
    const active=this.environment.update(deltaSeconds,this.reducedMotion||this.environmentPaused||document.hidden);
    this.syncWarmLights(this.environment.getState());return active;
  }
  setViewportPadding(padding={},{preserveView=false}={}) {
    const key=JSON.stringify([padding.top||0,padding.right||0,padding.bottom||0,padding.left||0]);
    if(key===this.paddingKey)return;
    this.paddingKey=key;this.padding=padding;this.cancelFocus();this.updateProjection();
    if(this.board&&!preserveView&&(!this.viewMode||this.viewMode==='overview')&&(this.homeShowcase||!this.reducedMotion))this.fit(!this.homeShowcase);else this.invalidate();
  }
  updateProjection({preserveCorrection=true}={}) {
    if(!this.width||!this.height)return;
    // fit() adds a projected-bounds correction on top of the HUD offset. Keep
    // it for manual views when a reconnect label briefly changes the HUD's
    // measured height, so returning to the same frame restores the exact view.
    const previous=this.viewportFrame,view=this.camera.view;
    const correction=preserveCorrection&&['manual','focused'].includes(this.viewMode)&&previous&&view?.enabled?{
      x:(view.offsetX+previous.left)*this.width/view.width,
      y:(view.offsetY+previous.top)*this.height/view.height,
    }:{x:0,y:0};
    this.viewportFrame=boardFrame(this.width,this.height,this.padding);
    const f=this.viewportFrame;
    // Off-axis projection centers the island in the unobscured play area while
    // rendering the sea to every edge of the full viewport.
    this.camera.setViewOffset(f.width,f.height,-f.left,-f.top,this.width,this.height);
    this.camera.view.offsetX+=correction.x;this.camera.view.offsetY+=correction.y;
    this.camera.updateProjectionMatrix();
  }
  adjustPlacementPitch(offset){
    if(this.viewMode!=='overview')return false;
    const selecting=isPlacement(this.mode)&&!this.homeShowcase&&this.width>this.height;
    const horizontal=Math.hypot(offset.x,offset.z),pitch=Math.atan2(offset.y,horizontal);
    if(horizontal===0)return false;
    let next;
    if(selecting){
      next=38*Math.PI/180;
      if(this.beforePlacementPitch!=null||pitch>=next)return false;
      this.beforePlacementPitch=pitch;
    }else{
      if(this.beforePlacementPitch==null)return false;
      next=this.beforePlacementPitch;this.beforePlacementPitch=null;
    }
    const radius=offset.length(),scale=radius*Math.cos(next)/horizontal;
    offset.set(offset.x*scale,radius*Math.sin(next),offset.z*scale);
    return true;
  }
  reset({defaultOrientation=false}={}) {
    this.markActivity();
    this.placementOverview=null;this.cancelFocus();this.followBaseline=null;this.viewMode='overview';this.focusEvent='';
    const scale=this.playScale||this.boardScale||1;
    const portrait=(this.container?.clientWidth||this.width)<(this.container?.clientHeight||this.height);
    // A short portrait's HUD can leave a landscape-shaped map frame. A slightly
    // lower initial pitch uses that width while fit() still includes every port.
    // Only a new island/default reset chooses this pose; manual views stay exact.
    const frame=this.viewportFrame||boardFrame(this.width,this.height,this.padding);
    const portraitDepth=3+4.5*Math.max(0,Math.min(1,(1-frame.height/frame.width)/.18));
    const offset=this.camera.position.clone().sub(this.controls.target);
    if(this.homeShowcase){this.homeAngle=defaultOrientation ? .25 : this.homeAngle;offset.set(Math.sin(this.homeAngle)*Math.sin(.78),Math.cos(.78),Math.cos(this.homeAngle)*Math.sin(.78)).multiplyScalar(16);}
    else if(defaultOrientation||offset.lengthSq()<1)offset.set(...(portrait?[.3*scale,16*scale,portraitDepth*scale]:[14*scale,8*scale,.3*scale]));
    if(defaultOrientation)this.beforePlacementPitch=null;
    this.adjustPlacementPitch(offset);
    this.controls.target.set(0,0,0);this.camera.position.copy(offset);this.updateProjection();
    this.fit(false);
  }
  zoomBy(factor) {
    if(!Number.isFinite(factor)||factor<=0)return;
    this.manualInput();const offset=this.camera.position.clone().sub(this.controls.target);
    const distance=Math.max(this.controls.minDistance,Math.min(this.controls.maxDistance,offset.length()/factor));
    this.camera.position.copy(this.controls.target).add(offset.setLength(distance));this.controls.update();this.invalidate();
  }
  manualInput(){this.markActivity?.();this.ambientInterrupted=true;if(this.renderer?.domElement)this.renderer.domElement.dataset.ambient='stopped';if(this.controls)this.controls.enableDamping=!this.reducedMotion;this.cancelFocus();this.followBaseline=null;this.viewMode='manual';this.beforePlacementPitch=null;this.placementOverview=null;this.onManual?.();}
  cancelFocus(){if(!this.focusAnimation)return;this.focusAnimation=null;this.invalidate();}
  projectFeedbackTarget(target) {
    const anchor=feedbackAnchor(this.board,target);if(!anchor||this.disposed)return null;
    const rect=this.renderer.domElement.getBoundingClientRect(),container=this.container.getBoundingClientRect();
    if(!rect.width||!rect.height)return null;
    this.camera.updateMatrixWorld();
    const projected=new THREE.Vector3(anchor.x,anchor.y,anchor.z).project(this.camera);
    const x=rect.left-container.left+(projected.x+1)*rect.width/2,y=rect.top-container.top+(1-projected.y)*rect.height/2;
    return {x,y,visible:Number.isFinite(x)&&Number.isFinite(y)&&projected.z>=-1&&projected.z<=1&&x>=0&&y>=0&&x<=container.width&&y<=container.height};
  }
  projectNumberObstacles() {
    if(!this.board||this.disposed)return [];
    const rect=this.renderer.domElement.getBoundingClientRect(),container=this.container.getBoundingClientRect();
    this.camera.updateMatrixWorld();
    const point=new THREE.Vector3(),left=rect.left-container.left,top=rect.top-container.top;
    return this.board.tiles.filter(tile=>tile.number).flatMap(tile=>{
      point.set(tile.x,.335,tile.z).project(this.camera);
      if(point.z < -1||point.z > 1)return [];
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
      for(const [dx,dz] of numberOutline)for(const y of [TERRAIN_SURFACE,.335]){
        point.set(tile.x+dx,y,tile.z+dz).project(this.camera);
        minX=Math.min(minX,point.x);minY=Math.min(minY,point.y);
        maxX=Math.max(maxX,point.x);maxY=Math.max(maxY,point.y);
      }
      return [{x:left+(minX+1)*rect.width/2-2,y:top+(1-maxY)*rect.height/2-2,
        width:(maxX-minX)*rect.width/2+4,height:(maxY-minY)*rect.height/2+4}];
    });
  }
  projectObstacleBounds(outlines){
    if(this.disposed||!outlines.length)return [];
    const canvas=this.renderer.domElement.getBoundingClientRect(),container=this.container.getBoundingClientRect();
    if(!canvas.width||!canvas.height)return [];
    const left=canvas.left-container.left,top=canvas.top-container.top;
    return outlines.flatMap(points=>{
      const projected=points.map(point=>point.project(this.camera));
      if(!projected.some(p=>p.z>=-1&&p.z<=1))return [];
      const minX=Math.min(...projected.map(p=>p.x)),maxX=Math.max(...projected.map(p=>p.x));
      const minY=Math.min(...projected.map(p=>p.y)),maxY=Math.max(...projected.map(p=>p.y));
      if(minX>=1||maxX<=-1||minY>=1||maxY<=-1)return [];
      const x=left+(minX+1)*canvas.width/2,y=top+(1-maxY)*canvas.height/2;
      const width=(maxX-minX)*canvas.width/2,height=(maxY-minY)*canvas.height/2;
      if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0||
        x>=container.width||y>=container.height||x+width<=0||y+height<=0)return [];
      return [{x,y,width,height}];
    });
  }
  projectPortObstacles(){
    if(this.disposed||!this.portTargets?.length)return [];
    this.camera.updateMatrixWorld();
    const right=new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld,0);
    const up=new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld,1);
    const outlines=this.portTargets.filter(sprite=>sprite.visible).map(sprite=>{
      const center=sprite.getWorldPosition(new THREE.Vector3()),scale=sprite.getWorldScale(new THREE.Vector3());
      return [-.5,.5].flatMap(x=>[-.5,.5].map(y=>center.clone().addScaledVector(right,x*scale.x).addScaledVector(up,y*scale.y)));
    });
    return this.projectObstacleBounds(outlines);
  }
  projectLegalObstacles(){
    if(this.disposed||!this.board)return [];
    this.camera.updateMatrixWorld();
    const instanceMatrix=new THREE.Matrix4();
    const addBounds=(points,mesh,index)=>{
      if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
      const {min,max}=mesh.geometry.boundingBox;
      mesh.updateWorldMatrix(true,false);
      if(index!=null)mesh.getMatrixAt(index,instanceMatrix);
      for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){
        const point=new THREE.Vector3(x,y,z);
        if(index!=null)point.applyMatrix4(instanceMatrix);
        points.push(point.applyMatrix4(mesh.matrixWorld));
      }
    };
    let hintIndex=0;
    const outlines=(this.markerTargets||[]).map((marker,index)=>{
      const points=[];
      addBounds(points,this.markerRim,index);
      for(const mesh of this.selectionLayer.children){
        if(mesh.userData.marker===marker)addBounds(points,mesh);
      }
      if(marker.elevatedPosition){
        for(const mesh of this.hintMeshes)addBounds(points,mesh,hintIndex);
        hintIndex++;
      }
      return points;
    });
    if(this.mode==='robber')for(const tile of this.tiles){
      if(tile.userData.kind!=='tile')continue;
      const vertices=this.board.tiles[tile.userData.id].vertices;
      outlines.push(vertices.map(id=>{
        const v=this.board.vertices[id];
        return new THREE.Vector3(v.x,TERRAIN_SURFACE,v.z);
      }));
    }
    return this.projectObstacleBounds(outlines);
  }
  exportView() {
    return {kind:'3d',mapKey:mapViewKey(this.board),position:this.camera.position.toArray(),target:this.controls.target.toArray(),
      viewMode:this.viewMode,beforePlacementPitch:this.beforePlacementPitch,fitDistance:this.fitDistance,width:this.width,height:this.height,paddingKey:this.paddingKey,view:this.camera.view?{...this.camera.view}:null};
  }
  importView(view) {
    if(view?.kind!=='3d'||view.mapKey!==mapViewKey(this.board)||![view.position,view.target].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))return false;
    const position=new THREE.Vector3().fromArray(view.position),target=new THREE.Vector3().fromArray(view.target),distance=position.distanceTo(target);
    if(distance<.1||distance>140)return false;
    this.cancelFocus();this.followBaseline=null;this.focusEvent='';this.viewMode=view.viewMode||'overview';
    this.placementOverview=null;
    this.beforePlacementPitch=this.viewMode==='overview'&&Number.isFinite(view.beforePlacementPitch)?view.beforePlacementPitch:null;
    this.camera.position.copy(position);this.controls.target.copy(target);
    this.controls.maxDistance=Math.max(this.controls.maxDistance,distance*1.1);
    if(Number.isFinite(view.fitDistance)&&view.fitDistance>0)this.fitDistance=view.fitDistance;
    // fit() centres the projected island with an off-axis offset. Preserve it
    // exactly on a renderer toggle; resize uses the current unobscured frame.
    if(view.width===this.width&&view.height===this.height&&view.paddingKey===this.paddingKey&&view.view) {
      this.camera.view={...view.view};this.camera.updateProjectionMatrix();
    }else this.updateProjection({preserveCorrection:false});
    this.controls.update();this.camera.updateMatrixWorld();this.invalidate();return true;
  }
  siteMesh(marker,material,factor,order){
    const road=marker.userData.kind==='edge',mesh=new THREE.Mesh(this.assets.geometries[road?'box':this.mode==='city'?'site-city-ring':'site-ring'],this.assets.materials.get(material));
    mesh.userData.marker=marker;
    mesh.position.copy(marker.position);mesh.renderOrder=order;
    if(road){mesh.rotation.y=marker.rotation.y;mesh.scale.set(.52*factor,.012,.025*factor);}
    else {mesh.rotation.x=-Math.PI/2;mesh.scale.setScalar(factor);}
    return mesh;
  }
  selectSite(target){
    const marker=(this.markerTargets||[]).find(m=>m.userData.kind===target?.kind&&m.userData.id===target?.id),key=marker?`${target.kind}:${target.id}`:target?.kind==='port'?`port:${target.id}`:'';
    if(key===this.selectedSiteKey)return;this.selectedSiteKey=key;clearLayer(this.selectionLayer);
    if(marker) {
      if(marker.userData.kind==='edge') {
        // A selected road gains two fine rails; its centre remains transparent.
        for(const side of [-1,1]){const mesh=this.siteMesh(marker,'selected',1.08,24);mesh.position.x+=Math.sin(marker.rotation.y)*side*.052;mesh.position.z+=Math.cos(marker.rotation.y)*side*.052;this.selectionLayer.add(mesh);}
      }else for(const factor of [1,this.mode==='city'?1.22:1.65])this.selectionLayer.add(this.siteMesh(marker,'selected',factor,24));
    }
    const port=target?.kind==='port'?this.board.ports.find(p=>p.id===target.id):marker?.userData.kind==='vertex'?this.board.ports.find(p=>p.vertices.includes(target.id)):null;
    if(port)for(const id of port.vertices){const v=this.board.vertices[id],mesh=new THREE.Mesh(this.assets.geometries['site-city-ring'],this.assets.materials.get('selected'));mesh.position.set(v.x,.322,v.z);mesh.rotation.x=-Math.PI/2;mesh.scale.setScalar(.8);this.selectionLayer.add(mesh);}
    this.renderer.domElement.dataset.selectedPort=port?String(port.id):'';
    this.renderer.domElement.dataset.selectedSite=key;this.invalidate();
  }
  addTileFeedbackRing(layer,tile,material,shadow,{x=0,z=0,y=.294}={}){
    for(let i=0;i<tile.vertices.length;i++){
      const va=this.board.vertices[tile.vertices[i]],vb=this.board.vertices[tile.vertices[(i+1)%tile.vertices.length]];
      const ax=tile.x+(va.x-tile.x)*.94,az=tile.z+(va.z-tile.z)*.94;
      const bx=tile.x+(vb.x-tile.x)*.94,bz=tile.z+(vb.z-tile.z)*.94;
      const mesh=new THREE.Mesh(this.assets.geometries.box,material);
      mesh.position.set((ax+bx)/2-x,y,(az+bz)/2-z);
      mesh.scale.set(Math.hypot(bx-ax,bz-az)*(shadow?.82:.93),.025,.055);
      mesh.rotation.y=-Math.atan2(bz-az,bx-ax);
      mesh.renderOrder=23;mesh.raycast=()=>{};layer.add(mesh);
    }
  }
  setFeedback(event,{reducedMotion=this.reducedMotion??false}={}) {
    this.markActivity();
    if(reducedMotion&&!this.reducedMotion)this.clearTransientAnimations();
    const motionChanged=this.reducedMotion!==reducedMotion;
    this.feedback=event;this.reducedMotion=reducedMotion;this.controls.enableDamping=!reducedMotion;
    if(motionChanged&&this.livingIsland){this.syncEnvironmentQuality();this.syncScene();}
    const key=JSON.stringify([event?.id,event?.kind,event?.targets||[]]);if(key===this.feedbackKey)return;this.feedbackKey=key;
    clearLayer(this.feedbackLayer);this.feedbackStart=performance.now();
    for(const target of event?.targets||[]) {
      const shadow=['robber','steal','blocked'].includes(event.targetKinds?.[`${target.kind}:${target.id}`]||event.kind);
      const points=feedbackPoints(this.board,{targets:[target]});if(!points.length)continue;
      if(target.kind==='edge') {
        const a=points[0],b=points[1];
        const angle=-Math.atan2(b.z-a.z,b.x-a.x),length=Math.hypot(b.x-a.x,b.z-a.z)*.67;
        // Fine ground rails follow the built road, leave both intersections
        // free, and preserve its painted owner colour and original material.
        for(const side of [-1,1]) {
          const mesh=new THREE.Mesh(this.assets.geometries.box,this.assets.materials.get(shadow?'robber-feedback':'feedback')),offset=side*.112;
          mesh.position.set((a.x+b.x)/2+Math.sin(angle)*offset,.323,(a.z+b.z)/2+Math.cos(angle)*offset);mesh.scale.set(length,.012,.018);mesh.rotation.y=angle;mesh.renderOrder=23;this.feedbackLayer.add(mesh);
        }
      } else if(target.kind==='tile') {
        const tile=this.board.tiles[target.id];
        this.addTileFeedbackRing(this.feedbackLayer,tile,this.assets.materials.get(shadow?'robber-feedback':'feedback'),shadow);
      } else if(target.kind==='port'){
        const port=this.board.ports.find(port=>port.id===target.id),{landmark,a,b}=portGeometry(this.board,port);
        for(const [point,y,radius] of [[landmark,.13,.29],[a,.323,.16],[b,.323,.16]]){
          const mesh=new THREE.Mesh(this.assets.geometries.ring,this.assets.materials.get('feedback'));
          mesh.position.set(point.x,y,point.z);mesh.rotation.x=-Math.PI/2;
          mesh.scale.setScalar(radius);mesh.renderOrder=23;mesh.raycast=()=>{};this.feedbackLayer.add(mesh);
        }
      } else {
        const p=this.board.vertices[target.id],mesh=new THREE.Mesh(this.assets.geometries.ring,this.assets.materials.get(shadow?'robber-feedback':'feedback'));
        mesh.position.set(p.x,.323,p.z);mesh.rotation.x=-Math.PI/2;mesh.scale.setScalar(.255);mesh.renderOrder=23;this.feedbackLayer.add(mesh);
      }
    }
    this.renderer.domElement.dataset.feedbackTargets=JSON.stringify(event?.targets||[]);this.invalidate();
  }
  focusFeedback(event,{reducedMotion=false,manual=false}={}) {
    this.markActivity();
    if(this.disposed||this.pointers.size||reducedMotion&&!manual)return false;
    this.followBaseline??=this.camera.position.distanceTo(this.controls.target);
    const plan=planActionCamera(this.board,event,{position:this.camera.position,target:this.controls.target,fov:this.camera.fov,frame:this.viewportFrame,scale:this.playScale||this.boardScale||1,minDistance:Math.max(this.controls.minDistance,this.followBaseline*.86),maxDistance:this.controls.maxDistance});
    if(!plan)return false;
    this.cancelFocus();this.controls.update();this.updateProjection({preserveCorrection:false});this.viewMode='focused';this.beforePlacementPitch=null;this.placementOverview=null;this.focusEvent=String(event.id||'');
    const position=new THREE.Vector3(plan.position.x,plan.position.y,plan.position.z),target=new THREE.Vector3(plan.target.x,plan.target.y,plan.target.z);
    if(reducedMotion) {this.camera.position.copy(position);this.controls.target.copy(target);this.controls.update();}
    else this.focusAnimation={start:performance.now(),from:this.camera.position.clone(),fromTarget:this.controls.target.clone(),position,target};
    this.invalidate();return true;
  }
  fit(preserveZoom=false) {
    const scale=this.playScale||this.boardScale||1,f=this.viewportFrame||boardFrame(this.width,this.height);
    const relativeZoom=preserveZoom&&this.fitDistance?this.camera.position.length()/this.fitDistance:1;
    for(let i=0;i<14;i++) {
      this.camera.lookAt(this.controls.target);this.camera.updateMatrixWorld();
      const points=(this.homeShowcase?this.homeFitPoints:this.fitPoints||[]).map(p=>new THREE.Vector3(p.x,p.y,p.z));
      const right=new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld,0),up=new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld,1);
      if(!this.homeShowcase)for(const p of this.portBounds||[])for(const dx of [-.28,.28])for(const dy of [-.145,.145])points.push(new THREE.Vector3(p.x,p.y,p.z).addScaledVector(right,dx).addScaledVector(up,dy));
      const projected=points.map(p=>p.project(this.camera));
      const minX=Math.min(...projected.map(p=>p.x)),maxX=Math.max(...projected.map(p=>p.x)),minY=Math.min(...projected.map(p=>p.y)),maxY=Math.max(...projected.map(p=>p.y));
      // Perspective makes the near coast larger. Center its actual projected
      // bounds rather than leaving unused space above the island's origin.
      this.camera.view.offsetX+=((minX+maxX)/2-f.centerX)*this.width/2;
      this.camera.view.offsetY-=((minY+maxY)/2-f.centerY)*this.height/2;
      this.camera.updateProjectionMatrix();
      const factor=Math.max(.1,(maxX-minX)/2/f.halfWidth,(maxY-minY)/2/f.halfHeight);
      if(Math.abs(factor-1)<.006)break;
      this.camera.position.multiplyScalar(Math.max(.7,Math.min(1.35,factor)));
    }
    this.fitDistance=this.camera.position.length();
    this.camera.position.multiplyScalar(relativeZoom);
    this.controls.maxDistance=Math.max(24*scale,this.camera.position.length()*1.4);
    this.controls.minDistance=6*scale;this.controls.update();
    this.invalidate();
  }
  hit(e) {
    const rect=this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
    this.scene.updateMatrixWorld();this.camera.updateMatrixWorld();this.raycaster.setFromCamera(this.pointer,this.camera);
    // Scenery carries its owning tile ID. The first actual surface therefore
    // chooses that tile, rather than a different flat hex behind a tall tree.
    for(const hit of this.raycaster.intersectObjects([this.land,this.pieces],true)) {
      if(hit.object.isSprite&&(hit.object.userData.port===undefined||!spriteOpaqueAt(hit,this.camera)))continue;
      const tile=hit.object.userData.tileIds?.[hit.instanceId];
      return Number.isInteger(tile)?{...hit,object:this.tiles[tile]}:hit;
    }
  }
  pick(e,touch,notify=true,nearest) {
    this.ambiguousPick=false;
    const rect=this.renderer.domElement.getBoundingClientRect();
    this.scene.updateMatrixWorld();this.camera.updateMatrixWorld();
    // Use screen-space hit regions, independent of DPR or zoom. Ambiguous touches
    // ask for zoom instead of silently selecting the neighboring intersection.
    const nearby=elevated=>{
      const found=[];
      for(const marker of this.markerTargets||[]){
        const position=elevated?marker.elevatedPosition:marker.position;
        if(!position)continue;
        const p=position.clone().project(this.camera);
        if(p.z < -1||p.z > 1)continue;
        const distance=Math.hypot(rect.left+(p.x+1)*rect.width/2-e.clientX,rect.top+(1-p.y)*rect.height/2-e.clientY);
        if(distance<=(touch?22:11)&&this.siteVisible(marker,position))found.push({marker,distance});
      }
      return found.sort((a,b)=>a.distance-b.distance);
    };
    let candidates=nearby(false);
    if(!candidates.length)candidates=nearby(true);
    if(candidates.length) {
      if(touch&&candidates[1]&&candidates[1].distance-candidates[0].distance<6) {
        this.ambiguousPick=true;if(notify)this.onHover('相邻落点较近，请双指放大后再点选。');return null;
      }
      return candidates[0].marker.userData;
    }
    const hit=nearest||this.hit(e);return hit?.object.userData.kind?hit.object.userData:null;
  }
  siteOccluders(){
    const sprites=[],surfaces=[];
    for(const object of this.land.children){
      if(object.visible&&!object.userData?.ignoreOcclusion)(object.isSprite?sprites:surfaces).push(object);
    }
    this.pieces.traverseVisible(object=>{if(object.isMesh&&!object.userData?.ignoreOcclusion)surfaces.push(object);});
    return {sprites,surfaces};
  }
  siteOcclusion(position,{sprites,surfaces}){
    const ray=this.raycaster,direction=position.clone().sub(this.camera.position),distance=direction.length();
    ray.set(this.camera.position,direction.normalize());ray.camera=this.camera;
    // Labels have depthTest disabled, so even a farther label covers the inlay.
    if(ray.intersectObjects(sprites,false).some(hit=>spriteOpaqueAt(hit,this.camera)))return 'sprite';
    const far=ray.far;
    try{
      ray.far=Math.min(far,distance-.035);
      const hits=[];
      for(const mesh of surfaces){
        hits.length=0;ray.intersectObject(mesh,false,hits);
        const parent=mesh.parent,ownFootprint=this.mode==='city'&&(parent===this.pieces||parent?.parent===this.pieces);
        if(hits.some(hit=>hit.distance<distance-.035&&(!ownFootprint||Math.hypot(hit.point.x-position.x,hit.point.z-position.z)>=.28)))return 'surface';
      }
      return null;
    }finally{ray.far=far;}
  }
  siteVisible(marker,position=marker.position){
    return !this.siteOcclusion(position,this.siteOccluders());
  }
  refreshSiteHints(){
    const force=this.siteHintsDirty;
    this.siteHintsDirty=false;
    if(!this.markerTargets?.length)return;
    const direction=this.camera.position.clone().sub(this.controls.target);
    const distance=direction.length();direction.normalize();
    if(!force&&this.hintDirection&&this.hintDirection.angleTo(direction)<=.04&&
      Math.abs(this.hintDistance-distance)<.3&&this.hintTarget.distanceTo(this.controls.target)<.15)return;
    this.hintDirection=direction;this.hintDistance=distance;this.hintTarget=this.controls.target.clone();
    this.scene.updateMatrixWorld();this.camera.updateMatrixWorld();
    const occluders=this.siteOccluders(),transform=new THREE.Object3D();
    let count=0;
    for(const marker of this.markerTargets){
      marker.elevatedPosition=null;
      if(this.siteOcclusion(marker.position,occluders)!=='surface')continue;
      if(!this.hintMeshes){
        const ring=this.mode==='city'?'site-city-ring':'site-ring';
        this.hintMeshes=['cylinder',ring].map(key=>new THREE.InstancedMesh(
          this.assets.geometries[key],this.assets.materials.get('marker'),this.markerTargets.length));
        this.markers.add(...this.hintMeshes);
      }
      const top=marker.elevatedPosition=marker.position.clone();
      // A small height adjustment can clear the neighbouring billboard or ridge.
      for(const y of hintHeights){
        top.y=y;
        if(!this.siteOcclusion(top,occluders))break;
        top.y=hintHeights[0];
      }
      const height=top.y-marker.position.y;
      transform.position.copy(top);transform.position.y-=height/2;
      transform.rotation.set(0,0,0);transform.scale.set(.009,height,.009);transform.updateMatrix();
      this.hintMeshes[0].setMatrixAt(count,transform.matrix);
      transform.position.copy(top);transform.rotation.x=-Math.PI/2;transform.scale.setScalar(.8);transform.updateMatrix();
      this.hintMeshes[1].setMatrixAt(count++,transform.matrix);
    }
    for(const mesh of this.hintMeshes||[]){
      mesh.count=count;mesh.visible=count>0;mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
    }
  }
  label(key,draw,width=128,height=128) {
    if(!this.assets.textures.has(key)) {
      const canvas=this.assets.createCanvas();canvas.width=width;canvas.height=height;
      const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
      this.assets.textures.set(key,texture);draw(canvas.getContext('2d'),texture);
      this.assets.materials.set(key,new THREE.SpriteMaterial({map:texture,depthTest:false,depthWrite:false,toneMapped:false}));
    }
    const sprite=new THREE.Sprite(this.assets.materials.get(key));sprite.userData.gtaoIgnore=true;sprite.renderOrder=30;return sprite;
  }
  portToken(resource) {
    const sprite=this.label(`port:${resource}`,(c,texture)=>{
      c.fillStyle='#dfd4bc';c.beginPath();c.roundRect(3,3,250,122,18);c.fill();
      c.fillStyle='#f5f0e3';c.beginPath();c.roundRect(3,3,250,115,18);c.fill();
      c.beginPath();c.roundRect(3,3,250,122,18);c.strokeStyle='#6e5a3a';c.lineWidth=5;c.stroke();
      c.beginPath();c.roundRect(11,11,234,99,12);c.strokeStyle='#b8914b';c.lineWidth=2.5;c.stroke();
      c.fillStyle='#173b3d';c.textAlign='center';c.textBaseline='middle';c.font='800 60px "Noto Serif SC","Songti SC",Georgia,serif';c.fillText(resource==='any'?'3:1':'2:1',resource==='any'?128:176,63);
      if(resource!=='any') {
        const art=new Image();art.onload=()=>{if(this.assets.disposed)return;c.drawImage(art,14,16,92,92);texture.needsUpdate=true;this.invalidate();};
        art.src=`data:image/svg+xml;charset=utf-8,${encodeURIComponent(resourceIllustration(resource))}`;
      }
    },256,128);sprite.scale.set(.56,.29,1);Object.assign(sprite.userData,{port:resource,hitShape:portHitShape});return sprite;
  }
  updateModelStatus() {
    const stats=this.terrainPresentation.stats();
    this.renderer.domElement.dataset.models=JSON.stringify(stats);
    const failures=(this.requiredModelUrls||[]).filter(url=>this.models.failed.has(url)).length;
    this.onModelStatus?.({
      text:stats.pending?`正在铺设岛屿 ${stats.tiles}/${stats.total}`:'部分场景使用简化显示',
      canRetry:!stats.pending&&Boolean(failures),
      hidden:!stats.pending&&!failures,
    });
  }
  retryModels() {
    if(!this.latestState||this.disposed)return;
    this.models.retryFailed();
    this.requestedModelsKey=null;
    this.set(this.latestState,this.mode);
  }
  requestModels(state,key) {
    const options={robber:state.robber!==null&&state.robber!==undefined,homeDemo:state.homeDemo};
    this.requiredModelUrls=this.models.required(state.board,options);
    const requestKey=JSON.stringify([key,this.requiredModelUrls]);
    if(requestKey===this.requestedModelsKey)return;
    const alreadyReady=new Set(this.models.ready?.keys());
    this.requestedModelsKey=requestKey;const generation=this.loadGeneration=(this.loadGeneration||0)+1;
    delete this.renderer.domElement.dataset.modelLoad;this.modelsDirty=true;this.invalidate();
    const current=()=>!this.disposed&&generation===this.loadGeneration;
    this.models.prepare(state.board,{...options,onAsset:(url,ok)=>{
      if(!current())return;
      this.modelsDirty=true;
      if(ok&&!alreadyReady.has(url)){
        if(url.startsWith(ARCHITECTURE_URL)&&url!==PIER_URL)this.buildingModelsDirty=true;
        if(url===ROBBER_URL||this.terrainPresentation?.groups?.some(group=>group.url===url&&
          group.instances.some(instance=>instance.tileId===this.latestState.robber)))this.robberModelDirty=true;
      }
      this.invalidate();
    }}).then(result=>{
      if(!current())return;
      this.renderer.domElement.dataset.modelLoad=JSON.stringify(result);this.modelsDirty=true;this.invalidate();
    });
  }
  flushModels({immediate=true,now=performance.now()}={}) {
    if(!this.modelsDirty||!this.latestState)return;
    // A paused renderer can miss the idle window for a tile it never attached.
    if(this.requiredModelUrls?.some(url=>url.startsWith(TERRAIN_URL)&&!this.models.requests.has(url))){
      this.requestedModelsKey=null;
      this.requestModels(this.latestState,this.landKey);
    }
    this.modelsDirty=false;
    const terrainChanged=this.terrainPresentation.update({immediate,now,reducedMotion:this.reducedMotion||this.environmentPaused});
    this.modelsDirty=this.terrainPresentation.hasPendingSwaps();
    if(!this.modelsDirty)this.models.evictHighTerrain();
    if(terrainChanged)this.siteHintsDirty=true;
    this.updateModelStatus();
    if(this.buildingModelsDirty){
      this.buildingModelsDirty=false;
      this.updateBuildings(this.latestState);
      if(this.homeShowcase)this.buildDemo(this.latestState);
    }
    if(this.robberModelDirty||terrainChanged){this.robberModelDirty=false;this.updateRobber(this.latestState);}
    this.syncLivingIsland();
    // The current frame will render the new instances. Only arm the clock.
    if(this.livingIsland&&!this.sceneTimer)this.syncScene({render:false});
    this.environment.lighting.markDirty();
  }
  updateRoads(state){
    const b=state.board,arms=b.ports.flatMap(port=>portGeometry(b,port).arms);
    // An opponent can interrupt an existing road junction by settling on it.
    const blockedJoins=b.vertices.filter(vertex=>{
      if(!vertex.owner)return false;
      const opponents=vertex.edges.map(id=>b.edges[id].owner).filter(owner=>owner&&owner!==vertex.owner);
      return new Set(opponents).size<opponents.length;
    }).map(vertex=>vertex.id);
    const key=JSON.stringify([b.edges.map(e=>e.owner),arms.map(a=>a.owner),blockedJoins,
      state.players.map(p=>[p.id,p.color]),this.homeShowcase]);
    if(key===this.roadsKey)return false;
    this.roadsKey=key;this.dropPieceAnimations(this.roadPieces);clearLayer(this.roadPieces);
    const batch=new Batches(this.assets),color=id=>state.players.find(p=>p.id===id)?.color||'#e57c54';
    this.connectedRoads=this.homeShowcase?this.demoParts.connections:addRoadNetwork(batch,b,color,{tagPieces:true});
    if(!this.homeShowcase)this.roadLights.setBoard(b);
    for(const {owner,from:a,to:c} of arms)if(owner)
      batch.add('box',color(owner),(a.x+c.x)/2,.225,(a.z+c.z)/2,Math.hypot(c.x-a.x,c.z-a.z),.025,.07,-Math.atan2(c.z-a.z,c.x-a.x),'pieces');
    batch.finish(this.roadPieces);this.metrics.roadBuilds++;this.metrics.pieceBuilds++;return true;
  }
  updateBuildings(state){
    const vertices=state.board.vertices.filter(v=>v.owner);
    const key=JSON.stringify([vertices.map(v=>[v.id,v.owner,v.level,this.models.ready.has(ARCHITECTURE_URL+buildingAsset(v)+'.glb')]),
      state.players.map(p=>[p.id,p.color]),this.homeShowcase]);
    if(key===this.buildingsKey)return false;
    this.buildingsKey=key;this.dropPieceAnimations(this.buildingPieces);this.models.releaseLayer(this.buildingPieces);clearLayer(this.buildingPieces);
    const batch=new Batches(this.assets),color=id=>state.players.find(p=>p.id===id)?.color||'#e57c54';
    if(!this.homeShowcase)addBoardBuildings(batch,vertices,color,this.models,this.buildingPieces,{tagPieces:true});
    batch.finish(this.buildingPieces);this.metrics.buildingBuilds++;this.metrics.pieceBuilds++;this.siteHintsDirty=true;return true;
  }
  updateRobber(state){
    const tile=state.board.tiles[state.robber],layer=this.robberPieces;
    const loaded=this.models.ready.has(ROBBER_URL);
    // Poses are cached by terrain asset, rotation and readiness. Their identity
    // changes when the support plane arrives even if the robber hasn't moved.
    const pose=tile&&this.models.robberPose(state.board,tile,this.terrainPresentation.displayedGroups());
    const key=tile?(loaded?'hooded':'fallback'):'absent';
    if(key===this.robberKey&&tile?.id===this.robberTile&&pose===this.robberPose)return false;
    this.robberHop=null;
    if(key!==this.robberKey){
      this.models.releaseLayer(layer);clearLayer(layer);
      if(tile){
        this.models.robber(state.board,tile,layer,pose);
        if(!loaded){
          const material=this.assets.material('robber');material.emissive.set(0x685532);material.emissiveIntensity=.55;
          const batch=new Batches(this.assets);
          batch.add('cone',0x283e38,0,.2,0,.14,.4,.14,0,'robber');
          batch.add('wool',0x283e38,0,.47,0,.09,.10,.09,0,'robber');batch.finish(layer);
          for(const mesh of layer.children){mesh.userData.fallbackLocal=new THREE.Matrix4();mesh.getMatrixAt(0,mesh.userData.fallbackLocal);}
        }
        layer.add(createRobberHighlight(this.assets,pose,tile));
      }
      if(tile||this.robberTile!==undefined){this.metrics.robberBuilds++;this.metrics.pieceBuilds++;}
    }else if(tile&&tile.id!==this.robberTile)this.metrics.robberMoves++;
    if(tile){
      this.models.updateRobberTransform(layer,tile,pose);
      this.renderer.domElement.dataset.robber=JSON.stringify({tile:tile.id,model:key,x:tile.x+pose.x,y:pose.y,z:tile.z+pose.z});
    }else delete this.renderer.domElement.dataset.robber;
    this.robberKey=key;this.robberTile=tile?.id;this.robberPose=pose;
    this.siteHintsDirty=true;return true;
  }
  set(state,mode) {
    const b=state.board;if(!b||this.disposed)return;
    const stateChanged=this.latestState!==state;
    const previousMode=this.mode,paused=Boolean(state.room?.paused);
    const sceneChanged=Boolean(state.homeDemo)!==Boolean(this.homeShowcase);
    const key=JSON.stringify([b.tiles.map(t=>[t.id,t.x,t.z,t.resource,t.number]),b.vertices.map(v=>[v.x,v.z]),b.ports]);
    const mapChanged=key!==this.landKey;
    if(mapChanged||sceneChanged||paused&&!this.environmentPaused)this.clearTransientAnimations();
    this.board=b;this.mode=mode;this.latestState=state;
    if(this.environmentPaused!==paused){
      this.environmentPaused=paused;this.syncEnvironmentQuality();
    }
    this.sceneClock.receive(state.room?.sceneClock||{elapsedMs:Math.max(0,(state.turnNo||1)-1)*15000,sampledAt:state.turnNo||0,running:false},performance.now());if(this.environmentPaused)this.update(0);
    if(sceneChanged){
      this.stopAmbient();this.ambientEnabled=false;this.ambientInterrupted=false;this.clearDemo();
      this.homeShowcase=Boolean(state.homeDemo);this.homeTime=0;this.homeSceneElapsed=0;this.sceneOverride=false;this.homeAngle=.25;this.viewMode='overview';
      this.homeFitPoints=this.homeShowcase?showcaseEnvelope(b):null;
    }
    let changed=false;
    if(mapChanged||this.refreshModels) {
      this.refreshModels=false;
      if(mapChanged){this.stopAmbient();this.ambientEnabled=false;this.ambientInterrupted=false;this.ambientOffset=null;this.followBaseline=null;this.viewMode='overview';}
      this.landKey=key;this.roadsKey=this.buildingsKey=this.robberKey=this.markerKey=null;this.terrainPresentation.dispose();this.models.releaseLayer(this.land);clearLayer(this.land);this.metrics.landBuilds++;changed=true;
      this.syncTerrainTier({request:false});
      this.playScale=b.tiles.length>19?Math.max(...b.tiles.map(t=>Math.hypot(t.x,t.z)+1.5))/5.8:1;
      this.boardScale=oceanScale(b,this.playScale);
      this.seaBase.scale.set(5.8*this.boardScale,.14,5.8*this.boardScale);
      this.environment.setBoard(b,this.boardScale);this.nightLights.setBoard(b);
      this.livingIsland?.setBoard(b,this.boardScale);
      // Permanent coast, labels and interaction anchors are built once. Pending
      // terrain shows only a flat resource base, not a second complete art style.
      buildTerrain(b,this.assets,this.land,{loadedTiles:new Set(b.tiles.map(t=>t.id)),loadedPorts:true});
      this.terrainPresentation.reset(b);this.updateModelStatus();
      this.tiles=b.tiles.map(t=>{
        // Invisible raycast surfaces share geometry/material and cost no draw calls.
        const hex=new THREE.Mesh(this.assets.geometries.hex,this.assets.material());hex.position.set(t.x,.235,t.z);hex.scale.set(.942,.075,.942);hex.userData={tile:t.id};hex.visible=false;this.land.add(hex);return hex;
      });
      this.numberFaces=addNumberTokens(b.tiles,this.assets,this.land,this.renderer.capabilities?.getMaxAnisotropy());
      this.portBounds=[];this.portTargets=[];
      for(const port of b.ports) {
        const g=portGeometry(b,port),p={...g.label3d,y:.36};this.portBounds.push(p);
        const label=this.portToken(port.resource);Object.assign(label.userData,{port:port.resource,kind:'port',id:port.id});label.position.set(p.x,p.y,p.z);this.land.add(label);this.portTargets.push(label);
      }
      // A newly created map uses the play canvas's current orientation. The
      // narrow home preview can otherwise carry its low landscape pitch into a
      // portrait game and leave most of the available play area empty.
      this.fitPoints=terrainFitPoints(b);if(mapChanged)this.reset({defaultOrientation:true});
      orientNumberTokens(this.numberFaces,this.camera.position,this.controls.target);
    }
    if(this.homeShowcase&&(mapChanged||sceneChanged))this.buildDemo(state);
    if(sceneChanged){this.reset({defaultOrientation:true});changed=true;}
    if(!mapChanged&&!sceneChanged&&previousMode!==mode&&this.viewMode==='overview'){
      const prior=this.placementOverview;
      if(!isPlacement(mode)&&prior&&prior.width===this.width&&prior.height===this.height&&prior.paddingKey===this.paddingKey){
        this.importView(prior);
      }else{
        const offset=this.camera.position.clone().sub(this.controls.target);
        const entering=isPlacement(mode)&&!isPlacement(previousMode);
        const overview=entering?this.exportView():null;
        if(this.adjustPlacementPitch(offset)){
          this.placementOverview=overview;this.camera.position.copy(this.controls.target).add(offset);
          this.updateProjection();this.fit(true);
        }
      }
    }
    if(this.updateRoads(state))changed=true;
    if(this.updateBuildings(state))changed=true;
    if(changed)this.syncLivingIsland();
    if(this.updateRobber(state))changed=true;
    const markerKey=JSON.stringify([mode,state.legal?.[mode]||[],[...(this.connectedRoads?.joined||[])]]);
    if(markerKey!==this.markerKey) {
      this.markerKey=markerKey;this.selectSite(null);clearLayer(this.markers);this.hintMeshes=null;this.metrics.markerBuilds++;this.markerTargets=[];changed=true;
      for(const tile of this.tiles)tile.userData={tile:tile.userData.tile,...(mode==='robber'&&state.legal?.robber.includes(tile.userData.tile)?{kind:'tile',id:tile.userData.tile}:{})};
      const sites=isPlacement(mode)?state.legal?.[mode]||[]:[];
      const shape=this.assets.geometries[mode==='road'?'box':mode==='city'?'site-city-ring':'site-ring'];
      const layers=[['outline',1.14,20],['marker',1,21]].map(([material,factor,order])=>({mesh:new THREE.InstancedMesh(shape,this.assets.materials.get(material),sites.length),factor,order}));
      this.markerRim=layers[0].mesh;
      const transform=new THREE.Object3D();
      for(const [index,id] of sites.entries()) {
        let x,z,rotation=0;if(mode==='road'){const e=b.edges[id],a=b.vertices[e.a],v=b.vertices[e.b];x=(a.x+v.x)/2;z=(a.z+v.z)/2;rotation=-Math.atan2(v.z-a.z,v.x-a.x);}else({x,z}=b.vertices[id]);
        const marker=new THREE.Object3D();marker.position.set(x,roadSiteHeight(mode,id,this.connectedRoads?.joined),z);
        marker.rotation.y=rotation;
        marker.userData={kind:mode==='road'?'edge':'vertex',id};this.markerTargets.push(marker);
        for(const {mesh,factor} of layers){transform.position.copy(marker.position);if(mode==='road'){transform.rotation.set(0,rotation,0);transform.scale.set(.52*factor,.009,.025*factor);}else{transform.rotation.set(-Math.PI/2,0,0);transform.scale.setScalar(factor);}transform.updateMatrix();mesh.setMatrixAt(index,transform.matrix);}
      }
      for(const {mesh,order} of layers){mesh.renderOrder=order;mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();if(sites.length)this.markers.add(mesh);else mesh.dispose();}
      this.renderer.domElement.dataset.siteShape=mode||'';
    }
    this.syncTerrainTier({request:false});
    this.requestModels(state,key);
    this.targets=[...this.tiles,...this.portTargets];
    if(stateChanged||changed)this.markActivity();
    this.scheduleDiceWarmup();
    this.syncScene();
    if(changed){this.siteHintsDirty=true;this.environment.lighting.markDirty();this.invalidate();}
  }
  dispose() {
    if(this.disposed)return;this.disposed=true;
    clearTimeout(this.contextLostTimer);this.contextLostTimer=0;this.cancelDiceWarmup();
    this.clearTransientAnimations();this.diceTray.dispose();this.onProjectionChange=null;this.stopFrame();this.stopAmbient();this.stopScene();this.clearDemo();this.events.abort();this.observer.disconnect();this.intersection.disconnect();this.controls.dispose();
    const root=typeof document!=='undefined'?document.documentElement:null;
    if(root?.style){root.style.removeProperty('--scene-warmth');delete root.dataset.sceneAtmosphere;}
    this.loadGeneration=(this.loadGeneration||0)+1;this.livingIsland.dispose();this.terrainPresentation.dispose();this.models.dispose();this.interaction.dispose();
    for(const group of [this.land,this.roadPieces,this.buildingPieces,this.robberPieces,this.markers,this.selectionLayer,this.feedbackLayer,this.blockedFxLayer,this.harvestFxLayer])clearLayer(group);
    this.numberFaces=[];
    this.postprocessing?.dispose();this.postprocessing=this.sharpBandGrade=null;
    this.roadLights.dispose();this.nightLights.dispose();this.environment.dispose();this.scene.clear();this.assets.dispose();this.renderer.dispose();
    if(!this.contextLost)this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

