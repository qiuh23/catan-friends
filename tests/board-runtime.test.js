import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {Board,IDLE_AFTER_MS} from '../src/board3d.js';
import {createHomeExample} from '../src/home-showcase.js';
import {LivingIsland} from '../src/visuals/living-island.js';
import {DiceTray3D} from '../src/visuals/dice3d.js';
import {createBoardEnvironment} from '../src/visuals/board-environment.js';
import {BoardModels,TERRAIN_URL} from '../src/visuals/board-models.js';
import {recordingCanvas} from './fixtures/board-scene.js';
import {mockGlobal} from './fixtures/dom.js';

function clock(t){
  let now=100,id=0;
  const tasks=new Map();
  mockGlobal(t,'performance',{now:()=>now});
  mockGlobal(t,'document',{hidden:false});
  mockGlobal(t,'setTimeout',(fn,ms)=>{tasks.set(++id,{fn,ms});return id;});
  mockGlobal(t,'clearTimeout',key=>tasks.delete(key));
  mockGlobal(t,'cancelAnimationFrame',()=>{});
  return {
    tasks,
    step(){
      assert.equal(tasks.size,1);
      const [key,{fn,ms}]=tasks.entries().next().value;
      tasks.delete(key);now+=ms;fn();
    },
  };
}

function sceneBoard(){
  return Object.assign(Object.create(Board.prototype),{
    visible:true,latestState:{},pointers:new Set(),ambientTimer:0,
    renderer:{domElement:{dataset:{}}},sceneClock:{elapsed:now=>now},
    environment:{setCycle(){},getState:()=>({transitionActive:false})},
    syncWarmLights(){},invalidate(ms){this.target=ms;},
  });
}

test('one 24 Hz timer advances the camera and demo independently and stops when hidden',t=>{
  const timer=clock(t),b=sceneBoard();
  Object.assign(b,{homeShowcase:true,ambientEnabled:true,autoOrbitEnabled:true,
    homeAngle:0,homeTime:0,homeSceneElapsed:0,camera:{position:new THREE.Vector3(5,5,5)},
    controls:{target:new THREE.Vector3()},animateDemo(time){this.demo=time;}});
  b.scheduleAmbient();b.scheduleAmbient();
  timer.step();
  assert.equal(b.ambientTimer,0);assert.equal(b.target,1000/24);
  assert.ok(b.homeAngle>0&&b.homeTime>0&&b.homeSceneElapsed>0);
  const {homeAngle,demo,sceneTimer}=b;
  b.manualInput();
  assert.equal(b.sceneTimer,sceneTimer);
  timer.step();
  assert.equal(b.homeAngle,homeAngle);assert.ok(b.demo>demo);
  document.hidden=true;timer.step();
  assert.equal(b.sceneTimer,0);assert.equal(timer.tasks.size,0);
});

test('idle downclock preserves island speed and activity immediately replaces the sleeping timer',t=>{
  const timer=clock(t),b=sceneBoard();
  const island=b.livingIsland=new LivingIsland(new THREE.Scene(),{});
  island.scale=1;
  t.after(()=>island.dispose());
  b.markActivity();
  assert.equal(b.schedulerInterval(100+IDLE_AFTER_MS-1),1000/18);
  assert.equal(b.schedulerInterval(100+IDLE_AFTER_MS),125);
  b.lastActivityAt=-IDLE_AFTER_MS;b.syncScene();
  timer.step();assert.equal(b.target,125);assert.equal(island.time,.125);
  const sleeping=b.sceneTimer;
  b.markActivity();
  assert.ok(!timer.tasks.has(sleeping));
  timer.step();assert.equal(b.target,1000/18);
  b.mobile=true;b.lastActivityAt=-IDLE_AFTER_MS;
  b.syncScene();const start=island.time;
  timer.step();assert.equal(b.target,1000/6);
  assert.ok(Math.abs(island.time-start-1/6)<1e-9);
  for(const override of [{pointers:new Set([1])},{focusAnimation:{}},{robberHop:{}}]){
    const active=Object.assign(Object.create(b),override);
    assert.equal(active.schedulerInterval(),1000/15);
  }
  b.environmentPaused=true;b.syncScene();
  assert.equal(timer.tasks.size,0);assert.equal(island.last,null);
});

test('showcase reuses reveals and skips settled shadow updates and diagnostic writes',()=>{
  const b=sceneBoard(),dataset=b.renderer.domElement.dataset;
  let dirty=0;
  Object.assign(b,{latestState:createHomeExample(),homeShowcase:true,demoRoadReveals:new Map(),
    demoParts:{animate(){},dispose(){}},flushDiagnostics(){},
    roadLights:{setReveal(map){assert.equal(map,reveals);}}});
  const reveals=b.demoRoadReveals;
  b.environment.lighting={markDirty(){dirty++;}};
  b.animateDemo(24);
  assert.equal(dirty,1);assert.equal(reveals.size,6);
  for(let i=1;i<=48;i++)b.animateDemo(24+i/24);
  assert.equal(dirty,1);assert.equal(dataset.demo,undefined);
  b.setDiagnostics(true);assert.deepEqual(JSON.parse(dataset.demo),b.lastDemoSnapshot);
  b.setDiagnostics(false);b.latestState.robber=0;b.animateDemo(26);
  assert.equal(dirty,2);assert.equal(dataset.demo,undefined);
  b.animateDemo(3.4);b.animateDemo(3.6);
  assert.equal(dirty,4);
  b.animateDemo(4.1);assert.equal(dirty,4,'road length does not change the shadow state');
  b.animateDemo(1.2);b.animateDemo(1.21);
  assert.equal(dirty,6,'exact zero is separate from a small reveal');
  b.clearDemo();assert.equal(reveals.size,0);assert.equal(b.demoShadowState,null);
  assert.equal(b.lastDemoSnapshot,null);assert.equal(dataset.demo,undefined);
});

