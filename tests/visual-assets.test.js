import test from 'node:test';
import {installDOM} from './fixtures/dom.js';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {CachedModelLoader,configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {BoardModels,instanceMatrix,TERRAIN_URL,TERRAIN_LOD_URL,ARCHITECTURE_URL,PIER_URL,PORTS_URL,PORT_LANDMARK_URL,MERCHANT_SHIP_URL,WINDMILL_BLADES_URL,buildingAsset} from '../src/visuals/board-models.js';
import {ROBBER_URL} from '../src/visuals/robber.js';
import {PORT_LANDMARK_BOUNDS} from '../src/visuals/port-landmarks.js';
import {ProgressiveTerrain} from '../src/visuals/progressive-terrain.js';
import {LivingIsland} from '../src/visuals/living-island.js';
import {Board} from '../src/board3d.js';
import {DiceTray3D} from '../src/visuals/dice3d.js';
import {createNightLights,coastalLights} from '../src/visuals/night-lights.js';
import {boardScene} from './fixtures/board-scene.js';
import {FlatBoard} from '../src/board.js';
import {portGeometry} from '../src/ports.js';
import {createBoardEnvironment} from '../src/visuals/board-environment.js';
import {chooseTerrainVariant,deriveTerrainAppearanceSeed,groupTerrainVariants} from '../src/visuals/vendor/terrain-variants.mjs';
import {BoardAssets,buildTerrain,clearLayer} from '../src/terrain.js';
import {createBoard} from '../shared/board.js';

const readAsset=path=>readFile(new URL('../public'+path,import.meta.url));
const [manifest,architecture,portsManifest,robberManifest]=await Promise.all(
  ['catan/variants','catan_architecture','catan_ports','catan_robber'].map(async path=>
    JSON.parse(await readAsset(`/assets/v11/${path}/manifest.json`))));
const pbrSlots=['map','normalMap','roughnessMap','metalnessMap','aoMap'];
const arrayBuffer=bytes=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
async function parse(url){return configureGLTFLoader(new GLTFLoader()).parseAsync(arrayBuffer(await readAsset(url)),'');}
async function checkedAsset(url,record,primitives,loader=new CachedModelLoader()){
  const bytes=await readAsset(url);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),record.sha256,url);
  assert.equal(bytes.length,record.bytes,url);
  const {scene,parser}=await loader.parseAsync(arrayBuffer(bytes),'');
  assert.ok(parser.json.extensionsRequired.includes('EXT_meshopt_compression'),url);
  const meshes=[];
  scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    meshes.push(mesh);
    if(mesh.material.name==='WindowGlow')return;
    assert.ok(mesh.geometry.attributes.uv,url);
    for(const slot of pbrSlots){
      const map=mesh.material[slot];
      assert.ok(map?.isDataTexture&&map.name,url+' '+slot);
      assert.equal(map.userData.nodeStub,true);
      assert.equal(map.userData.mimeType,'image/webp');
      assert.ok(map.userData.byteLength>12);
      assert.deepEqual(Array.from(map.image.data),[255,255,255,255]);
      assert.equal(map.colorSpace,slot==='map'?THREE.SRGBColorSpace:THREE.NoColorSpace);
      assert.equal(map.wrapS,THREE.ClampToEdgeWrapping);
      assert.equal(map.wrapT,THREE.ClampToEdgeWrapping);
      assert.equal(map.flipY,false);
    }
  });
  assert.equal(meshes.length,primitives,url);
  assert.equal(meshes.length,record.primitives,url);
  assert.equal(meshes.reduce((sum,m)=>sum+m.geometry.index.count/3,0),record.triangles,url);
  return {scene,meshes,bytes:bytes.length};
}
function disposeMeshes(meshes){
  const resources=new Set();
  for(const {geometry,material} of meshes){
    resources.add(geometry).add(material);
    for(const value of Object.values(material))if(value?.isTexture)resources.add(value);
  }
  for(const resource of resources)resource.dispose();
}
class LocalLoader{loadAsync(url){return parse(url);}}
const randomFor=initial=>{let seed=initial;return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};};

