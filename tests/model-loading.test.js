import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {BoardModels,TERRAIN_URL,TERRAIN_LOD_URL,ARCHITECTURE_URL,PIER_URL,PORT_LANDMARK_URL,
  MERCHANT_SHIP_URL,WINDMILL_BLADES_URL,buildingAsset} from '../src/visuals/board-models.js';
import {createModelByteCache} from '../src/visuals/model-byte-cache.js';
import {createAssetLibrary} from '../src/visuals/vendor/asset-library.mjs';
import {ProgressiveTerrain} from '../src/visuals/progressive-terrain.js';
import {BoardAssets,clearLayer} from '../src/terrain.js';
import {createBoard} from '../shared/board.js';
import {ROBBER_URL} from '../src/visuals/robber.js';
import {boardScene} from './fixtures/board-scene.js';
const board=()=>{let seed=17;return createBoard(()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;});};
const scene=()=>{const group=new THREE.Group();group.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial()));return {scene:group};};
const turn=()=>new Promise(resolve=>setImmediate(resolve));

function countDisposals(...resources){
  const counts=new Map(resources.map(resource=>[resource,0]));
  for(const resource of counts.keys())resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));
  return expected=>{
    for(const [resource,count] of counts)assert.equal(count,expected,resource.type??resource.constructor.name);
  };
}

function texturedTerrain({nodeStub=false}={}){
  const gltf=scene(),[mesh]=gltf.scene.children;
  const texture=()=>nodeStub
    ? Object.assign(new THREE.DataTexture(new Uint8Array(4),1,1),{userData:{nodeStub:true,byteLength:128}})
    : new THREE.Texture({width:8,height:4});
  const textures=[texture(),texture(),texture()];
  mesh.name='test_ground';
  [mesh.material.map,mesh.material.normalMap,mesh.material.aoMap]=textures;
  mesh.material.roughnessMap=mesh.material.aoMap;
  const resources=[mesh.geometry,mesh.material,...textures];
  return {gltf,mesh,textures,resources,assertDisposals:countDisposals(...resources)};
}

test('asset eviction releases exclusive resources and keeps resources shared with another URL',async()=>{
  const first=texturedTerrain(),other=texturedTerrain(),replacement=texturedTerrain();
  const shared=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({map:first.textures[0]}));
  const assertShared=countDisposals(shared.geometry,shared.material,first.textures[0]);
  const assertExclusive=countDisposals(first.mesh.geometry,first.mesh.material,...first.textures.slice(1));
  first.gltf.scene.add(shared);
  other.gltf.scene.add(shared.clone());
  const calls=[];
  const library=createAssetLibrary({baseURL:'/assets',GLTFLoader:class{
    async loadAsync(url){
      calls.push(url);
      if(url==='/assets/other.glb')return other.gltf;
      return calls.length===1?first.gltf:replacement.gltf;
    }
  }});
  try{
    await Promise.all([library.load('first.glb'),library.load('other.glb')]);
    assert.equal(library.evict('missing.glb'),false);
    assert.equal(library.evict('first.glb'),true);
    assert.equal(library.evict('/assets/first.glb'),false);
    assertExclusive(1);assertShared(0);other.assertDisposals(0);
    assert.equal(await library.load('/assets/other.glb'),other.gltf);
    assert.equal(await library.load('first.glb'),replacement.gltf);
    assert.deepEqual(calls,['/assets/first.glb','/assets/other.glb','/assets/first.glb']);
  }finally{await library.dispose();}
  await library.dispose();
  first.assertDisposals(1);assertShared(1);other.assertDisposals(1);replacement.assertDisposals(1);
});

