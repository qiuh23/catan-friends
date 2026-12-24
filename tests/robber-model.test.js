import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {BoardModels,TERRAIN_URL,TERRAIN_LOD_URL,ARCHITECTURE_URL} from '../src/visuals/board-models.js';
import {ROBBER_URL,ROBBER_RADIUS,ROBBER_SCALE,robberSupportPair,createRobberHighlight,createRobberOutline} from '../src/visuals/robber.js';
import {enhanceTerrainReadability} from '../src/visuals/terrain-readability.js';
import {ROBBER_SUPPORT} from '../src/visuals/robber-support-data.js';
import {BoardAssets} from '../src/terrain.js';
import {createBoard} from '../shared/board.js';
const parse=async url=>{const b=await readFile(new URL('../public'+url,import.meta.url));return configureGLTFLoader(new GLTFLoader()).parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');};
class Loader{loadAsync(url){return parse(url);}}

test('approved hooded robber retains its sculpt, vertex colours, foot origin and mobile budget',async()=>{
  const bytes=await readFile(new URL('../public'+ROBBER_URL,import.meta.url)),manifest=JSON.parse(await readFile(new URL('../public/assets/v11/catan_robber/manifest.json',import.meta.url)));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.sha256);
  const gltf=await parse(ROBBER_URL);let meshes=0,triangles=0;
  gltf.scene.traverse(mesh=>{if(!mesh.isMesh)return;meshes++;triangles+=(mesh.geometry.index?.count||mesh.geometry.attributes.position.count)/3;assert.ok(mesh.geometry.attributes.color);assert.ok(mesh.material.vertexColors);});
  assert.ok(gltf.parser.json.extensionsRequired.includes('EXT_meshopt_compression'));
  assert.equal(meshes,manifest.primitives);assert.equal(meshes,1);
  assert.equal(triangles,manifest.triangles);assert.equal(triangles,2321);
  assert.equal(bytes.length,manifest.bytes);assert.ok(bytes.length<=200_000);
  assert.equal(gltf.animations.length,0);
  const bounds=new THREE.Box3().setFromObject(gltf.scene),height=bounds.getSize(new THREE.Vector3()).y*ROBBER_SCALE;
  assert.ok(Math.abs(bounds.min.y)<1e-6);
  assert.equal(ROBBER_SCALE,1.28);assert.ok(Math.abs(height-.664)<.001);
  const heights=await Promise.all(['village_timber','village_dormer','city_citadel','city_clockhall'].map(async name=>{
    const {scene}=await parse(ARCHITECTURE_URL+name+'.glb');
    return new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3()).y;
  }));
  assert.ok(height>Math.max(...heights.slice(0,2))&&height<Math.min(...heights.slice(2)));
});
test('both tiers of all 17 relief variants share identical x/z/rotation robber poses with zero obstruction at all six rotations',async()=>{
  let maxSpread=0,maxObstruction=0,maxDeltaY=0,checks=0;
  const ray=new THREE.Raycaster(),down=new THREE.Vector3(0,-1,0),yAxis=new THREE.Vector3(0,1,0);
  for(const file of (await readdir(new URL('../public'+TERRAIN_URL,import.meta.url))).filter(f=>f.endsWith('.glb'))){
    const resource=file.match(/catan_terrain_([a-z]+)_/)[1],record=ROBBER_SUPPORT[file.replace('.glb','')];
    const [highBytes,lodBytes]=await Promise.all([
      readFile(new URL('../public'+TERRAIN_URL+file,import.meta.url)),
      readFile(new URL('../public'+TERRAIN_LOD_URL+file,import.meta.url)),
    ]);
    assert.equal(createHash('sha256').update(highBytes).digest('hex'),record.sha256);
    assert.equal(createHash('sha256').update(lodBytes).digest('hex'),record.lod.sha256);
    const [{scene:highScene},{scene:lodScene}]=await Promise.all([parse(TERRAIN_URL+file),parse(TERRAIN_LOD_URL+file)]);
    enhanceTerrainReadability(highScene,resource,'high');
    enhanceTerrainReadability(lodScene,resource,'lod');
    for(let i=0;i<6;i++){
      const terrainRotation=i*Math.PI/3,pair=robberSupportPair(highScene,lodScene,terrainRotation);
      assert.deepEqual(pair.high,record.poses[i]);
      assert.deepEqual(pair.lod,record.lod.poses[i]);
      // Cross-tier invariant: switching between LOD and High never shifts the robber horizontally or rotates it.
      assert.equal(pair.high.x,pair.lod.x,`${file} rot ${i}: x jump across LOD switch`);
      assert.equal(pair.high.z,pair.lod.z,`${file} rot ${i}: z jump across LOD switch`);
      assert.equal(pair.high.rotationY,pair.lod.rotationY,`${file} rot ${i}: rotation jump across LOD switch`);
      maxDeltaY=Math.max(maxDeltaY,Math.abs(pair.high.y-pair.lod.y));
      for(const [tier,scene,pose]of [['high',highScene,pair.high],['lod',lodScene,pair.lod]]){
        const ground=scene.children.find(mesh=>mesh.name.endsWith('_ground'));
        assert.ok(Object.values(pose).every(Number.isFinite),file);
        assert.ok(Math.hypot(pose.x,pose.z)>=.43-1e-6&&Math.hypot(pose.x,pose.z)<=.51+1e-6);assert.ok(pose.y>=.25&&pose.y<=.6,`${file}: height ${pose.y}`);
        maxSpread=Math.max(maxSpread,pose.spread);maxObstruction=Math.max(maxObstruction,pose.obstruction);
        assert.equal(pose.obstruction,0,`${tier} ${file} rotation ${i}: scenery overlap`);
        assert.ok(pose.spread<.075,`${file} rotation ${i}: ground spread ${pose.spread}`);
        const height=(x,z,objects)=>{
          const sample=new THREE.Vector3(x*ROBBER_SCALE,0,z*ROBBER_SCALE).applyAxisAngle(yAxis,pose.rotationY);
          sample.add(new THREE.Vector3(pose.x,4,pose.z)).applyAxisAngle(yAxis,-terrainRotation);
          ray.set(sample,down);const hit=ray.intersectObjects(objects,false)[0];
          assert.ok(hit,`${tier} ${file} has a hole at the robber footprint`);
          return hit.point.y;
        };
        const sole=Math.max(...[[-.055,-.025],[.055,-.025],[-.055,.07],[.055,.07],[0,.02]].map(([x,z])=>height(x,z,[ground])));
        assert.ok(Math.abs(pose.y-sole-.008)<1e-6);
        for(const [x,z]of [[-.195,.02],[-.08,-.051],[.083,.02],[-.08,.109],[0,.02]]){
          assert.ok(height(x,z,scene.children)<=sole+.035+1e-6,`${tier} ${file} intersects the robber footprint`);
        }
        checks++;
      }
    }
  }
  assert.equal(checks,204);
  console.log('Robber support diagnostics',JSON.stringify({checks,maxSpread,maxObstruction,maxDeltaY}));
});
test('robber follows authoritative tile, rim stays on its own material, highlight is depth-tested and resources dispose',async()=>{
  let original;
  class TrackingLoader extends Loader{
    async loadAsync(url){
      const gltf=await super.loadAsync(url);
      if(url===ROBBER_URL)original=gltf.scene.getObjectByProperty('isMesh',true).material;
      return gltf;
    }
  }
  const models=new BoardModels({Loader:TrackingLoader}),board=createBoard(()=>.43),layer=new THREE.Group(),assets=new BoardAssets();
  await models.prepare(board,{robber:true});
  const slots=['map','normalMap','roughnessMap','metalnessMap','aoMap'];
  const textures=new Map(slots.map(slot=>[original[slot],0]));
  for(const texture of textures.keys())texture.addEventListener('dispose',()=>textures.set(texture,textures.get(texture)+1));
  for(const id of [0,board.tiles.length-1]){
    models.releaseLayer(layer);layer.clear();const tile=board.tiles[id],pose=models.robber(board,tile,layer);
    assert.equal(pose.loaded,true);assert.equal(layer.children.length,2);
    const matrix=new THREE.Matrix4();layer.children[0].getMatrixAt(0,matrix);
    assert.ok(Math.abs(matrix.elements[12]-tile.x-pose.x)<1e-6);assert.ok(Math.abs(matrix.elements[14]-tile.z-pose.z)<1e-6);
    assert.ok(Math.abs(new THREE.Vector3().setFromMatrixScale(matrix).y-ROBBER_SCALE)<1e-6);
    const material=layer.children[0].material,shader={uniforms:{},fragmentShader:'#include <emissivemap_fragment>'};material.onBeforeCompile(shader);
    assert.notEqual(material,original);
    for(const slot of slots)assert.equal(material[slot],original[slot]);
    assert.equal(shader.uniforms.uRobberNight,models.nightUniform);assert.match(shader.fragmentShader,/robberRim/);
    const ring=createRobberHighlight(assets,pose,tile);assert.equal(ring.material.depthTest,true);assert.equal(ring.material.depthWrite,false);assert.equal(ring.castShadow,false);assert.equal(ring.isLight,undefined);
  }
  await models.dispose();assets.dispose();assert.equal(models.robberMaterials.size,0);assert.equal(models.robberPlacements.size,0);
  assert.ok([...textures.values()].every(count=>count===1));
});
test('missing robber or terrain keeps a finite procedural fallback without retries',async()=>{
  class Missing{async loadAsync(){throw Error('fixture missing');}}
  const models=new BoardModels({Loader:Missing}),board=createBoard(()=>.43);await models.prepare(board,{robber:true});
  const layer=new THREE.Group(),pose=models.robber(board,board.tiles[0],layer);assert.equal(pose.loaded,false);assert.equal(pose.y,.33);assert.equal(layer.children.length,0);await models.dispose();
});