// Parse the actual production GLBs, not a fixture that merely resembles them.
test('all 34 Meshopt terrain assets match their manifests and retain their WebP PBR maps',async()=>{
  assert.equal(manifest.assets.length,17);
  const loader=new CachedModelLoader();
  for(const [base,budget] of [[TERRAIN_URL,5_300_000],[TERRAIN_LOD_URL,2_000_000]]){
    const lod=base===TERRAIN_LOD_URL;
    let total=0;
    assert.deepEqual(await readdir(new URL(`../public${base}`,import.meta.url)),manifest.assets.map(a=>a.id+'.glb').sort());
    for(const asset of manifest.assets){
      const {meshes,bytes}=await checkedAsset(base+asset.id+'.glb',lod?asset.lod:asset,2,loader);
      assert.deepEqual(meshes.map(m=>m.name).sort(),['decoration','ground'].map(role=>asset.id+'_'+role));
      for(const mesh of meshes){
        assert.equal(mesh.geometry.attributes.color,undefined);
        assert.equal(mesh.material.roughness,1);
        assert.equal(mesh.material.metalness,1);
        assert.equal(mesh.material.vertexColors,false);
      }
      total+=bytes;
      disposeMeshes(meshes);
    }
    assert.ok(total<=budget,`${base}: ${total} bytes`);
  }
});
const buildings=['village_timber','village_dormer','city_citadel','city_clockhall'];
test('all five Meshopt architecture assets match their v11 manifests',async()=>{
  const ids=[...buildings,'pier_detailed'];
  assert.deepEqual(architecture.assets.map(a=>a.id).sort(),ids.sort());
  assert.deepEqual(await readdir(new URL(`../public${ARCHITECTURE_URL}`,import.meta.url)),ids.map(id=>id+'.glb'));
  let total=0;
  for(const asset of architecture.assets){
    const {scene,meshes,bytes}=await checkedAsset(ARCHITECTURE_URL+asset.id+'.glb',asset,asset.id==='pier_detailed'?1:3);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(scene,true).min.y)<1e-6);
    assert.deepEqual(meshes.map(m=>m.name).sort(),asset.nodes.slice().sort());
    disposeMeshes(meshes);
    total+=bytes;
  }
  assert.ok(total<=750_000);
});

test('all eight v11 Meshopt port, ship and blade assets match their manifests and fit their bounds',async()=>{
  const ids=['port_any','port_wood','port_brick','port_sheep','port_wheat','port_ore','merchant_ship','windmill_blades'].sort();
  assert.deepEqual(portsManifest.assets.map(a=>a.id).sort(),ids);
  assert.deepEqual(await readdir(new URL(`../public${PORTS_URL}`,import.meta.url)),ids.map(id=>id+'.glb'));
  let total=0;
  for(const asset of portsManifest.assets){
    const glowing=['port_any','merchant_ship'].includes(asset.id);
    const {scene,meshes,bytes}=await checkedAsset(PORTS_URL+asset.id+'.glb',asset,glowing?2:1);
    assert.deepEqual(meshes.map(m=>m.name).sort(),asset.nodes.slice().sort());
    assert.equal(meshes.filter(m=>m.material.name==='WindowGlow').length,glowing?1:0);
    const box=new THREE.Box3().setFromObject(scene,true);
    for(const [vector,expected]of [[box.min,asset.bounds_min_xyz],[box.max,asset.bounds_max_xyz]]){
      vector.toArray().forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<1e-6,asset.id));
    }
    if(asset.id.startsWith('port_')){
      const {x,z,height}=PORT_LANDMARK_BOUNDS;
      assert.ok(box.min.x> -x&&box.max.x<x&&box.min.z> -z&&box.max.z<z&&box.min.y>=0&&box.max.y<height,asset.id);
    }
    disposeMeshes(meshes);
    total+=bytes;
  }
  assert.ok(total<=1_050_000);
});

test('the v11 robber matches the Meshopt manifest and download budget',async()=>{
  const {meshes,bytes}=await checkedAsset(ROBBER_URL,robberManifest,1);
  assert.equal(robberManifest.triangles,2321);
  assert.ok(bytes<200_000);
  disposeMeshes(meshes);
});

