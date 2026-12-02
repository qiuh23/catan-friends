import test from 'node:test';
import {installDOM} from './fixtures/dom.js';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {CachedModelLoader,configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {BoardModels,instanceMatrix,TERRAIN_URL,TERRAIN_LOD_URL,ARCHITECTURE_URL,PIER_URL,buildingAsset} from '../src/visuals/board-models.js';
import {FlatBoard} from '../src/board.js';
import {portGeometry} from '../src/ports.js';
import {createBoardEnvironment} from '../src/visuals/board-environment.js';
import {chooseTerrainVariant,deriveTerrainAppearanceSeed,groupTerrainVariants} from '../src/visuals/vendor/terrain-variants.mjs';
import {BoardAssets,buildTerrain,clearLayer} from '../src/terrain.js';
import {createBoard} from '../shared/board.js';

const manifest=JSON.parse(await readFile(new URL('../public/assets/v9/catan/variants/manifest.json',import.meta.url),'utf8'));
const architecture=JSON.parse(await readFile(new URL('../docs/visuals/architecture-source-manifest.json',import.meta.url),'utf8'));
async function parse(url){const bytes=await readFile(new URL(`../public${url}`,import.meta.url));return configureGLTFLoader(new GLTFLoader()).parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');}
class LocalLoader{loadAsync(url){return parse(url);}}
const randomFor=initial=>{let seed=initial;return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};};

// Parse the actual production GLBs, not a fixture that merely resembles them.
test('all 34 Meshopt terrain assets match their manifests and retain vertex colors and PBR',async()=>{
  assert.equal(manifest.assets.length,17);
  const loader=new CachedModelLoader();
  let lodBytes=0;
  for(const base of [TERRAIN_URL,TERRAIN_LOD_URL]){
    const lod=base===TERRAIN_LOD_URL;
    assert.deepEqual(await readdir(new URL(`../public${base}`,import.meta.url)),manifest.assets.map(a=>a.id+'.glb').sort());
    for(const asset of manifest.assets){
      const record=lod?asset.lod:asset,url=base+asset.id+'.glb';
      const bytes=await readFile(new URL(`../public${url}`,import.meta.url));
      assert.equal(createHash('sha256').update(bytes).digest('hex'),record.sha256,url);
      assert.equal(bytes.length,record.bytes,url);
      if(lod)lodBytes+=bytes.length;
      const {scene,parser}=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
      let meshes=0,triangles=0;
      assert.ok(parser.json.extensionsRequired.includes('EXT_meshopt_compression'),url);
      scene.traverse(o=>{
        if(!o.isMesh)return;
        meshes++;triangles+=o.geometry.index.count/3;
        assert.ok(o.geometry.attributes.color);assert.ok(Math.abs(o.material.roughness-.72)<1e-6);assert.equal(o.material.vertexColors,true);
        o.geometry.dispose();o.material.dispose();
      });
      assert.equal(meshes,record.primitives);assert.equal(triangles,record.triangles);
    }
  }
  assert.ok(lodBytes<=2_500_000,`LOD bytes: ${lodBytes}`);
});
test('five runtime architecture assets match source hashes',async()=>{
  const files=await readdir(new URL(`../public${ARCHITECTURE_URL}`,import.meta.url));assert.equal(files.length,5);
  for(const file of files){const asset=architecture.assets.find(a=>a.file==='models/'+file),bytes=await readFile(new URL(`../public${ARCHITECTURE_URL}${file}`,import.meta.url));assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256);}
});
test('19/30 tiles and shuffled tile order keep cosmetic choices stable without changing state',()=>{
  const seen=new Set(),layouts=new Set();
  for(const expansion of [false,true])for(let seed=1;seed<=20;seed++){
    const board=createBoard(randomFor(seed),expansion?{playerExpansion:'five-six-2025'}:{});
    assert.equal(board.tiles.length,expansion?30:19);
    const before=JSON.stringify(board),key=deriveTerrainAppearanceSeed(board),reordered={...board,tiles:[...board.tiles].reverse()};
    assert.equal(key,deriveTerrainAppearanceSeed(reordered));
    const choices=board.tiles.map(tile=>chooseTerrainVariant(tile,{seed:key,baseURL:TERRAIN_URL}));
    for(const c of choices)seen.add(c.asset);
    const byId=new Map(board.tiles.map((tile,i)=>[tile.id,choices[i]]));
    for(const tile of reordered.tiles)assert.deepEqual(chooseTerrainVariant(tile,{seed:key,baseURL:TERRAIN_URL}),byId.get(tile.id));
    for(const group of groupTerrainVariants(board.tiles,{seed:key}))assert.ok(group.instances.every(i=>i.rotationY>=0&&i.rotationY<2*Math.PI));
    assert.equal(JSON.stringify(board),before);layouts.add(choices.map(c=>c.asset+':'+c.rotationSteps).join(','));
  }
  assert.equal(seen.size,17);assert.ok(layouts.size>20);
});
test('instance matrices retain each tile rotation and direct raycast parents',async()=>{
  const models=new BoardModels({Loader:LocalLoader}),board=createBoard(randomFor(17));await models.prepare(board);
  const layer=new THREE.Group(),loaded=models.terrain(board,layer);assert.equal(loaded.size,19);
  for(const group of models.choices(board))for(const mesh of layer.children.filter(m=>m.userData.tileIds?.[0]===group.instances[0].tileId))for(let i=0;i<group.instances.length;i++){
    const matrix=new THREE.Matrix4();mesh.getMatrixAt(i,matrix);assert.ok(matrix.elements.every((n,j)=>Math.abs(n-instanceMatrix(group.instances[i]).elements[j])<1e-6));assert.equal(mesh.parent,layer);assert.ok(mesh.boundingSphere);}
  models.releaseLayer(layer);assert.equal(layer.children.length,0);await models.dispose();
});
test('building owner tint is per instance and never mutates cached source materials',async()=>{
  const models=new BoardModels({Loader:LocalLoader}),board=createBoard(randomFor(5));await models.prepare(board);
  const layer=new THREE.Group(),vertices=[{id:0,x:0,z:0,owner:'a',level:1},{id:2,x:1,z:0,owner:'b',level:1}];
  // Force both instances into the same selected model to verify instance colours.
  while(buildingAsset(vertices[1])!==buildingAsset(vertices[0]))vertices[1].id++;
  await models.load(ARCHITECTURE_URL+buildingAsset(vertices[0])+'.glb');
  const source=models.ready.get(ARCHITECTURE_URL+buildingAsset(vertices[0])+'.glb'),owner=[];source.traverse(m=>{if(m.material?.name==='OwnerTint')owner.push([m.material,m.material.color.clone()]);});
  models.buildings(vertices,id=>id==='a'?'#ff0000':'#0000ff',layer);
  const tinted=layer.children.find(m=>m.material.name==='OwnerTint');assert.ok(tinted);assert.equal(tinted.count,2);
  const color=new THREE.Color();tinted.getColorAt(0,color);assert.equal(color.getHex(),0xff0000);tinted.getColorAt(1,color);assert.equal(color.getHex(),0x0000ff);
  for(const [material,original]of owner)assert.ok(material.color.equals(original));
  models.releaseLayer(layer);await models.dispose();
});
test('failed loads retain procedural terrain and do not create retry loops',async()=>{
  let calls=0;class Failure{async loadAsync(){calls++;throw new Error('fixture 404');}}
  const models=new BoardModels({Loader:Failure,terrainTier:'lod'}),board=createBoard(randomFor(3)),layer=new THREE.Group(),assets=new BoardAssets();
  const result=await models.prepare(board);assert.equal(result.loaded,0);const loaded=models.terrain(board,layer);assert.equal(loaded.size,0);
  buildTerrain(board,assets,layer,{loadedTiles:loaded,loadedPorts:models.ports(board,layer)});assert.ok(layer.children.length>0);
  assert.equal(layer.children.filter(m=>m.name.startsWith('PortLandmark:')).reduce((sum,m)=>sum+m.count,0),board.ports.length);
  await models.prepare(board);assert.equal(calls,result.requested);clearLayer(layer);assets.dispose();await models.dispose();
});