test('asset eviction cleans up late loads and a stale rejection preserves a newer request',async()=>{
  const pending=[];
  const library=createAssetLibrary({GLTFLoader:class{
    loadAsync(){return new Promise((resolve,reject)=>pending.push({resolve,reject}));}
  }});
  const old=texturedTerrain(),current=texturedTerrain(),late=texturedTerrain();
  const first=library.load('/terrain.glb');
  const instance=library.instantiate('/terrain.glb');
  assert.equal(library.evict('/terrain.glb'),true);
  const second=library.load('/terrain.glb');
  assert.notEqual(second,first);
  pending[1].resolve(current.gltf);
  await second;
  pending[0].resolve(old.gltf);
  await first;
  await assert.rejects(instance,/evicted during load/);
  old.assertDisposals(1);current.assertDisposals(0);
  assert.equal(library.load('/terrain.glb'),second);

  const failed=library.load('/late.glb');
  assert.equal(library.evict('/late.glb'),true);
  const last=library.load('/late.glb');
  pending[2].reject(new Error('stale parse error'));
  await assert.rejects(failed,/stale parse error/);
  assert.equal(library.load('/late.glb'),last);
  assert.equal(library.evict('/late.glb'),true);
  let disposed=false;
  const disposal=library.dispose().then(()=>{disposed=true;});
  await turn();assert.equal(disposed,false);
  pending[3].resolve(late.gltf);
  await last;await disposal;
  old.assertDisposals(1);current.assertDisposals(1);late.assertDisposals(1);
});

test('only board terrain, actual buildings, ports and a present robber are required',()=>{
  const models=new BoardModels(),b=board(),empty=models.required(b);
  assert.ok(empty.some(u=>u.startsWith(TERRAIN_URL)));assert.equal(empty.filter(u=>u.startsWith(ARCHITECTURE_URL)).length,1);assert.ok(!empty.includes(ROBBER_URL));
  b.vertices[0].owner='a';b.vertices[0].level=1;
  const occupied=models.required(b,{robber:true});assert.ok(occupied.includes(ARCHITECTURE_URL+buildingAsset(b.vertices[0])+'.glb'));assert.ok(occupied.includes(ROBBER_URL));
  assert.equal(occupied.length,empty.length+2);
  const home=models.required(b,{homeDemo:{buildings:[{vertex:0,buildAt:1,upgradeAt:10}]}});assert.equal(home.filter(u=>u.startsWith(ARCHITECTURE_URL)).length,3);assert.ok(!home.includes(ROBBER_URL));
});
test('four load slots, early progress, request deduplication and explicit retry',async()=>{
  const pending=[],calls=[];class Loader{loadAsync(url){calls.push(url);return new Promise((resolve,reject)=>pending.push({url,resolve,reject}));}}
  const models=new BoardModels({Loader}),b=board(),updates=[],promise=models.prepare(b,{onAsset:(url,ok)=>updates.push({url,ok})});
  assert.equal(calls.length,4);assert.ok(calls.every(u=>u.startsWith(TERRAIN_URL)));
  pending.shift().resolve(scene());await turn();assert.equal(updates.length,1);assert.equal(calls.length,5);
  let failed;while(pending.length){const item=pending.shift();if(!failed){failed=item.url;item.reject(new Error('fixture'));}else item.resolve(scene());await turn();}
  const result=await promise;assert.deepEqual(result.failed,[failed]);const total=calls.length;
  await models.prepare(b);assert.equal(calls.length,total);
  models.retryFailed();const retry=models.prepare(b);assert.equal(calls.length,total+1);pending.shift().resolve(scene());await retry;assert.equal(models.failed.size,0);await models.dispose();
});
test('byte cache coalesces requests, bounds memory, expires and does not cache failures',async()=>{
  let count=0,time=0;const cache=createModelByteCache({maxBytes:12,ttlMs:10,now:()=>time,fetcher:async()=>{count++;return {ok:true,arrayBuffer:async()=>new ArrayBuffer(8)};}});
  const [a,b]=await Promise.all([cache.load('/a'),cache.load('/a')]);assert.equal(a,b);assert.equal(count,1);
  await cache.load('/b');assert.equal(cache.stats().bytes,8);await cache.load('/a');assert.equal(count,3);
  time=20;await cache.load('/a');assert.equal(count,4);
  let failure=0;const bad=createModelByteCache({fetcher:async()=>{failure++;throw new Error('offline');}});
  await assert.rejects(bad.load('/bad'));await assert.rejects(bad.load('/bad'));assert.equal(failure,2);assert.equal(bad.stats().bytes,0);
});
test('timed-out downloads abort and can be retried',async()=>{
  let aborts=0;const cache=createModelByteCache({timeoutMs:5,fetcher:(_,options)=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{aborts++;reject(new Error('timeout'));}))});
  await assert.rejects(cache.load('/stuck'));await assert.rejects(cache.load('/stuck'));assert.equal(aborts,2);assert.equal(cache.stats().entries,0);
});