test('the Node adapter rejects a corrupt embedded WebP',async()=>{
  const bytes=await readAsset(ROBBER_URL),jsonEnd=20+bytes.readUInt32LE(12);
  const doc=JSON.parse(bytes.toString('utf8',20,jsonEnd));
  const {byteOffset}=doc.bufferViews[doc.images[0].bufferView];
  bytes[jsonEnd+8+byteOffset]=0;
  await assert.rejects(new CachedModelLoader().parseAsync(arrayBuffer(bytes),''),/Invalid embedded WebP/);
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
    assert.ok(environment.sky.getLightingState().direction.distanceTo(environment.lighting.getLightingState().direction)<1e-9);assert.equal(environment.sky.uniforms.uNight.value,phase==='night'?1:phase==='dusk'?.12:0);assert.equal(renderer.toneMappingExposure,1.04);assert.equal(renderer.toneMapping,THREE.AgXToneMapping);
  }
  environment.setEnvironment({phase:'day'});environment.setEnvironment({phase:'night',transitionSeconds:1});assert.equal(environment.update(.5),true);assert.equal(environment.sky.uniforms.uNight.value,.5);assert.equal(environment.update(.5),false);assert.equal(environment.update(.5),false);
  environment.setEnvironment({phase:'day',transitionSeconds:2});environment.update(0,true);assert.equal(environment.getState().phase,'day');assert.equal(environment.getState().transitionActive,false);
  environment.setQuality({lowPower:true});assert.equal(renderer.shadowMap.enabled,false);assert.equal(environment.sky.getState().lowQuality,true);environment.setQuality({});assert.equal(renderer.shadowMap.enabled,true);
  assert.throws(()=>environment.setEnvironment({phase:'rain'}),RangeError);
  environment.dispose();environment.dispose();assert.equal(seaMesh.material,previous);assert.equal(scene.children.filter(o=>o.isLight).length,0);seaMesh.geometry.dispose();previous.dispose();
});