test('the SVG board renders tokens, dual pier arms and keyboard port selection without loading GLBs',t=>{
  const document=installDOM(t),board=createBoard(randomFor(3)),port=board.ports[0],selections=[];
  const container=document.createElement('div');
  container.clientWidth=390;container.clientHeight=844;document.body.append(container);
  const view=new FlatBoard(container,selection=>selections.push(selection),()=>{});
  view.set({board,players:[],robber:null},'');
  const svg=container.querySelector('svg'),terrain=svg.querySelector('[data-layer="terrain"]'),ports=svg.querySelector('[data-layer="ports"]');
  assert.equal(terrain.querySelectorAll('[data-tile]').length,board.tiles.length);
  const numberedTiles=board.tiles.filter(t=>t.number).length;
  assert.equal(terrain.querySelectorAll('circle[r="18"][fill="#fbf3df"]').length,numberedTiles);
  const rings=terrain.querySelectorAll('circle[r="15.4"][fill="none"]');
  assert.equal(rings.length,numberedTiles);
  assert.ok(rings.every(ring=>['#d4826e','#cbb88f'].includes(ring.getAttribute('stroke'))));
  assert.equal(ports.querySelectorAll('[data-port]').length,board.ports.length);
  assert.equal(ports.querySelectorAll('line').length,board.ports.length*4);
  const ratios=ports.querySelectorAll('text').map(el=>el.textContent);
  assert.ok(ratios.includes('2:1'));assert.ok(ratios.includes('3:1'));
  assert.doesNotMatch(svg.querySelectorAll('*').flatMap(el=>[...el.attributes.values()]).join(' '),/\.glb/);
  const button=ports.querySelector(`[data-port="${port.id}"]`);
  button.onkeydown({key:'Enter',preventDefault(){}});
  assert.deepEqual(selections,[{kind:'port',id:port.id}]);
  view.dispose();
});

