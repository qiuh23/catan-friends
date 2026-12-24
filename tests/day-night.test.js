import test from 'node:test';
import assert from 'node:assert/strict';
import {Room} from '../shared/room.js';
import {createRoomFromInput} from '../shared/room-create.js';
import {GAME_DAY_MS,projectSceneClock,updateSceneClock} from '../shared/scene-clock.js';
import {dayNightAt,SceneClock} from '../src/visuals/day-night.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createBoardEnvironment} from '../src/visuals/board-environment.js';
const at=1_000_000;
const send=(room,id,action,now)=>room.handle(id,{id:crypto.randomUUID(),revision:room.record.revision,action},now);
async function playing(){const room=await createRoomFromInput({token:crypto.randomUUID(),name:'房主'},at),host=room.record.hostId,guest=room.join('guest','朋友',at);send(room,host,{type:'addBot'},at);send(room,guest,{type:'ready'},at);room.presence([host,guest],at);send(room,host,{type:'start'},at);return {room,host,guest};}
test('actual start, pause/resume, offline, restore and rematch own one public clock',async()=>{
  const {room,host,guest}=await playing();
  const clock=(r=room,t=at)=>r.snapshot(host,[host,guest],t).state.room.sceneClock;
  assert.deepEqual(clock(),{elapsedMs:0,sampledAt:at,running:true});
  assert.deepEqual(clock(room,at+180000),room.snapshot(guest,[host,guest],at+180000).state.room.sceneClock);
  send(room,host,{type:'pause'},at+180000);assert.equal(clock(room,at+400000).elapsedMs,180000);assert.equal(clock().running,false);
  send(room,host,{type:'resume'},at+400000);assert.equal(clock(room,at+410000).elapsedMs,190000);
  room.presence([guest],at+410000);assert.equal(clock().running,true,'host departure must not pause peers');
  room.presence([],at+420000);assert.equal(clock(room,at+430000).elapsedMs,200000);
  const restored=new Room(structuredClone(room.record),at+450000);restored.presence([host],at+450000);assert.equal(clock(restored,at+460000).elapsedMs,210000);
  restored.record.game.phase='finished';updateSceneClock(restored.record,at+460000,[host]);assert.equal(clock(restored,at+480000).elapsedMs,210000);
  send(restored,host,{type:'rematch'},at+480000);assert.equal(clock(restored,at+490000).elapsedMs,0);assert.equal(clock(restored).running,false);
  assert.ok(!('sceneClock'in restored.record.game),'visual clock must not affect rules/random state');
});
test('server restart recovery excludes downtime; legacy saves migrate without touching game data',async()=>{
  const {room,host}=await playing();room.presence([host],at+5000);
  const restarted=new Room(structuredClone(room.record),at+20000);restarted.presence([],at+20000,true);
  assert.equal(projectSceneClock(restarted.record,at+30000).elapsedMs,5000);
  const legacy=structuredClone(room.record);delete legacy.sceneClock;legacy.game.turnNo=9;const before=JSON.stringify(legacy.game);
  const migrated=new Room(legacy,at+5000);assert.equal(JSON.stringify(migrated.record.game),before);assert.equal(projectSceneClock(migrated.record,at+5000).elapsedMs,120000);
});
test('duplicate/rejected commands and chat never advance the room visual state',async()=>{
  const {room,host}=await playing();const command={id:crypto.randomUUID(),revision:room.record.revision,action:{type:'pause'}};
  room.handle(host,command,at+5000);const before=structuredClone(room.record.sceneClock);
  room.handle(host,command,at+6000);assert.deepEqual(room.record.sceneClock,before);
  assert.throws(()=>send(room,host,{type:'roll'},at+7000));assert.deepEqual(room.record.sceneClock,before);
  send(room,host,{type:'chat',text:'hello'},at+8000);assert.deepEqual(room.record.sceneClock,before);
});
test('finite continuous appearance includes an obvious dusk and night during a short game',()=>{
  assert.equal(dayNightAt(60000).to,'day');assert.equal(dayNightAt(270000).to,'dusk');assert.equal(dayNightAt(360000).night,1);
  for(let t=0;t<=GAME_DAY_MS;t+=100){const a=dayNightAt(t),b=dayNightAt(t+.1);assert.ok(a.direction.every(Number.isFinite));for(const body of ['sun','moon'])for(const key of ['x','y','opacity'])assert.ok(Math.abs(a[body][key]-b[body][key])<.0001);}
  assert.deepEqual(dayNightAt(0),dayNightAt(GAME_DAY_MS));
});
test('client anchors ignore UI rerenders and local wall-clock differences; pause is exact',()=>{
  const a=new SceneClock(),b=new SceneClock(),sample={elapsedMs:100000,sampledAt:at,running:true};
  a.receive(sample,100);b.receive(sample,10000);assert.equal(a.elapsed(500),b.elapsed(10400));a.receive(sample,500);assert.equal(a.elapsed(600),100500);
  a.receive({...sample,elapsedMs:101000,running:false},600);assert.equal(a.elapsed(600000),101000);
});
for(const [quality,mapSize] of [['cinematic',2048],['standard',1024]])test(quality+' keeps sky and light aligned each frame and redraws shadows at the texel threshold',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),renderer={shadowMap:{}},seaMesh=new THREE.Mesh(new THREE.CylinderGeometry(),new THREE.MeshBasicMaterial());
  const environment=createBoardEnvironment({scene,camera,renderer,seaMesh});const originalChildren=scene.children.length;
  let snapshot,previous,frames=0,updates=0;
  environment.setQuality({quality});
  assert.deepEqual(environment.lighting.sun.shadow.mapSize.toArray(),[mapSize,mapSize]);
  const threshold=2*6.6/environment.lighting.sun.shadow.mapSize.x/1.5;
  for(let t=0;t<GAME_DAY_MS;t+=33){
    renderer.shadowMap.needsUpdate=false;environment.setCycle(t);
    const expected=new THREE.Vector3(...dayNightAt(t).direction).normalize(),sun=environment.lighting.sun;
    assert.ok(environment.sky.getLightingState().direction.distanceTo(expected)<1e-9);
    assert.ok(sun.position.clone().sub(sun.target.position).normalize().distanceTo(expected)<1e-9);
    if(previous)assert.ok(expected.distanceTo(previous)>0&&expected.angleTo(previous)<.02);
    assert.equal(renderer.shadowMap.needsUpdate,!snapshot||snapshot.angleTo(expected)>=threshold);
    if(renderer.shadowMap.needsUpdate){snapshot=expected;updates++;}
    previous=expected;frames++;
    assert.equal(sun.castShadow,true);
  }
  assert.ok(updates>1&&updates<frames*.05*(mapSize/1024),`shadow updates ${updates}/${frames}`);
  console.log(`Daylight shadow updates ${updates}/${frames}`);
  renderer.shadowMap.needsUpdate=false;environment.lighting.markDirty();assert.equal(renderer.shadowMap.needsUpdate,true);
  environment.setQuality({mobile:true});environment.setCycle(200000);assert.equal(renderer.shadowMap.enabled,true);
  environment.setQuality({lowPower:true});assert.equal(renderer.shadowMap.enabled,false);
  environment.setQuality({});environment.setCycle(210000);assert.equal(renderer.shadowMap.enabled,true);
  assert.equal(scene.children.length,originalChildren);assert.equal(environment.sky.uniforms.uOrbit.value,1);
  environment.dispose();seaMesh.geometry.dispose();seaMesh.material.dispose();
});