test('robber outline is local, depth-tested and unpickable, with its shell reused until board disposal',async()=>{
  const {ROBBER_HIGHLIGHT}=await import('../src/visuals/robber.js');
  const models=new BoardModels({Loader}),board=createBoard(()=>.43),layer=new THREE.Group();await models.prepare(board,{robber:true});
  models.robber(board,board.tiles[0],layer);const outline=layer.children.find(m=>m.userData.robberOutline),body=layer.children.find(m=>!m.userData.robberOutline);
  assert.ok(outline);
  assert.ok(outline.geometry.index.count>0&&outline.geometry.index.count<body.geometry.index.count,'only the large cloak surfaces receive a silhouette');
  const colors=outline.geometry.attributes.color;
  assert.ok(colors.normalized&&colors.array instanceof Uint8Array);
  const cloak=outline.geometry.index.getX(0);
  assert.deepEqual([colors.getX(cloak),colors.getY(cloak),colors.getZ(cloak)],[175/255,1,208/255]);
  for(const i of outline.geometry.index.array){const r=colors.getX(i),g=colors.getY(i),b=colors.getZ(i);assert.ok(g>.06&&g>r*1.4&&g>b*1.2,'keep facial details outside the outline shell');}
  assert.equal(outline.material.side,THREE.BackSide);assert.equal(outline.material.depthTest,true);assert.equal(outline.material.depthWrite,false);assert.equal(outline.material.toneMapped,false);assert.equal(outline.castShadow,false);assert.equal(outline.isLight,undefined);
  const hits=[];outline.raycast(null,hits);assert.deepEqual(hits,[]);assert.ok(ROBBER_HIGHLIGHT.dayRim>=1&&ROBBER_HIGHLIGHT.nightRim>=ROBBER_HIGHLIGHT.dayRim);
  const bodyBounds=new THREE.Box3().setFromObject(body),outlineBounds=new THREE.Box3().setFromObject(outline),a=new THREE.Vector3(),b=new THREE.Vector3();bodyBounds.getSize(a);outlineBounds.getSize(b);assert.ok(b.x/a.x<1.12&&b.z/a.z<1.12&&b.y/a.y<1.06,'bounded silhouette only, never tile-wide glow');
  let geometries=0,materials=0,instances=0;
  outline.geometry.addEventListener('dispose',()=>geometries++);
  outline.material.addEventListener('dispose',()=>materials++);
  outline.addEventListener('dispose',()=>instances++);
  models.releaseLayer(layer);assert.equal(layer.children.length,0);assert.equal(instances,1);
  assert.equal(geometries,0);assert.equal(materials,0);
  for(let i=0;i<8;i++){
    models.robber(board,board.tiles[i],layer);
    const next=layer.children.find(m=>m.userData.robberOutline);
    assert.notEqual(next,outline);assert.equal(next.geometry,outline.geometry);assert.equal(next.material,outline.material);
    if(i<7)models.releaseLayer(layer);
  }
  const independent=createRobberOutline(body);
  let independentDisposals=0;
  for(const asset of [independent.mesh.geometry,independent.mesh.material])asset.addEventListener('dispose',()=>independentDisposals++);
  independent.dispose();assert.equal(independentDisposals,2);assert.equal(geometries,0);assert.equal(materials,0);
  await models.dispose();assert.equal(layer.children.length,0);assert.equal(geometries,1);assert.equal(materials,1);
});