test('loaded and fallback docks share all six landmark geometries and dispose only their instances on rebuild',async()=>{
  const board=createBoard(randomFor(3)),assets=new BoardAssets(),models=new BoardModels({Loader:LocalLoader}),layer=new THREE.Group();
  const resourceColors={
    any:[0x8f5d38,0xf7f1e1,0x2c6d6a,0xb65c35],wood:[0x835634,0x6f492d,0xd6b482,0x397456],
    brick:[0x7d5a42,0xb65c35,0xcc7750,0x994828],sheep:[0x8b6340,0xf5eedc,0x66863e],
    wheat:[0x8a6139,0xd9a734,0xb88823,0xe8d39f],ore:[0x59534c,0x637e8c,0x8ea8b5,0xe2cf98],
  };
  const landmarkMeshes=()=>layer.children.filter(mesh=>mesh.name.startsWith('PortLandmark:'));
  buildTerrain(board,assets,layer,{loadedTiles:new Set(board.tiles.map(t=>t.id)),coast:false});
  const fallback=landmarkMeshes(),geometries=new Map(fallback.map(m=>[m.name,m.geometry]));
  assert.equal(geometries.size,6);
  let geometryDisposals=0,materialDisposals=0,instanceDisposals=0;
  for(const geometry of geometries.values())geometry.addEventListener('dispose',()=>geometryDisposals++);
  assets.portLandmarks.material.addEventListener('dispose',()=>materialDisposals++);
  clearLayer(layer);await models.load(PIER_URL);
  assert.equal(models.ports(board,layer,assets.portLandmarks),true);
  const pier=layer.children.find(m=>m.userData.blender);
  assert.equal(pier.count,board.ports.length*2);
  for(const mesh of landmarkMeshes()){
    const resource=mesh.name.split(':')[1],ports=board.ports.filter(port=>port.resource===resource);
    const geometry=mesh.geometry,triangles=geometry.attributes.position.count/3;
    const palette=new Set(),color=new THREE.Color();
    for(let i=0;i<geometry.attributes.color.count;i++)palette.add(color.fromBufferAttribute(geometry.attributes.color,i).getHex());
    assert.ok(resourceColors[resource].every(value=>palette.has(value)),resource);
    assert.ok(triangles>=140&&triangles<=280,`${resource}: ${triangles} triangles`);
    assert.equal(geometry,geometries.get(mesh.name));assert.equal(mesh.material,assets.portLandmarks.material);
    assert.ok(mesh.material.vertexColors&&mesh.material.flatShading&&mesh.castShadow&&mesh.receiveShadow);
    assert.equal(mesh.material.roughness,.72);assert.equal(mesh.material.metalness,.02);
    assert.equal(mesh.count,ports.length);
    assert.ok(mesh.userData.ignoreOcclusion);assert.deepEqual(new THREE.Raycaster().intersectObject(mesh),[]);
    ports.forEach((port,i)=>{
      const {midpoint,landmark,label,label3d,normal,tangent,angle}=portGeometry(board,port),matrix=new THREE.Matrix4();mesh.getMatrixAt(i,matrix);
      const position=new THREE.Vector3().setFromMatrixPosition(matrix);
      assert.ok(position.distanceTo(new THREE.Vector3(landmark.x,.02,landmark.z))<1e-6);
      assert.ok(new THREE.Vector3(1,0,0).transformDirection(matrix).distanceTo(new THREE.Vector3(normal.x,0,normal.z))<1e-6);
      assert.deepEqual(tangent,{x:-normal.z,z:normal.x});assert.equal(angle,-Math.atan2(normal.z,normal.x));
      assert.ok(Math.abs(Math.hypot(landmark.x-midpoint.x,landmark.z-midpoint.z)-.44)<1e-12);
      assert.ok(Math.abs(Math.hypot(label.x-midpoint.x,label.z-midpoint.z)-.72)<1e-12);
      assert.ok(Math.abs(Math.hypot(label3d.x-midpoint.x,label3d.z-midpoint.z)-.86)<1e-12);
    });
    mesh.addEventListener('dispose',()=>instanceDisposals++);
  }
  models.releaseLayer(layer);assert.equal(instanceDisposals,6);assert.equal(layer.children.length,0);
  assert.equal(geometryDisposals,0);assert.equal(materialDisposals,0);
  await models.dispose();assets.dispose();assert.equal(geometryDisposals,6);assert.equal(materialDisposals,1);

  // Generic port sailboat and fallback terrain must work without Array.prototype.toReversed.
  const origToReversed=Array.prototype.toReversed;
  try{
    Object.defineProperty(Array.prototype,'toReversed',{value:undefined,configurable:true,writable:true});
    const fallbackAssets=new BoardAssets(),fallbackLayer=new THREE.Group();
    buildTerrain(board,fallbackAssets,fallbackLayer,{loadedTiles:new Set(board.tiles.map(t=>t.id)),loadedPorts:false});
    assert.ok(fallbackLayer.children.some(m=>m.name==='PortLandmark:any'));
    clearLayer(fallbackLayer);fallbackAssets.dispose();
  }finally{
    Object.defineProperty(Array.prototype,'toReversed',{value:origToReversed,configurable:true,writable:true});
  }
});
test('late loading disposal is idempotent and separate boards do not share disposal',async()=>{
  let finish;const geometry=new THREE.BoxGeometry(),material=new THREE.MeshStandardMaterial(),scene=new THREE.Group();scene.add(new THREE.Mesh(geometry,material));
  let geometries=0,materials=0;geometry.addEventListener('dispose',()=>geometries++);material.addEventListener('dispose',()=>materials++);
  class Pending{loadAsync(){return new Promise(resolve=>{finish=resolve;});}}
  const models=new BoardModels({Loader:Pending}),request=models.load('late.glb'),disposal=models.dispose();finish({scene});await request;await disposal;await models.dispose();assert.equal(geometries,1);assert.equal(materials,1);assert.equal(models.ready.size,0);
});
test('one explicit day/dusk/night state drives lighting, sky and sea with finite transitions',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(34,1,.1,150),renderer={shadowMap:{},toneMapping:0,toneMappingExposure:1,outputColorSpace:THREE.SRGBColorSpace};
  camera.position.set(14,8,.3);camera.lookAt(0,0,0);
  const previous=new THREE.MeshBasicMaterial(),seaMesh=new THREE.Mesh(new THREE.CylinderGeometry(),previous);scene.add(seaMesh);
  const environment=createBoardEnvironment({scene,camera,renderer,seaMesh});
  for(const weather of ['clear','overcast'])for(const phase of ['day','dusk','night']){
    environment.setEnvironment({phase,weather});assert.equal(environment.getState().phase,phase);assert.equal(environment.lighting.getState().weather,weather);assert.equal(environment.sky.getState().to,phase);
    assert.ok(environment.sky.getLightingState().direction.distanceTo(environment.lighting.getLightingState().direction)<1e-9);assert.equal(environment.sky.uniforms.uNight.value,phase==='night'?1:phase==='dusk'?.12:0);assert.equal(renderer.toneMappingExposure,1);
  }
  environment.setEnvironment({phase:'day'});environment.setEnvironment({phase:'night',transitionSeconds:1});assert.equal(environment.update(.5),true);assert.equal(environment.sky.uniforms.uNight.value,.5);assert.equal(environment.update(.5),false);assert.equal(environment.update(.5),false);
  environment.setEnvironment({phase:'day',transitionSeconds:2});environment.update(0,true);assert.equal(environment.getState().phase,'day');assert.equal(environment.getState().transitionActive,false);
  environment.setQuality({lowPower:true});assert.equal(renderer.shadowMap.enabled,false);assert.equal(environment.sky.getState().lowQuality,true);environment.setQuality({});assert.equal(renderer.shadowMap.enabled,true);
  assert.throws(()=>environment.setEnvironment({phase:'rain'}),RangeError);
  environment.dispose();environment.dispose();assert.equal(seaMesh.material,previous);assert.equal(scene.children.filter(o=>o.isLight).length,0);seaMesh.geometry.dispose();previous.dispose();
});