test('all four real building GLBs expose warm windows without recolouring owners',async()=>{
  const models=new BoardModels({Loader:LocalLoader}),board=createBoard(randomFor(7));await models.prepare(board);
  await Promise.all(buildings.map(name=>models.load(ARCHITECTURE_URL+name+'.glb')));
  for(const material of models.windowMaterials.values())assert.equal(material.emissiveIntensity,0);
  models.setNight(.75);
  const heights={};
  for(const name of buildings){
    const source=models.ready.get(ARCHITECTURE_URL+name+'.glb');let windows=0,owners=0,wall=0;
    const box=new THREE.Box3().setFromObject(source);
    assert.ok(Math.abs(box.min.y)<1e-6);
    heights[name]=box.max.y-box.min.y;
    source.traverse(mesh=>{
      if(!mesh.isMesh)return;const colors=mesh.geometry.attributes.color;
      const mat=mesh.material;
      if(mat.name==='OwnerTint'){
        owners++;assert.equal(mesh.name,name+'_owner');assert.equal(mat.vertexColors,false);
        assert.ok(mat.isMeshPhysicalMaterial&&mat.clearcoat>0&&mat.clearcoatNormalMap===mat.normalMap);
        assert.ok(pbrSlots.every(slot=>mat[slot]?.isTexture));assert.equal(colors,undefined);
      }else if(mat.name==='WindowGlow'){
        windows++;assert.equal(mesh.name,name+'_windows');assert.equal(colors,undefined);
        assert.equal(mat.isMeshStandardMaterial,true);assert.equal(mat.color.getHex(),0x1c3038);assert.equal(mat.roughness,.24);assert.equal(mat.metalness,.12);
        assert.equal(mat.emissiveIntensity,.75*3.6);assert.equal(mat.onBeforeCompile,THREE.Material.prototype.onBeforeCompile);
        assert.ok(mat.emissive.r>mat.emissive.g&&mat.emissive.g>mat.emissive.b);
      }else{
        wall++;assert.equal(mat.name,'Catan_V11_Static');assert.equal(mesh.name,name+'_static');
        assert.equal(colors,undefined);assert.ok(pbrSlots.every(slot=>mat[slot]?.isTexture));
        assert.equal(mat.emissiveIntensity*mat.emissive.getHex(),0);
      }
    });
    assert.deepEqual([wall,owners,windows],[1,1,1]);
    const record=architecture.assets.find(asset=>asset.id===name);
    assert.equal(record.primitives,3);assert.deepEqual(record.nodes.slice().sort(),['owner','static','windows'].map(s=>name+'_'+s));
  }
  assert.ok(Math.min(heights.city_citadel,heights.city_clockhall)>=1.9*Math.max(heights.village_timber,heights.village_dormer));
  models.setNight(0);
  for(const material of models.windowMaterials.values())assert.equal(material.emissiveIntensity,0);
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
    assert.ok(triangles<=(expanded?220_000:140_000));assert.ok(bytes<=5_300_000);assert.ok(parts<=34);
    const worstLod=board.tiles.reduce((sum,tile)=>sum+maxLodByResource[resources[tile.resource]||tile.resource],0);
    assert.ok(worstLod<=95_000,`${board.tiles.length} tiles: ${worstLod} LOD triangles`);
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

test('loaded port landmarks keep their placement and a failed port GLB falls back independently',async()=>{
  const board=createBoard(randomFor(3)),assets=new BoardAssets(),layer=new THREE.Group();
  const failedResource='sheep',failedURL=PORT_LANDMARK_URL(failedResource);
  const models=new BoardModels({Loader:class extends LocalLoader{
    loadAsync(url){return url===failedURL?Promise.reject(new Error('port fixture 404')):super.loadAsync(url);}
  }});
  try{
    const urls=[...new Set(board.ports.map(port=>PORT_LANDMARK_URL(port.resource)))];
    await Promise.allSettled([...urls,PIER_URL,MERCHANT_SHIP_URL].map(url=>models.load(url)));
    assert.deepEqual([...models.failed],[failedURL]);
    assert.equal(urls.length,6);
    assert.equal(models.ports(board,layer,assets.portLandmarks),true);
    assert.equal(layer.children.find(m=>m.userData.blender&&!m.name.startsWith('PortLandmark:')).count,board.ports.length*2);
    for(const resource of new Set(board.ports.map(port=>port.resource))){
      const ports=board.ports.filter(port=>port.resource===resource);
      const meshes=layer.children.filter(m=>m.name==='PortLandmark:'+resource);
      assert.equal(meshes.length,resource==='any'?2:1);
      const source=models.ready.get(PORT_LANDMARK_URL(resource));
      for(const mesh of meshes){
        assert.equal(mesh.userData.blender,resource===failedResource?undefined:true);
        if(source)assert.ok(source.children.some(m=>m.geometry===mesh.geometry&&m.material===mesh.material));
        else assert.equal(mesh.material,assets.portLandmarks.material);
        assert.equal(mesh.count,ports.length);
        assert.ok(mesh.userData.ignoreOcclusion);
        assert.deepEqual(new THREE.Raycaster().intersectObject(mesh),[]);
        ports.forEach((port,i)=>{
          const {landmark,normal}=portGeometry(board,port),matrix=new THREE.Matrix4();
          mesh.getMatrixAt(i,matrix);
          assert.ok(new THREE.Vector3().setFromMatrixPosition(matrix).distanceTo(new THREE.Vector3(landmark.x,.02,landmark.z))<1e-6);
          assert.ok(new THREE.Vector3(1,0,0).transformDirection(matrix).distanceTo(new THREE.Vector3(normal.x,0,normal.z))<1e-6);
        });
      }
    }
    for(const url of [PORT_LANDMARK_URL('any'),MERCHANT_SHIP_URL]){
      const meshes=models.ready.get(url).children;
      const window=meshes.find(m=>m.material.name==='WindowGlow');
      const other=meshes.filter(m=>m.isMesh&&m!==window);
      assert.ok(window&&other.length);
      const stable=other.map(({material:m})=>[m,m.color.getHex(),m.emissive.getHex(),m.emissiveIntensity,m.version]);
      for(const night of [1,0]){
        models.setNight(night);
        assert.equal(window.material.emissiveIntensity,night*3.6);
        assert.deepEqual(other.map(({material:m})=>[m,m.color.getHex(),m.emissive.getHex(),m.emissiveIntensity,m.version]),stable);
      }
    }
  }finally{
    models.releaseLayer(layer);
    assets.dispose();
    await models.dispose();
  }
  assert.equal(layer.children.length,0);
});

test('ProgressiveTerrain commits at most two ready groups per frame and releases all transition resources',async()=>{
  const board=createBoard(randomFor(17),{playerExpansion:'five-six-2025'});
  const models=new BoardModels({Loader:LocalLoader,terrainTier:'lod'}),assets=new BoardAssets(),land=new THREE.Group();
  const terrain=new ProgressiveTerrain(models,assets,land),disposals=new Map();
  const watch=resource=>{
    assert.ok(!disposals.has(resource));
    disposals.set(resource,0);
    resource.addEventListener('dispose',()=>disposals.set(resource,disposals.get(resource)+1));
  };
  try{
    terrain.reset(board);
    const entries=[...terrain.parts.values()];
    assert.ok(entries.length>4);
    for(const mesh of land.children.filter(m=>m.isInstancedMesh))watch(mesh);
    const load=await models.prepare(board);
    assert.deepEqual(load.failed,[]);
    for(let committed=0;committed<entries.length;){
      const now=committed*16;
      assert.equal(terrain.update({immediate:false,maxSwaps:2,now}),true);
      const newParts=entries.slice(committed,committed+2);
      for(const part of newParts)for(const mesh of part.display.nodes)watch(mesh);
      for(const fade of terrain.fades.filter(f=>newParts.includes(f.part)))for(const material of fade.materials)watch(material.fade);
      committed+=newParts.length;
      assert.equal(entries.filter(part=>part.display).length,committed);
      assert.equal(terrain.stats().pending,entries.length-committed);
      assert.equal(terrain.hasPendingSwaps(),committed<entries.length);
      terrain.tick(now);
    }
    assert.equal(terrain.tick(Infinity),false);
    assert.equal(terrain.stats().tiles,30);
    const displayed=entries.flatMap(part=>part.display.nodes);
    assert.equal(new Set(displayed).size,displayed.length);
    assert.deepEqual(new Set(land.children),new Set(displayed));
    assert.ok(entries.every(part=>part.placeholder===null));
    assert.equal(terrain.update({immediate:false,maxSwaps:2}),false);
    terrain.dispose();
    terrain.dispose();
    assert.equal(land.children.length,0);
    assert.equal(models.layers.size,0);
    assert.ok([...disposals.values()].every(count=>count===1));
  }finally{
    terrain.dispose();
    assets.dispose();
    await models.dispose();
  }
});

test('LivingIsland shares GLB resources, freezes for low power and reduced motion, and disposes with the board',async t=>{
  const document=installDOM(t);
  document.documentElement.style.removeProperty=name=>delete document.documentElement.style[name];
  for(const expanded of [false,true]){
    const {b,state,dispose}=boardScene(3,expanded);
    const island=b.livingIsland=new LivingIsland(b.scene,b.models);
    try{
      const load=await b.models.prepare(state.board);
      assert.deepEqual(load.failed,[]);
      b.set(state,'');
      b.syncLivingIsland();
      assert.equal(island.mills.length,state.board.tiles.filter(tile=>tile.resource==='wheat').length);
      assert.ok(island.mills.length>1&&island.smoke.count>0&&island.smoke.count<=48);
      const animated=[...island.blades.meshes,...island.ships.meshes,island.gulls];
      assert.ok(island.gulls.isInstancedMesh&&island.gulls.userData.gtaoIgnore&&island.smoke.userData.gtaoIgnore);
      assert.equal(island.gulls.count,5);
      assert.equal(island.blades.meshes.length,1);
      assert.equal(island.ships.meshes.length,2);
      for(const [handle,url,count]of [[island.blades,WINDMILL_BLADES_URL,island.mills.length],
        [island.ships,MERCHANT_SHIP_URL,expanded?3:2]]){
        const sources=b.models.ready.get(url).children;
        for(const mesh of handle.meshes){
          assert.ok(mesh.isInstancedMesh);
          assert.equal(mesh.count,count);
          assert.ok(sources.some(src=>src.geometry===mesh.geometry&&src.material===mesh.material));
          assert.equal(mesh.parent,b.scene);
        }
      }
      assert.ok(island.smoke.isInstancedMesh);
      const snapshot=()=>animated.map(mesh=>mesh.instanceMatrix.array.slice());
      const before=snapshot();
      assert.equal(island.tick(0,{active:true,hideSmoke:false}),true);
      assert.equal(island.tick(100,{active:true,hideSmoke:false}),true);
      assert.equal(island.smoke.visible,true);assert.equal(island.gulls.visible,true);
      snapshot().forEach((after,i)=>assert.notDeepEqual(after,before[i]));
      b.visible=true;b.sceneOverride=true;
      for(const settings of [{lowPower:true,reducedMotion:false},{lowPower:false,reducedMotion:true}]){
        island.tick(150,{active:true,hideSmoke:false});
        const frozen=snapshot(),time=island.time;
        Object.assign(b,settings);
        Board.prototype.syncScene.call(b,{render:false});
        assert.equal(b.sceneTimer,0);
        assert.equal(island.smoke.visible,false);assert.equal(island.gulls.visible,false);
        assert.equal(island.last,null);
        Board.prototype.syncScene.call(b,{render:false});
        assert.equal(island.time,time);
        assert.deepEqual(snapshot(),frozen);
      }

      const smoke=[island.smoke,island.smoke.geometry,island.smoke.material,island.gulls.geometry,island.gulls.material];
      const borrowed=[...new Set(animated.filter(mesh=>mesh!==island.gulls).flatMap(mesh=>[mesh.geometry,mesh.material]))];
      const counts=new Map([...animated,...smoke,...borrowed].map(resource=>[resource,0]));
      for(const resource of counts.keys())resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));
      if(expanded){
        island.dispose();
        island.dispose();
        for(const resource of [...animated,...smoke])assert.equal(counts.get(resource),1);
        for(const resource of borrowed)assert.equal(counts.get(resource),0);
      }
      const noop=()=>{};
      Object.assign(b,{
        stopFrame:noop,diceTray:{dispose:noop},events:{abort:noop},observer:{disconnect:noop},
        intersection:{disconnect:noop},interaction:{dispose:noop},blockedFxLayer:new THREE.Group(),harvestFxLayer:new THREE.Group(),
      });
      for(const system of [b.controls,b.roadLights,b.nightLights,b.environment,b.renderer])system.dispose=noop;
      b.renderer.forceContextLoss=b.renderer.domElement.remove=noop;
      const disposeModels=b.models.dispose.bind(b.models);
      let modelDisposal;
      b.models.dispose=()=>{modelDisposal=disposeModels();return modelDisposal;};
      b.dispose();
      b.dispose();
      assert.ok(modelDisposal);
      await modelDisposal;
      for(const [resource,count]of counts)assert.equal(count,1,resource.name||resource.type);
      assert.ok([...animated,island.smoke].every(mesh=>!mesh.parent));
      assert.equal(b.scene.children.length,0);
    }finally{
      island.dispose();
      if(!b.disposed)await dispose();
    }
  }
});