test('dice prewarm uploads each shared texture once, stays invisible and cancels on leaving',async t=>{
  const timer=clock(t),b=sceneBoard(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const tray=new DiceTray3D({assets:{createCanvas:recordingCanvas},scene});
  const uploads=[],compiles=[];
  const renderer={initTexture:tex=>uploads.push(tex),compileAsync:async(...args)=>compiles.push(args)};
  Object.assign(b,{board:{},diceTray:tray,renderer,camera});
  b.scheduleDiceWarmup();b.homeShowcase=true;b.scheduleDiceWarmup();
  assert.equal(timer.tasks.size,0);
  b.homeShowcase=false;b.scheduleDiceWarmup();b.scheduleDiceWarmup();
  timer.step();await tray.warm({renderer,camera});
  assert.equal(tray.faceMaterials.length,12);assert.equal(tray.group.visible,false);
  assert.equal(uploads.length,25);assert.equal(new Set(uploads).size,25);
  assert.equal(compiles.length,1);assert.deepEqual(compiles[0],[tray.group,camera,scene]);
  tray.dispose();await tray.warm({renderer,camera});assert.equal(tray.dice,null);
});

test('context recovery preserves phase and coast, rebuilds passes and reuploads live and cached textures',async t=>{
  const timer=clock(t),b=sceneBoard(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const renderer=b.renderer,seaMesh=new THREE.Mesh();
  renderer.shadowMap={};
  const env=createBoardEnvironment({renderer,scene,camera,seaMesh});
  env.setBoard(createHomeExample().board);env.setCycle(139000);
  const state=env.getState(),coast=env.sea.material.uniforms.uCoast.value;
  const tray=new DiceTray3D({assets:{createCanvas:recordingCanvas},scene});
  await tray.warm();
  const label=new THREE.CanvasTexture(recordingCanvas()),model=new THREE.Mesh();
  model.material.map=new THREE.DataTexture();
  const evicted=new THREE.Mesh();
  evicted.material.map=new THREE.DataTexture();
  const evictedVersion=evicted.material.map.version,highUrl=TERRAIN_URL+'cached.glb';
  const models=new BoardModels({Loader:class{
    async loadAsync(url){return {scene:url===highUrl?evicted:model};}
  }});
  t.after(()=>models.dispose());
  await models.load('/cached');
  await models.load(highUrl);
  models.evictHighTerrain({force:true});
  assert.equal(models.ready.has(highUrl),false);
  const textures=[label,model.material.map,coast,...tray.textures()];
  const versions=textures.map(tex=>tex.version);
  let disposed=0,fallbacks=0,suspended=0,prevented=0;
  Object.assign(b,{scene,camera,environment:env,stutter:{suspend(){suspended++;}},
    board:{},diceTray:tray,assets:{textures:new Map([['label',label]])},
    models,sceneOverride:true,
    postprocessing:{dispose(){disposed++;}},appliedQuality:'standard',sharpBandGrade:{},
    resize(){assert.equal(this.postprocessing,null);assert.equal(this.appliedQuality,null);assert.equal(this.sharpBandGrade,null);},
    onContextLostFallback(){fallbacks++;}});
  const lose=()=>b.webglcontextlost({preventDefault(){prevented++;}});
  b.syncScene();lose();
  assert.ok(prevented&&suspended);assert.equal(b.sceneTimer,0);
  assert.equal(timer.tasks.get(b.contextLostTimer).ms,6000);
  b.syncScene();Board.prototype.invalidate.call(b);assert.equal(timer.tasks.size,1);
  b.webglcontextrestored();
  assert.equal(b.contextLostTimer,0);assert.equal(disposed,1);assert.equal(fallbacks,0);
  assert.deepEqual(env.getState(),state);assert.equal(renderer.shadowMap.needsUpdate,true);
  assert.ok(b.sceneTimer&&b.cancelPendingWarmup);assert.equal(tray.warmed,false);
  textures.forEach((tex,i)=>assert.equal(tex.version,versions[i]+1));
  assert.equal(evicted.material.map.version,evictedVersion);
  lose();timer.step();assert.equal(fallbacks,1);
  b.restoreContext=()=>{throw Error('restore failed');};
  b.webglcontextrestored();assert.equal(fallbacks,2);
  tray.dispose();env.dispose();label.dispose();seaMesh.material.dispose();seaMesh.geometry.dispose();
});