test('all four real building GLBs expose warm windows without recolouring owners',async()=>{
  const models=new BoardModels({Loader:LocalLoader}),board=createBoard(randomFor(7));await models.prepare(board);
  await Promise.all(['village_timber','village_dormer','city_citadel','city_clockhall'].map(name=>models.load(ARCHITECTURE_URL+name+'.glb')));
  models.setNight(.75);
  const heights={};
  for(const name of ['village_timber','village_dormer','city_citadel','city_clockhall']){
    const source=models.ready.get(ARCHITECTURE_URL+name+'.glb');let windows=0,owners=0,wall=0;
    const box=new THREE.Box3().setFromObject(source);
    assert.ok(Math.abs(box.min.y)<1e-6);
    heights[name]=box.max.y-box.min.y;
    source.traverse(mesh=>{
      if(!mesh.isMesh)return;const colors=mesh.geometry.attributes.color;
      const mat=mesh.material;
      if(mat.name==='OwnerTint'){
        owners++;assert.equal(mat.roughness,Math.fround(.56));assert.equal(mat.vertexColors,false);
        assert.equal(mat.metalness,Math.fround(.04));assert.equal(colors,undefined);
      }else if(mat.name==='WindowGlow'){
        windows++;assert.equal(mesh.name,name+'_windows');assert.equal(colors,undefined);
        assert.equal(mat.isMeshStandardMaterial,true);assert.equal(mat.color.getHex(),0x1c3038);assert.equal(mat.roughness,.24);assert.equal(mat.metalness,.12);
        assert.equal(mat.emissiveIntensity,.75*3.6);assert.equal(mat.onBeforeCompile,THREE.Material.prototype.onBeforeCompile);
      }else{
        wall++;assert.equal(mesh.name,name+'_static');assert.ok(colors&&mat.vertexColors);
        assert.equal(mat.emissiveIntensity*mat.emissive.getHex(),0);
      }
    });
    assert.deepEqual([wall,owners,windows],[1,1,1]);
    const record=architecture.assets.find(asset=>asset.id===name);
    assert.equal(record.primitives,3);assert.deepEqual(record.nodes.slice().sort(),['owner','static','windows'].map(s=>name+'_'+s));
  }
  assert.ok(Math.min(heights.city_citadel,heights.city_clockhall)>=1.9*Math.max(heights.village_timber,heights.village_dormer));
  await models.dispose();assert.equal(models.windowMaterials.size,0);
});