test('all v11 texture slots use the device limit up to eight without altering data color spaces',async()=>{
  for(const maxAnisotropy of [4,16]){
    const models=new BoardModels({Loader:LocalLoader,maxAnisotropy});
    try{
      for(const url of [ROBBER_URL,ARCHITECTURE_URL+'village_timber.glb',MERCHANT_SHIP_URL,
        TERRAIN_URL+'catan_terrain_forest_01.glb',TERRAIN_LOD_URL+'catan_terrain_forest_01.glb']){
        const {scene}=await models.load(url);
        let textures=0;
        scene.traverse(mesh=>{
          if(!mesh.isMesh)return;
          for(const [key,value] of Object.entries(mesh.material))if(value?.isTexture){
            textures++;
            assert.equal(value.anisotropy,Math.min(8,maxAnisotropy));
            assert.equal(value.colorSpace,['map','emissiveMap','sheenColorMap'].includes(key)?THREE.SRGBColorSpace:THREE.NoColorSpace);
          }
        });
        assert.ok(textures>=5);
      }
    }finally{await models.dispose();}
  }
});

test('bone and walnut dice have separate inlay, linear relief and satin maps, released once',()=>{
  const scene=new THREE.Scene(),tray=new DiceTray3D({assets:{},scene});
  tray.dice=tray.createMeshes();
  const resources=new Set();
  for(const [index,{mesh,shadow}] of tray.dice.entries()){
    assert.ok(shadow.userData.gtaoIgnore);
    assert.equal(mesh.material.length,6);
    resources.add(mesh.geometry).add(shadow.geometry).add(shadow.material);
    for(const material of mesh.material){
      assert.ok(material.isMeshPhysicalMaterial);
      assert.deepEqual([material.clearcoat,material.clearcoatRoughness],[.48,.16]);
      assert.equal(material.map.colorSpace,THREE.SRGBColorSpace);
      assert.equal(material.bumpMap,material.roughnessMap);
      assert.equal(material.bumpMap.colorSpace,THREE.NoColorSpace);
      resources.add(material).add(material.map).add(material.bumpMap);
    }
    const one=mesh.material[2],center=4*(64*128+64);
    assert.ok(one.bumpMap.image.data[center]<one.bumpMap.image.data[0]);
    assert.ok(one.roughnessMap.image.data[center+1]<one.roughnessMap.image.data[1]);
    assert.deepEqual([...one.map.image.data.slice(center,center+3)],index?[250,235,198]:[181,42,27]);
  }
  const counts=new Map();
  for(const resource of resources)resource.addEventListener('dispose',()=>counts.set(resource,(counts.get(resource)||0)+1));
  tray.dispose();tray.dispose();
  assert.ok([...resources].every(resource=>counts.get(resource)===1));
  assert.equal(scene.children.length,0);
});