test('high terrain budget counts unique texture and geometry bytes and evicts the oldest unused URL',async()=>{
  const high=['forest_01','forest_02','forest_03','clay_01'].map(asset=>TERRAIN_URL+'catan_terrain_'+asset+'.glb');
  const permanent=[TERRAIN_LOD_URL+'catan_terrain_clay_01.glb',ARCHITECTURE_URL+'village_timber.glb',
    PIER_URL,PORT_LANDMARK_URL('any'),MERCHANT_SHIP_URL,WINDMILL_BLADES_URL,ROBBER_URL];
  const assets=new Map([...high,...permanent].map(url=>[url,texturedTerrain({nodeStub:high.includes(url)})]));
  const [a,b,c,d]=high;
  const {geometry}=assets.get(a).mesh;
  const geometryBytes=geometry.index.array.byteLength+
    Object.values(geometry.attributes).reduce((bytes,attribute)=>bytes+attribute.array.byteLength,0);
  const bytesPerModel=geometryBytes+3*Math.ceil(2_500_000/3);
  let time=0;
  const models=new BoardModels({Loader:class{async loadAsync(url){return assets.get(url).gltf;}},
    highTerrainMaxBytes:3*bytesPerModel,highTerrainIdleMs:100,now:()=>time});
  const firstLayer=new THREE.Group(),secondLayer=new THREE.Group();
  try{
    await Promise.all(permanent.map(url=>models.load(url)));
    await models.load(a);
    assert.deepEqual(models.highTerrainStats(),{
      urls:[a],count:1,bytes:bytesPerModel,maxBytes:3*bytesPerModel,idleMs:100,
    });
    // Another mesh referencing the same attributes and textures adds no bytes.
    assets.get(b).gltf.scene.add(assets.get(b).mesh.clone());
    assert.equal(models.add(firstLayer,a,[{}]),true);
    assert.equal(models.add(secondLayer,a,[{}]),true);
    time=1;await models.load(b);
    time=2;await models.load(c);
    time=3;models.required=()=>[b];
    await models.prepare({});
    assert.deepEqual(models.highTerrainStats().urls,[a,c,b]);
    time=4;await models.load(d);
    assert.deepEqual(models.highTerrainStats().urls,[a,b,d]);
    assert.equal(models.highTerrainStats().bytes,3*bytesPerModel);
    assets.get(c).assertDisposals(1);
    assert.equal(models.requests.has(c),false);
    assert.equal(models.ready.has(c),false);
    for(const url of [a,b,d,...permanent])assets.get(url).assertDisposals(0);

    models.releaseLayer(firstLayer);
    time=150;
    models.highTerrainMaxBytes=0;
    models.evictHighTerrain();
    assert.deepEqual(models.highTerrainStats().urls,[a]);
    assert.equal(models.isUrlInUse(a),true);
    assert.equal(models.highTerrainEvictionTimer,null);
    assets.get(a).assertDisposals(0);assets.get(b).assertDisposals(1);assets.get(d).assertDisposals(1);
    models.evictHighTerrain({force:true});
    for(const url of permanent){
      assets.get(url).assertDisposals(0);
      assert.equal(models.ready.get(url),assets.get(url).gltf.scene);
    }
    models.releaseLayer(secondLayer);
    assert.deepEqual(models.highTerrainStats().urls,[]);
  }finally{await models.dispose();}
  for(const asset of assets.values())asset.assertDisposals(1);
});