test('approved relief stays within the measured 19/30-hex geometry and download budget',()=>{
  const assets=new Map(manifest.assets.map(a=>[a.id,a]));
  const resources={wood:'forest',brick:'clay'};
  const maxLodByResource=Object.fromEntries(manifest.assets.map(a=>[a.resource,
    Math.max(...manifest.assets.filter(v=>v.resource===a.resource).map(v=>v.lod.triangles))]));
  for(const expanded of [false,true])for(let seed=1;seed<=100;seed++){
    const board=createBoard(randomFor(seed),expanded?{playerExpansion:'five-six-2025'}:{});
    const groups=groupTerrainVariants(board.tiles,{seed:deriveTerrainAppearanceSeed(board)});
    let triangles=0,bytes=0,parts=0;
    for(const group of groups){const asset=assets.get(group.url.split('/').at(-1).replace('.glb',''));triangles+=asset.triangles*group.instances.length;bytes+=asset.bytes;parts+=asset.primitives;}
    assert.ok(triangles<=(expanded?450000:285000));assert.ok(bytes<=13100000);assert.ok(parts<=34);
    const worstLod=board.tiles.reduce((sum,tile)=>sum+maxLodByResource[resources[tile.resource]||tile.resource],0);
    assert.ok(worstLod<=150_000,`${board.tiles.length} tiles: ${worstLod} LOD triangles`);
  }
});