test('water lights follow physical harbour glass and public coastal upgrades, excluding inland houses',async()=>{
  const {b,state,dispose}=boardScene(17);
  const {board}=state,coast=new Set(board.edges.filter(e=>e.tiles.length===1).flatMap(e=>[e.a,e.b]));
  const coastal=board.vertices.find(v=>coast.has(v.id)),inland=board.vertices.find(v=>!coast.has(v.id));
  const scene=new THREE.Scene(),seaMesh=new THREE.Mesh(),lamps=createNightLights(scene);
  const env=createBoardEnvironment({scene,renderer:{shadowMap:{}},camera:b.camera,seaMesh});
  b.environment.setNightLights=env.setNightLights;
  try{
    lamps.setBoard(board);
    const glass=scene.getObjectByName('HarbourGlass'),pose=new THREE.Matrix4();
    assert.ok(scene.getObjectByName('HarbourPools').userData.gtaoIgnore);
    const u=env.sea.material.uniforms;
    b.set(state,'');
    assert.equal(u.uNightLightCount.value,board.ports.length);
    for(let i=0;i<board.ports.length;i++){
      glass.getMatrixAt(i,pose);
      const centre=new THREE.Vector3(0,.309,0).applyMatrix4(pose);
      assert.ok(centre.distanceTo(u.uNightLights.value[i])<1e-6);
    }
    for(const vertex of [coastal,inland])Object.assign(vertex,{owner:'p0',level:1});
    b.set(state,'');
    assert.equal(u.uNightLightCount.value,board.ports.length+1);
    const light=u.uNightLights.value[board.ports.length],strength=light.w;
    assert.deepEqual([light.x,light.z],[coastal.x,coastal.z]);
    coastal.level=2;b.set(state,'');assert.ok(light.w>strength);
    for(const [phase,warmth] of [['day',0],['dusk',.52],['night',1]]){
      env.setEnvironment({phase});assert.equal(u.uWarmth.value,warmth);
    }
    const busy=coastalLights(board,board.vertices.map(v=>({...v,owner:'p0',level:2})));
    assert.equal(busy.length,12);assert.ok(busy.every(p=>[p.x,p.y,p.z,p.strength].every(Number.isFinite)));
    env.setNightLights([]);assert.equal(u.uNightLightCount.value,0);
  }finally{lamps.dispose();env.dispose();seaMesh.geometry.dispose();seaMesh.material.dispose();await dispose();}
});