test('real manual-input handler only yields the camera and preserves scene/demo scheduling',async()=>{
  const {Board}=await import('../src/board3d.js');let follows=0;
  const board={sceneTimer:41,ambientTimer:42,homeTime:12,homeSceneElapsed:44000,sceneClock:new SceneClock(),renderer:{domElement:{dataset:{}}},controls:{},reducedMotion:false,cancelFocus(){follows++;},onManual(){follows++;}};
  board.sceneClock.receive({elapsedMs:123000,sampledAt:at,running:true},100);
  Board.prototype.manualInput.call(board);
  assert.equal(board.sceneTimer,41);assert.equal(board.ambientTimer,42);assert.equal(board.homeTime,12);assert.equal(board.homeSceneElapsed,44000);assert.equal(board.sceneClock.elapsed(200),123100);assert.equal(board.ambientInterrupted,true);assert.equal(board.viewMode,'manual');assert.equal(follows,2);
});


test('stationary daylight renders with zero projection notifications, hint refreshes or diagnostic DOM writes',async t=>{
  const {Board,resolveDiagnosticsEnabled}=await import('../src/board3d.js');
  let frame,projections=0,hints=0,writes=0;
  const dataset=new Proxy({modelLoad:'ready'},{set(target,key,value){writes++;target[key]=value;return true;}});
  const globals={document:{hidden:false,hasFocus:()=>true,querySelector:()=>null},requestAnimationFrame:cb=>{frame=cb;return 1;}};
  for(const [key,value] of Object.entries(globals)){
    const original=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(original)Object.defineProperty(globalThis,key,original);else delete globalThis[key];});
  }
  const renderer={shadowMap:{},info:{render:{},memory:{}},domElement:{dataset},getPixelRatio:()=>1,
    render(){renderer.shadowMap.needsUpdate=false;}};
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),sea=new THREE.Mesh();
  const env=createBoardEnvironment({scene,camera,renderer,seaMesh:sea});
  camera.position.set(9.029653211628796,7.056357791008647,.1934925688206171);
  const controls=new OrbitControls(camera);controls.enableDamping=true;
  const b=Object.assign(Object.create(Board.prototype),{visible:true,scene,camera,renderer,environment:env,
    controls,pointers:new Set(),metrics:{landBuilds:1,shadowUpdates:0,renders:0},
    terrainPresentation:{fades:[],tick(){}},roadLights:{setNight(){},getState(){return {};}},
    stutter:{sample(){}},width:1366,height:768,diagnosticsEnabled:resolveDiagnosticsEnabled(),
    onProjectionChange(){projections++;},refreshSiteHints(){hints++;}});
  const draw=t=>{b.invalidate();frame(t);};
  try{
    assert.equal(b.diagnosticsEnabled,false);
    env.setCycle(0);draw(0);assert.equal(projections,1);assert.equal(hints,1);
    for(let t=33;t<=3300;t+=33){env.setCycle(t);draw(t);}
    assert.equal(projections,1);assert.equal(hints,1);assert.equal(writes,0);
    assert.ok(b.metrics.shadowUpdates>1&&b.metrics.shadowUpdates<10);
    assert.equal(b.getDiagnostics().stats.renders,101);assert.equal(writes,0);
    b.setDiagnostics(true);assert.equal(writes,7);assert.deepEqual(JSON.parse(dataset.camera),camera.position.toArray());
    b.setDiagnostics(false);camera.position.x++;draw(4000);b.controls.target.y++;draw(4033);
    camera.setViewOffset(1366,768,0,0,1366,768);draw(4066);camera.view.offsetY++;draw(4099);
    b.width++;draw(4132);b.metrics.landBuilds++;draw(4165);draw(4198);
    assert.equal(projections,7);assert.equal(writes,7);
  }finally{env.dispose();sea.geometry.dispose();sea.material.dispose();}
});