test('third-party runtime notice credits meshoptimizer alongside Three.js',async()=>{
  const notices=await readFile(new URL('../public/third-party-notices.txt',import.meta.url),'utf8');
  assert.match(notices,/meshoptimizer/i);
  assert.match(notices,/Arseny Kapoulkine/);
});

test('instanced parts borrow identity GLB geometry and own only transformed copies',async()=>{
  const {createInstancedParts}=await import('../src/visuals/vendor/asset-library.mjs');
  const {scene}=await parse(TERRAIN_URL+manifest.assets[0].id+'.glb');
  const source=scene.getObjectByProperty('isMesh',true),geometry=source.geometry;
  let sourceDisposals=0;geometry.addEventListener('dispose',()=>sourceDisposals++);
  const instances=[new THREE.Matrix4()];
  const identity=createInstancedParts(THREE,scene,instances);
  assert.equal(identity.meshes[0].geometry,geometry);identity.dispose();assert.equal(sourceDisposals,0);
  const x=geometry.attributes.position.getX(0);
  source.position.x+=2;
  const transformed=createInstancedParts(THREE,scene,instances),copy=transformed.meshes[0].geometry;
  assert.notEqual(copy,geometry);assert.ok(Math.abs(copy.attributes.position.getX(0)-x-2)<1e-5);
  assert.equal(geometry.attributes.position.getX(0),x);
  let copyDisposals=0;copy.addEventListener('dispose',()=>copyDisposals++);
  transformed.dispose();transformed.dispose();assert.equal(copyDisposals,1);assert.equal(sourceDisposals,0);
});