test('LOD swap starts the high terrain idle timer and eviction lets the same URL reload',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:0});
  const loaded=new Map();
  const models=new BoardModels({highTerrainIdleMs:45,now:()=>Date.now(),Loader:class{
    async loadAsync(url){
      const asset=texturedTerrain();
      loaded.set(url,asset);
      return asset.gltf;
    }
  }});
  const b=board(),assets=new BoardAssets(),land=new THREE.Group(),terrain=new ProgressiveTerrain(models,assets,land);
  try{
    terrain.reset(b);
    const high=terrain.groups[0],lod=models.choices(b,'lod').find(group=>group.asset===high.asset);
    const [firstTile]=high.instances,tile=b.tiles.find(item=>item.id===firstTile.tileId);
    const firstRequest=models.load(high.url);
    await firstRequest;
    const original=loaded.get(high.url),clone=original.mesh.material,cloneDisposals=countDisposals(clone);
    const {geometry}=original.mesh,geometryBytes=geometry.index.array.byteLength+
      Object.values(geometry.attributes).reduce((bytes,attribute)=>bytes+attribute.array.byteLength,0);
    assert.equal(models.highTerrainStats().bytes,geometryBytes+3*Math.ceil(8*4*4*4/3));
    assert.ok(models.terrainMaterials.has(clone));
    assert.ok(models.terrainMaterialsByUrl.get(high.url).has(clone));
    terrain.update({now:0});
    assert.equal(terrain.fades.length,1);
    assert.equal(models.highTerrainEvictionTimer,null);
    t.mock.timers.tick(100);
    models.evictHighTerrain({force:true});
    assert.equal(models.isUrlInUse(high.url),true);
    original.assertDisposals(0);cloneDisposals(0);
    models.robberPose(b,tile,[high]);
    models.robberPose(b,tile,[lod]);
    models.failed.add(high.url);

    models.setTerrainTier('lod');
    terrain.retarget();
    await models.load(lod.url);
    terrain.update({immediate:true});
    assert.equal(models.isUrlInUse(high.url),false);
    assert.equal(models.isUrlInUse(lod.url),true);
    assert.equal(terrain.fades.length,0);
    assert.ok(models.highTerrainEvictionTimer);
    t.mock.timers.tick(44);
    original.assertDisposals(0);cloneDisposals(0);
    t.mock.timers.tick(1);
    original.assertDisposals(1);cloneDisposals(1);
    assert.equal(models.highTerrainEvictionTimer,null);
    assert.equal(models.terrainMaterials.has(clone),false);
    assert.equal(models.terrainMaterialsByUrl.has(high.url),false);
    for(const map of [models.ready,models.requests,models.failed,models.highTerrainCache])assert.equal(map.has(high.url),false);
    assert.deepEqual([...models.robberPlacements.keys()].map(key=>JSON.parse(key)[0]),[lod.url]);
    loaded.get(lod.url).assertDisposals(0);

    models.setTerrainTier('high');terrain.retarget();
    const secondRequest=models.load(high.url);
    assert.notEqual(secondRequest,firstRequest);
    await secondRequest;
    assert.notEqual(loaded.get(high.url),original);
    terrain.update({immediate:true});
    assert.equal(models.isUrlInUse(high.url),true);
    assert.equal(terrain.parts.get(high.url).displayUrl,high.url);
    terrain.dispose();
    assert.ok(models.highTerrainEvictionTimer,'releasing the final layer arms the timer');
    const newCloneDisposals=countDisposals(loaded.get(high.url).mesh.material,loaded.get(lod.url).mesh.material);
    await models.dispose();await models.dispose();
    assert.equal(models.highTerrainEvictionTimer,null);
    t.mock.timers.tick(100);
    original.assertDisposals(1);cloneDisposals(1);newCloneDisposals(1);
    for(const asset of loaded.values())asset.assertDisposals(1);
  }finally{terrain.dispose();assets.dispose();await models.dispose();}
});

test('one eviction timer follows the earliest unused high terrain expiration',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:0});
  const models=new BoardModels({highTerrainIdleMs:50,now:()=>Date.now(),Loader:class{
    async loadAsync(){return texturedTerrain().gltf;}
  }});
  const a=TERRAIN_URL+'first.glb',b=TERRAIN_URL+'second.glb';
  try{
    await models.load(a);
    t.mock.timers.tick(20);await models.load(b);
    t.mock.timers.tick(10);await models.load(a);
    t.mock.timers.tick(39);
    assert.deepEqual(models.highTerrainStats().urls,[b,a]);
    t.mock.timers.tick(1);
    assert.deepEqual(models.highTerrainStats().urls,[a]);
    assert.ok(models.highTerrainEvictionTimer);
    t.mock.timers.tick(10);
    assert.deepEqual(models.highTerrainStats().urls,[]);
    assert.equal(models.highTerrainEvictionTimer,null);
  }finally{await models.dispose();}
});