test('the brighter shell and foot ring preserve the centre and edge clearances for every baked pose',async()=>{
  const gltf=await parse(ROBBER_URL),source=gltf.scene.children.find(m=>m.isMesh),body=new THREE.InstancedMesh(source.geometry,source.material,1),outline=createRobberOutline(body),assets=new BoardAssets();
  for(const asset of Object.values(ROBBER_SUPPORT))for(const pose of [...asset.poses,...asset.lod.poses]){
    const matrix=new THREE.Matrix4().compose(new THREE.Vector3(pose.x,pose.y,pose.z),new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),pose.rotationY),new THREE.Vector3(ROBBER_SCALE,ROBBER_SCALE,ROBBER_SCALE));
    const ring=createRobberHighlight(assets,pose,{x:0,z:0});ring.updateMatrix();
    for(const [geometry,transform]of [[outline.mesh.geometry,matrix],[ring.geometry,ring.matrix]])for(let i=0;i<geometry.attributes.position.count;i++){
      const p=new THREE.Vector3().fromBufferAttribute(geometry.attributes.position,i).applyMatrix4(transform);assert.ok(Math.hypot(p.x,p.z)>.34,'number clearing');
      for(let j=0;j<6;j++)assert.ok(p.x*Math.cos(j*Math.PI/3)+p.z*Math.sin(j*Math.PI/3)<Math.sqrt(3)/2-.10,'edge clearance');
    }
  }
  outline.dispose();body.dispose();assets.dispose();
});