test('explicit diagnostic switch takes precedence over the automation default',async t=>{
  const {resolveDiagnosticsEnabled}=await import('../src/board3d.js');
  const keys=['location','navigator','__CATAN_BOARD_DEBUG__'];
  for(const key of keys){
    const original=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{writable:true,configurable:true,value:undefined});
    t.after(()=>{if(original)Object.defineProperty(globalThis,key,original);else delete globalThis[key];});
  }
  globalThis.navigator={webdriver:true};assert.equal(resolveDiagnosticsEnabled(),true);
  globalThis.__CATAN_BOARD_DEBUG__=false;assert.equal(resolveDiagnosticsEnabled(),false);
  for(const search of ['?boardDebug=1','?debug=1']){globalThis.location={search};assert.equal(resolveDiagnosticsEnabled(),true);}
  globalThis.__CATAN_BOARD_DEBUG__=true;globalThis.location={search:'?debug=1&boardDebug=0'};assert.equal(resolveDiagnosticsEnabled(),false);
});

test('explicit dirty, quality and radius changes reset the directional shadow snapshot',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),renderer={shadowMap:{}},sea=new THREE.Mesh();
  let invalidations=0;
  const env=createBoardEnvironment({scene,camera,renderer,seaMesh:sea,invalidate:()=>invalidations++});
  const light=env.lighting,threshold=2*6.6/light.sun.shadow.mapSize.x/1.5;
  const move=texels=>{
    const angle=texels*threshold;renderer.shadowMap.needsUpdate=false;
    light.setState({phase:'day',direction:new THREE.Vector3(Math.sin(angle),Math.cos(angle),0)});
    return renderer.shadowMap.needsUpdate;
  };
  try{
    assert.equal(move(0),true);assert.equal(move(.8),false);
    const before=invalidations;light.markDirty();assert.equal(renderer.shadowMap.needsUpdate,true);assert.equal(invalidations,before+1);
    assert.equal(move(1.4),false);assert.equal(move(2),true);
    light.setBoardRadius(13.2);assert.equal(move(3.1),false);assert.equal(move(4.1),true);
    light.setQuality({lowPower:true});assert.equal(move(20),false);
    light.setQuality({lowPower:false});assert.equal(renderer.shadowMap.needsUpdate,true);
    assert.equal(move(20),false);
  }finally{env.dispose();sea.geometry.dispose();sea.material.dispose();}
});

test('AgX, shadowless rim and actual shadow allocations track the requested tier',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),renderer={shadowMap:{}},seaMesh=new THREE.Mesh();
  const env=createBoardEnvironment({scene,camera,renderer,seaMesh});
  const {sun,rim,sky}=env.lighting;
  try{
    assert.equal(renderer.toneMapping,THREE.AgXToneMapping);
    assert.equal(renderer.toneMappingExposure,1.04);
    assert.equal(sun.color.getHex(),0xffe2b6);
    assert.equal(sun.intensity,4.05);
    assert.equal(rim.name,'CatanRim');assert.equal(rim.castShadow,false);
    for(const [phase,fill] of [['day',.68],['dusk',.52],['night',.46]]){
      env.setEnvironment({phase});assert.equal(sky.intensity,fill);
      assert.ok(rim.position.x*sun.position.x+rim.position.z*sun.position.z<0);
    }
    let released=0;
    for(const [quality,size] of [['standard',1024],['smooth',0],['cinematic',2048]]){
      if(sun.castShadow){
        sun.shadow.map=new THREE.WebGLRenderTarget(16,16);
        sun.shadow.map.addEventListener('dispose',()=>released++);
      }
      env.setQuality({quality});
      assert.equal(sun.shadow.map,null);
      assert.equal(sun.castShadow,Boolean(size));
      assert.equal(renderer.shadowMap.enabled,Boolean(size));
      if(size)assert.deepEqual(sun.shadow.mapSize.toArray(),[size,size]);
    }
    assert.equal(released,2);
  }finally{env.dispose();seaMesh.geometry.dispose();seaMesh.material.dispose();}
});