test('progressive terrain preserves other mesh identities and releases transition resources',async()=>{
  const models=new BoardModels({Loader:class{async loadAsync(){return scene();}}}),assets=new BoardAssets(),land=new THREE.Group(),p=new ProgressiveTerrain(models,assets,land),b=board();
  p.reset(b);assert.equal(p.stats().tiles,0);const entries=[...p.parts],url=entries[0][0],untouched=entries[1][1].placeholder.nodes[0];
  // Placeholder is only three base hexes per tile, never procedural trees/rocks.
  assert.ok([...p.parts.values()].filter(x=>x.tiles).every(x=>x.placeholder.nodes.length===1));
  await models.load(url);p.update({now:10});assert.ok(p.stats().tiles>0);assert.equal(untouched.parent,land);assert.equal(p.fades.length,1);
  const fading=p.fades[0].materials[0];let released=0;fading.fade.addEventListener('dispose',()=>released++);
  assert.equal(p.tick(130),true);assert.ok(fading.fade.opacity>0&&fading.fade.opacity<1);assert.equal(p.tick(250),false);assert.equal(released,1);assert.equal(fading.mesh.material,fading.original);
  const stable=[...land.children];assert.equal(p.update(),false);assert.deepEqual(land.children,stable);
  p.dispose();assert.equal(land.children.length,0);assert.equal(models.layers.size,0);clearLayer(land);assets.dispose();await models.dispose();
});
test('failed terrain uses functional fallback once; retry upgrades only that family',async()=>{
  const models=new BoardModels(),assets=new BoardAssets(),land=new THREE.Group(),p=new ProgressiveTerrain(models,assets,land);p.reset(board());
  const url=[...p.parts.keys()][0];models.failed.add(url);p.update({reducedMotion:true});assert.equal(p.parts.get(url).status,'failed');const fallback=p.parts.get(url).display.nodes;
  assert.ok(fallback.length>1);assert.equal(p.fades.length,0);assert.equal(p.update(),false);
  models.failed.clear();models.ready.set(url,scene().scene);p.update({reducedMotion:true});assert.equal(p.parts.get(url).status,'ready');assert.ok(fallback.every(mesh=>!mesh.parent));
  p.dispose();assets.dispose();await models.dispose();
});
test('desktop near and far tiers use hysteresis, preserve displayed terrain and load only required GLBs',async()=>{
  const {b,state,dispose}=boardScene(3),terrain=b.terrainPresentation;
  const original=b.models.prepare.bind(b.models),requests=[];
  b.models.prepare=(...args)=>{
    const job={urls:b.models.required(...args),promise:original(...args)};
    requests.push(job);return job.promise;
  };
  delete b.requestModels;
  try{
    state.robber=1;
    b.set(state,'');await requests.at(-1).promise;b.flushModels();terrain.tick(Infinity);
    const initial=requests[0].urls;
    assert.ok(initial.includes(PIER_URL)&&initial.includes(ROBBER_URL));
    assert.ok(initial.filter(url=>url.includes('/variants/')).every(url=>url.startsWith(TERRAIN_LOD_URL)));
    assert.equal(b.models.terrainBaseURL(),TERRAIN_LOD_URL);
    assert.equal(terrain.stats().tier,'lod');assert.equal(terrain.stats().tiles,state.board.tiles.length);
    const lod=terrain.groups;
    assert.deepEqual(lod.map(({instances})=>instances),b.models.choices(state.board,'high').map(({instances})=>instances));
    const port=b.portTargets[0],pier=terrain.parts.get(PIER_URL).display.nodes[0],robber=b.robberPieces.children[0];
    const previousPose=b.robberPose,previousLand=terrain.parts.get(lod[0].url).display.nodes;
    b.viewMode='manual';b.fitDistance=100;
    b.controls.target.set(3,0,-2);
    b.models.highTerrainMaxBytes=1;
    const ratio=value=>{b.camera.position.copy(b.controls.target).add(new THREE.Vector3(value*100,0,0));b.syncTerrainTier();};
    ratio(.65);assert.equal(requests.length,1);
    ratio(.64);assert.equal(terrain.stats().tier,'high');assert.equal(requests.length,2);
    const high=terrain.groups;
    assert.ok(requests[1].urls.filter(url=>url.includes('/variants/')).every(url=>url.startsWith(TERRAIN_URL)));
    b.flushModels();assert.ok(previousLand.every(mesh=>mesh.parent===b.land));
    assert.deepEqual(terrain.parts.get(high[0].url).display.nodes,previousLand);
    assert.equal(terrain.parts.get(high[0].url).placeholder,null);
    assert.equal(b.robberPose,previousPose);
    ratio(.78);assert.equal(requests.length,2);
    await requests[1].promise;b.flushModels({immediate:false});
    assert.ok(terrain.hasPendingSwaps(),'a frame still swaps only two groups');
    assert.equal(b.models.highTerrainStats().count,high.length,'ready groups survive until they can attach');
    while(terrain.hasPendingSwaps())b.flushModels({immediate:false});
    assert.ok(b.models.highTerrainStats().bytes>b.models.highTerrainMaxBytes);
    for(const {url} of high)assert.equal(b.models.isUrlInUse(url),true);
    assert.ok(previousLand.every(mesh=>!mesh.parent));
    assert.equal(terrain.stats().tiles,state.board.tiles.length);
    assert.equal(terrain.fades.length,0,'a tier swap has no cold reveal or placeholder');
    assert.equal(b.robberPieces.children[0],robber);
    assert.equal(b.robberPose,b.models.robberPose(state.board,state.board.tiles[state.robber]));
    assert.equal(b.portTargets[0],port);assert.equal(pier.parent,b.land);

    ratio(.79);await requests[2].promise;b.flushModels();assert.equal(terrain.stats().tier,'lod');
    assert.equal(b.models.highTerrainStats().count,0);
    ratio(.70);assert.equal(requests.length,3);
    b.viewMode='focused';ratio(.50);assert.equal(terrain.stats().tier,'high');
    b.resize=()=>b.syncTerrainTier();
    b.stutter={suspend(){}};
    b.setQuality({quality:'low'});assert.equal(terrain.stats().tier,'lod');
    b.mobile=true;b.setQuality({quality:'high'});assert.equal(b.desiredTerrainTier(),'lod');
    b.mobile=false;b.homeShowcase=true;assert.equal(b.desiredTerrainTier(),'lod');
    b.homeShowcase=false;b.viewMode='overview';assert.equal(b.desiredTerrainTier(),'lod');
    b.viewMode='manual';b.fitDistance=0;assert.equal(b.desiredTerrainTier(),'lod');
    await Promise.all(requests.map(job=>job.promise));
  }finally{await dispose();}
});

