import {normalizeQuality} from '../../graphics-quality.js';

export const CATAN_PHASES=Object.freeze({
 day:{sunColor:0xffe2b6,sunIntensity:4.05,skyColor:0xdff0ff,groundColor:0x6f8470,skyIntensity:.68,rimIntensity:.84,direction:[-8,8,-7]},
 dusk:{sunColor:0xffb36b,sunIntensity:2.35,skyColor:0x8ea9d8,groundColor:0x54505c,skyIntensity:.52,rimIntensity:.65,direction:[-8,4,-6]},
 night:{sunColor:0xaad0ff,sunIntensity:1.65,skyColor:0x5882ba,groundColor:0x25384f,skyIntensity:.46,rimIntensity:.56,direction:[5,9,-10]},
});
export const CATAN_DAYLIGHT=Object.freeze({...CATAN_PHASES.day,sunDirection:CATAN_PHASES.day.direction,
 exposure:1.04,shadowMapSize:2048,shadowRadius:1.05,shadowNormalBias:.018,shadowBias:-.00012,suggestedSeaColor:0x397f82});
export function installCatanDaylight(THREE,{scene,renderer,radius=6.6,mobile=false,lowPower=false,previousLights=[],invalidate=()=>{}}={}){
 if(!scene?.add||!renderer?.shadowMap)throw new TypeError('scene and renderer are required');
 if(!(radius>0)||!Number.isFinite(radius))throw new RangeError('radius must be positive');
 if(!Array.isArray(previousLights)||previousLights.some(x=>!x?.isLight))throw new TypeError('previousLights must contain Lights');
 if(typeof invalidate!=='function')throw new TypeError('invalidate must be a function');
 const saved={toneMapping:renderer.toneMapping,toneMappingExposure:renderer.toneMappingExposure,outputColorSpace:renderer.outputColorSpace,shadowType:renderer.shadowMap.type,shadowEnabled:renderer.shadowMap.enabled,shadowAutoUpdate:renderer.shadowMap.autoUpdate};
 const detached=previousLights.map(light=>({light,parent:light.parent}));for(const {light,parent}of detached)parent?.remove(light);
 const group=new THREE.Group();group.name='CatanDaylightV7';
 const sky=new THREE.HemisphereLight();sky.name='CatanSkyFill';
 const sun=new THREE.DirectionalLight();sun.name='CatanSun';sun.target.position.set(0,.25,0);
 const rim=new THREE.DirectionalLight(0x9fdaff);rim.name='CatanRim';rim.castShadow=false;rim.target=sun.target;
 sun.shadow.mapSize.setScalar(CATAN_DAYLIGHT.shadowMapSize);sun.shadow.normalBias=.018;sun.shadow.bias=-.00012;
 group.add(sky,sun,rim,sun.target);scene.add(group);
 renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.AgXToneMapping;renderer.toneMappingExposure=CATAN_DAYLIGHT.exposure;
 renderer.shadowMap.type=THREE.PCFShadowMap;renderer.shadowMap.autoUpdate=false;
 let disposed=false,boardRadius=Math.max(3,radius),phase='day',weather='clear',transition=null;
 const quality={quality:lowPower?'smooth':'cinematic',mobile:Boolean(mobile),lowPower:Boolean(lowPower)};
 function stateFor(p,w){
  const a=CATAN_PHASES[p],cloud=w==='overcast';
  return {sunColor:new THREE.Color(a.sunColor).lerp(new THREE.Color(0xe3eaf2),cloud?.65:0),skyColor:new THREE.Color(a.skyColor),groundColor:new THREE.Color(a.groundColor),sunIntensity:a.sunIntensity*(cloud?.45:1),rimIntensity:a.rimIntensity,skyIntensity:a.skyIntensity*(cloud?1.18:1),direction:new THREE.Vector3(...a.direction).normalize(),shadowRadius:cloud?1.6:1.05};
 }
 let current=stateFor(phase,weather);
 function copyState(s){return {...s,sunColor:s.sunColor.clone(),skyColor:s.skyColor.clone(),groundColor:s.groundColor.clone(),direction:s.direction.clone()};}
 const lastShadowDirection=new THREE.Vector3();
 let lastShadowRadius,lastShadowsEnabled,lastBoardRadius,hasShadowSnapshot=false;
 function shadowAngleThreshold(){return (2*boardRadius)/Math.max(1,sun.shadow.mapSize.x)/1.5;}
 function markDirty(){if(!disposed)apply({forceShadow:true});}
 function apply({forceShadow=false,notify=true}={}){
  const shadows=!quality.lowPower;
  renderer.shadowMap.enabled=shadows;sun.castShadow=shadows;
  sun.color.copy(current.sunColor);sky.color.copy(current.skyColor);sky.groundColor.copy(current.groundColor);
  sun.intensity=current.sunIntensity;sky.intensity=current.skyIntensity;
  rim.intensity=current.rimIntensity;
  rim.position.set(-current.direction.x,.32,-current.direction.z).multiplyScalar(boardRadius*2.5).add(sun.target.position);
  sun.position.copy(current.direction).multiplyScalar(boardRadius*2.5).add(sun.target.position);sun.shadow.radius=current.shadowRadius;
  if(forceShadow||!hasShadowSnapshot||shadows!==lastShadowsEnabled||boardRadius!==lastBoardRadius||
    (shadows&&(Math.abs(current.shadowRadius-lastShadowRadius)>.05||lastShadowDirection.angleTo(current.direction)>=shadowAngleThreshold()))){
    renderer.shadowMap.needsUpdate=shadows;
    lastShadowDirection.copy(current.direction);lastShadowRadius=current.shadowRadius;
    lastShadowsEnabled=shadows;lastBoardRadius=boardRadius;hasShadowSnapshot=true;
  }
  if(notify)invalidate();
 }
 function setBoardRadius(value){
  if(disposed)return;
  if(!(value>0)||!Number.isFinite(value))throw new RangeError('radius must be positive');
  boardRadius=Math.max(3,value);Object.assign(sun.shadow.camera,{left:-boardRadius,right:boardRadius,top:boardRadius,bottom:-boardRadius,near:.1,far:boardRadius*5.5});sun.shadow.camera.updateProjectionMatrix();apply({forceShadow:true});
 }
 function setQuality(next={}){
  if(disposed)return;
  if(!next||typeof next!=='object')throw new TypeError('quality must be an object');
  if('mobile'in next)quality.mobile=Boolean(next.mobile);
  if('quality'in next||'lowPower'in next){
    quality.quality=next.lowPower?'smooth':normalizeQuality(next.quality);
    quality.lowPower=quality.quality==='smooth';
    const size=quality.quality==='cinematic'?CATAN_DAYLIGHT.shadowMapSize:1024;
    if(quality.lowPower||sun.shadow.mapSize.x!==size){
      sun.shadow.dispose();sun.shadow.map=null;sun.shadow.mapPass=null;
    }
    sun.shadow.mapSize.setScalar(size);
  }
  apply({forceShadow:true});
 }
 function setEnvironment(next={}){
  if(disposed)return;
  const p=next.phase??phase,w=next.weather??weather,duration=next.transitionSeconds??0;
  if(!Object.hasOwn(CATAN_PHASES,p)||!['clear','overcast'].includes(w))throw new RangeError('phase: day/dusk/night; weather: clear/overcast');
  if(!Number.isFinite(duration)||duration<0)throw new RangeError('transitionSeconds must be nonnegative');
  const target=stateFor(p,w);phase=p;weather=w;
  if(duration===0){current=target;transition=null;apply();}
  else {transition={from:copyState(current),to:target,elapsed:0,duration};markDirty();}
 }
 // Absolute shared appearance state. mix is already eased by caller; no clock/easing here.
 function setState(next={}){
  if(disposed)return;
  if('phase'in next){next={...next,from:next.phase,to:next.phase,mix:1};}
  const {from,to,mix}=next,w=next.weather??weather;
  if(!Object.hasOwn(CATAN_PHASES,from)||!Object.hasOwn(CATAN_PHASES,to)||!['clear','overcast'].includes(w)||!Number.isFinite(mix)||mix<0||mix>1)throw new RangeError('valid from/to/mix and weather required');
  const a=stateFor(from,w),b=stateFor(to,w),value=copyState(a);
  for(const key of ['sunColor','skyColor','groundColor'])value[key].lerp(b[key],mix);
  if(next.direction!==undefined)copyDirection(value.direction,next.direction);
  else value.direction.lerp(b.direction,mix).normalize();
  for(const key of ['sunIntensity','skyIntensity','rimIntensity','shadowRadius'])value[key]=a[key]+(b[key]-a[key])*mix;
  current=value;phase=mix===0?from:to;weather=w;transition=null;apply();
 }
 // Caller supplies elapsed seconds from its existing finite transition/render path.
 // Returns true while more transition frames are needed; never schedules one itself.
 function update(deltaSeconds){
  if(disposed||!transition)return false;
  if(!Number.isFinite(deltaSeconds)||deltaSeconds<0)throw new RangeError('deltaSeconds must be nonnegative');
  transition.elapsed+=deltaSeconds;const t=Math.min(1,transition.elapsed/transition.duration),u=t*t*(3-2*t),a=transition.from,b=transition.to;
  for(const key of ['sunColor','skyColor','groundColor'])current[key].copy(a[key]).lerp(b[key],u);
  current.direction.copy(a.direction).lerp(b.direction,u).normalize();
  for(const key of ['sunIntensity','skyIntensity','rimIntensity','shadowRadius'])current[key]=a[key]+(b[key]-a[key])*u;
  if(t===1)transition=null;apply();return transition!==null;
 }
 // Match the visible sky source; call after update() if sky owns the direction.
 function copyDirection(target,value){
  const array=Array.isArray(value);
  if(array?value.length!==3:!value?.isVector3)throw new TypeError('source direction requires three coordinates');
  const x=array?value[0]:value.x,y=array?value[1]:value.y,z=array?value[2]:value.z;
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||x*x+y*y+z*z<1e-12)
    throw new TypeError('source direction must be a finite nonzero vector');
  target.set(x,y,z).normalize();
 }
 function setSourceDirection(value){
  if(disposed)return;
  copyDirection(current.direction,value);apply();
 }
 function getLightingState(){return {direction:current.direction.clone(),color:sun.color.clone(),intensity:sun.intensity,phase,weather};}
 function getState(){return {phase,weather,...quality,transitionActive:transition!==null,transitionProgress:transition?Math.min(1,transition.elapsed/transition.duration):1,disposed};}
 function dispose({restorePreviousLights=false,restoreRenderer=false}={}){
  if(disposed)return;disposed=true;transition=null;group.removeFromParent();sun.shadow.dispose();
  if(restorePreviousLights)for(const {light,parent}of detached)parent?.add(light);
  if(restoreRenderer){renderer.toneMapping=saved.toneMapping;renderer.toneMappingExposure=saved.toneMappingExposure;renderer.outputColorSpace=saved.outputColorSpace;renderer.shadowMap.type=saved.shadowType;renderer.shadowMap.enabled=saved.shadowEnabled;renderer.shadowMap.autoUpdate=saved.shadowAutoUpdate;renderer.shadowMap.needsUpdate=true;}
 }
 setBoardRadius(radius);
 return {group,sky,sun,rim,markDirty,setBoardRadius,setQuality,setEnvironment,setState,update,getState,getLightingState,setSourceDirection,dispose};
}

