import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {BoardModels,TERRAIN_URL,TERRAIN_LOD_URL,ARCHITECTURE_URL,PIER_URL,buildingAsset} from '../src/visuals/board-models.js';
import {createModelByteCache} from '../src/visuals/model-byte-cache.js';
import {ProgressiveTerrain} from '../src/visuals/progressive-terrain.js';
import {BoardAssets,clearLayer} from '../src/terrain.js';
import {createBoard} from '../shared/board.js';
import {ROBBER_URL} from '../src/visuals/robber.js';
import {boardScene} from './fixtures/board-scene.js';
const board=()=>{let seed=17;return createBoard(()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;});};
const scene=()=>{const group=new THREE.Group();group.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial()));return {scene:group};};
const turn=()=>new Promise(resolve=>setImmediate(resolve));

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
    await requests[1].promise;b.flushModels();
    assert.ok(previousLand.every(mesh=>!mesh.parent));
    assert.equal(terrain.stats().tiles,state.board.tiles.length);
    assert.equal(terrain.fades.length,0,'a tier swap has no cold reveal or placeholder');
    assert.equal(b.robberPieces.children[0],robber);
    assert.equal(b.robberPose,b.models.robberPose(state.board,state.board.tiles[state.robber]));
    assert.equal(b.portTargets[0],port);assert.equal(pier.parent,b.land);

    ratio(.79);await requests[2].promise;b.flushModels();assert.equal(terrain.stats().tier,'lod');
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