test('failed replacement and rapid reversal keep the previously displayed terrain meshes',async()=>{
  const models=new BoardModels({terrainTier:'lod',Loader:class{async loadAsync(){return scene();}}});
  const b=board(),assets=new BoardAssets(),land=new THREE.Group(),p=new ProgressiveTerrain(models,assets,land);
  try{
    p.reset(b);
    const lod=p.groups[0];await models.load(lod.url);p.update({immediate:true});
    const display=p.parts.get(lod.url).display;
    models.setTerrainTier('high');p.retarget();
    const high=p.groups[0];models.failed.add(high.url);p.update();
    assert.equal(p.parts.get(high.url).status,'failed');assert.equal(p.parts.get(high.url).display,display);
    assert.deepEqual(p.displayedGroups(),[lod]);assert.ok(display.nodes.every(node=>node.parent===land));
    models.setTerrainTier('lod');p.retarget();assert.equal(p.update(),false);
    assert.equal(p.parts.get(lod.url).display,display);assert.equal(p.parts.get(lod.url).status,'ready');
    models.retryFailed();models.setTerrainTier('high');p.retarget();await models.load(high.url);p.update();
    assert.ok(display.nodes.every(node=>!node.parent));assert.equal(p.displayedGroups()[0].url,high.url);
    assert.equal(p.fades.length,0);
  }finally{p.dispose();assets.dispose();await models.dispose();}
});

