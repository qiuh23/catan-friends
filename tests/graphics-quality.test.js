import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBoard} from '../shared/board.js';
import {normalizeQuality,stepDownQuality,boardPixelRatio,AnimationStutterMonitor,createQualityPreference,QUALITY_KEY,QUALITY_HINT_KEY} from '../src/graphics-quality.js';
import {createBoardEnvironment} from '../src/visuals/board-environment.js';
import {createNightLights} from '../src/visuals/night-lights.js';
import {Board} from '../src/board3d.js';
const storage=()=>{const data=new Map();return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value)};};
test('cinematic is the default; only valid explicit choices persist and suppress suggestions',()=>{
  const s=storage(),p=createQualityPreference(s);assert.equal(p.value,'cinematic');assert.equal(p.canSuggest,true);
  p.choose('smooth');assert.equal(s.getItem(QUALITY_KEY),'smooth');assert.equal(createQualityPreference(s).value,'smooth');assert.equal(p.canSuggest,false);
  p.choose('cinematic');assert.equal(createQualityPreference(s).value,'cinematic');assert.equal(createQualityPreference(s).canSuggest,false);
  s.setItem(QUALITY_KEY,'automatic');assert.equal(createQualityPreference(s).value,'cinematic');assert.equal(createQualityPreference(s).canSuggest,true);
});
test('showing once is durable across reloads and does not change cinematic quality',()=>{
  const s=storage(),p=createQualityPreference(s);p.markShown();assert.equal(p.value,'cinematic');assert.equal(p.canSuggest,false);assert.equal(s.getItem(QUALITY_HINT_KEY),'1');
  const reloaded=createQualityPreference(s);assert.equal(reloaded.canSuggest,false);assert.equal(reloaded.value,'cinematic');assert.equal(s.getItem(QUALITY_KEY),null);
});
test('unavailable storage keeps choices and once-only status in this page without throwing',()=>{
  const p=createQualityPreference({getItem(){throw Error('blocked');},setItem(){throw Error('quota');}});
  p.markShown();assert.equal(p.canSuggest,false);assert.equal(p.value,'cinematic');p.choose('smooth');assert.equal(p.value,'smooth');
  assert.equal(createQualityPreference().value,'cinematic');
});
test('legacy preferences migrate on the next choice and automatic fallback stays session-local',()=>{
  const s=storage();
  for(const [value,tier] of [['high','cinematic'],['low','smooth'],['standard','standard']]){
    s.setItem(QUALITY_KEY,value);
    const pref=createQualityPreference(s);
    assert.equal(pref.value,tier);assert.equal(pref.canSuggest,false);
    pref.choose(value);assert.equal(s.getItem(QUALITY_KEY),tier);
  }
  assert.equal(normalizeQuality(undefined),'cinematic');
  assert.deepEqual(['cinematic','standard','smooth','high','low'].map(stepDownQuality),
    ['standard','smooth','smooth','standard','smooth']);
  const pref=createQualityPreference(s);
  assert.equal(pref.locked,true);
  assert.equal(pref.stepDown(),false);assert.equal(pref.value,'standard');
  for(const tier of ['smooth','cinematic','standard']){
    pref.choose(tier);assert.equal(pref.value,tier);assert.equal(pref.stepDown(),false);
  }
  assert.equal(createQualityPreference(s).value,'standard');
  const active=createQualityPreference();
  assert.ok(active.stepDown());assert.equal(active.value,'standard');
  assert.equal(active.locked,false);
  active.keep();assert.equal(active.stepDown(),false);assert.equal(active.value,'standard');
});
test('all tiers cap both native DPR and physical pixels, with legacy lowPower forcing smooth',()=>{
  for(const [quality,cap,budget] of [['cinematic',2,2400000],['standard',1.5,1800000],['smooth',1.25,1200000]]){
    for(const mobile of [false,true]){
      const options={quality,mobile};
      assert.equal(boardPixelRatio(300,400,4,options),cap);
      assert.equal(boardPixelRatio(300,400,1,options),1);
      const expected=mobile&&quality==='cinematic'?1800000:budget;
      assert.equal(boardPixelRatio(3840,2160,3,options),Math.sqrt(expected/(3840*2160)));
      assert.equal(boardPixelRatio(300,400,4,{...options,lowPower:true}),1.25);
    }
  }
});
function frames(m,{start=3000,duration=7500,step=120,...sample}={}){let hints=0;for(let now=start;now<=start+duration;now+=step)if(m.sample(now,{active:true,targetMs:1000/60,...sample}))hints++;return hints;}
test('intentional idle, active, home and direct animation is never mistaken for slow animation',()=>{
  for(const hz of [6,8,15,18,20,24,30,60]){const m=new AnimationStutterMonitor();assert.equal(frames(m,{duration:30000,step:1000/hz,targetMs:1000/hz}),0);}
});
test('three consecutive slow windows suggest; transient spikes and interrupted windows do not',()=>{
  for(const hz of [20,24,30,60])assert.equal(frames(new AnimationStutterMonitor(),{targetMs:1000/hz}),1);
  assert.equal(frames(new AnimationStutterMonitor(),{duration:5000}),0);
  const m=new AnimationStutterMonitor();frames(m,{duration:4400});m.suspend(7500);assert.equal(frames(m,{start:10000,duration:4400}),0);
  const mixed=new AnimationStutterMonitor();frames(mixed,{duration:4400});frames(mixed,{start:7440,duration:2500,step:1000/60});assert.equal(frames(mixed,{start:10000,duration:4400}),0);
});
test('idle, loading, blur/background, resize cooldown and suspension gaps never provide evidence',()=>{
  for(const flags of [{active:false},{foreground:false},{settled:false}])assert.equal(frames(new AnimationStutterMonitor(),{duration:30000,...flags}),0);
  const m=new AnimationStutterMonitor();frames(m,{duration:4400});assert.equal(m.sample(20000,{active:true}),false);assert.equal(frames(m,{start:22500,duration:4400}),0);
  m.suspend(30000);assert.equal(frames(m,{start:30000,duration:2000}),0);
});
test('mobile keeps full sky, shadows and harbour lights until smooth mode',()=>{
  const scene=new THREE.Scene(),renderer={shadowMap:{}},seaMesh=new THREE.Mesh(new THREE.CylinderGeometry(),new THREE.MeshBasicMaterial());
  const env=createBoardEnvironment({scene,camera:new THREE.PerspectiveCamera(),renderer,seaMesh});
  env.setQuality({mobile:true});assert.equal(renderer.shadowMap.enabled,true);assert.equal(env.sky.getState().lowQuality,false);
  const lanterns=createNightLights(scene);lanterns.setBoard(createBoard(()=>.43));lanterns.setNight(1,{mobile:true});
  const lights=[];scene.traverse(o=>{if(o.isPointLight)lights.push(o);});assert.equal(lights.length,2);assert.ok(lights.every(l=>l.intensity>0));
  env.setQuality({lowPower:true});lanterns.setNight(1,{lowPower:true});assert.equal(renderer.shadowMap.enabled,false);assert.ok(lights.every(l=>l.intensity===0));
  env.setQuality({});lanterns.setNight(1,{});assert.equal(renderer.shadowMap.enabled,true);assert.ok(lights.every(l=>l.intensity>0));
  lanterns.dispose();env.dispose();seaMesh.geometry.dispose();seaMesh.material.dispose();
});
test('quality switching reuses the board and does not mutate the player camera',()=>{
  const b={quality:'cinematic',lowPower:false,stutter:new AnimationStutterMonitor(),camera:{view:'manual'},resize(){this.resized=(this.resized||0)+1;}};
  Board.prototype.setQuality.call(b,{quality:'standard'});assert.equal(b.lowPower,false);assert.equal(b.quality,'standard');
  Board.prototype.setQuality.call(b,{quality:'low'});assert.equal(b.lowPower,true);assert.equal(b.quality,'smooth');
  Board.prototype.setQuality.call(b,{quality:'cinematic'});assert.equal(b.lowPower,false);assert.equal(b.camera.view,'manual');assert.equal(b.resized,3);
});

test('an already open tab respects a choice or shown marker written by another tab',()=>{
  const s=storage(),first=createQualityPreference(s),second=createQualityPreference(s);
  first.markShown();assert.equal(second.canSuggest,false);
  const other=storage(),a=createQualityPreference(other),b=createQualityPreference(other);a.choose('cinematic');assert.equal(b.canSuggest,false);
  assert.equal(b.locked,true);assert.equal(b.stepDown(),false);
});

test('changing intended cadence starts fresh evidence rather than joining unrelated windows',()=>{
  const m=new AnimationStutterMonitor();frames(m,{duration:4400});
  assert.equal(frames(m,{start:7500,duration:4400,targetMs:50}),0);
});

test('60Hz interaction distinguishes sustained 15–24 FPS from 30 FPS and isolated spikes',()=>{
  for(const fps of [15,20,24,30,60])
    assert.equal(frames(new AnimationStutterMonitor(),{step:1000/fps}),fps<30?1:0);
  const monitor=new AnimationStutterMonitor();
  let now=3000;
  for(let frame=0;now<30000;frame++){
    now+=frame%7===0?80:1000/60;
    assert.equal(monitor.sample(now,{active:true}),false);
  }
});