test('resuming the board reloads high terrain evicted before its first render',async()=>{
  const {b,state,dispose}=boardScene(3),models=b.models;
  const prepare=models.prepare.bind(models),jobs=[];
  models.prepare=(...args)=>{
    const job=prepare(...args);
    jobs.push(job);
    return job;
  };
  try{
    b.set(state,'');
    models.setTerrainTier('high');b.terrainPresentation.retarget();
    delete b.requestModels;
    b.requestModels(state,b.landKey);
    await jobs[0];
    const highUrl=b.terrainPresentation.groups[0].url,oldScene=models.ready.get(highUrl);
    assert.ok(oldScene);
    models.evictHighTerrain({force:true});
    assert.equal(models.ready.has(highUrl),false);
    b.flushModels();
    assert.equal(jobs.length,2);
    await jobs[1];b.flushModels();
    assert.notEqual(models.ready.get(highUrl),oldScene);
    assert.equal(b.terrainPresentation.stats().tiles,state.board.tiles.length);
    assert.equal(models.isUrlInUse(highUrl),true);
    assert.equal(jobs.length,2);
  }finally{await dispose();}
});

test('disposing a board rejects queued loads and late results never notify it',async()=>{
  const pending=[];class Loader{loadAsync(){return new Promise(resolve=>pending.push(resolve));}}
  const models=new BoardModels({Loader});let updates=0;const request=models.prepare(board(),{onAsset:()=>updates++}),disposal=models.dispose();
  for(const finish of pending)finish(scene());await request;await disposal;assert.equal(updates,0);assert.equal(models.ready.size,0);assert.equal(models.pending.length,0);
});

test('a new map drops obsolete queued models and prioritizes its current assets',async()=>{
  const pending=[],calls=[];class Loader{loadAsync(url){calls.push(url);return new Promise(resolve=>pending.push(resolve));}}
  const models=new BoardModels({Loader});models.choices=b=>b.urls.map(url=>({url,instances:[{}]}));
  const old=models.prepare({urls:['/a','/b','/c','/d','/obsolete'],vertices:[],ports:[]});
  const current=models.prepare({urls:['/current'],vertices:[],ports:[]});
  for(const resolve of pending.splice(0))resolve(scene());await turn();assert.ok(calls.includes('/current'));assert.ok(!calls.includes('/obsolete'));
  for(const resolve of pending.splice(0))resolve(scene());await current;await old;assert.equal(models.failed.has('/obsolete'),false);await models.dispose();
});

test('Board ignores old-map and disposed completions without resetting the current scene',async()=>{
  const {Board}=await import('../src/board3d.js');const jobs=[],canvas={dataset:{}};
  const fake={models:{required:b=>b.urls,prepare:(b,options)=>new Promise(resolve=>jobs.push({options,resolve})),choices:()=>[]},renderer:{domElement:canvas},invalidate(){this.invalidations=(this.invalidations||0)+1;},disposed:false};
  const a={board:{urls:['a']},robber:null},b={board:{urls:['b']},robber:null};
  Board.prototype.requestModels.call(fake,a,'a');Board.prototype.requestModels.call(fake,b,'b');
  fake.modelsDirty=false;const prior=fake.invalidations;
  jobs[0].options.onAsset('a',true);jobs[0].resolve({requested:1,loaded:1,failed:[]});await turn();assert.equal(fake.modelsDirty,false);assert.equal(fake.invalidations,prior);assert.equal(canvas.dataset.modelLoad,undefined);
  jobs[1].options.onAsset('b',true);jobs[1].resolve({requested:1,loaded:1,failed:[]});await turn();assert.equal(fake.modelsDirty,true);assert.equal(JSON.parse(canvas.dataset.modelLoad).loaded,1);
  Board.prototype.requestModels.call(fake,a,'a');fake.disposed=true;fake.modelsDirty=false;jobs[2].options.onAsset('a',true);jobs[2].resolve({requested:1,loaded:1,failed:[]});await turn();assert.equal(fake.modelsDirty,false);
});
