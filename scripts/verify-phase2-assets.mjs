// node scripts/verify-phase2-assets.mjs (offline v11 asset audit)
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {Box3, NoColorSpace, Raycaster, SRGBColorSpace, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {createBoard} from '../shared/board.js';
import {ROBBER_SCALE,robberSupport,robberSupportPair} from '../src/visuals/robber.js';
import {ROBBER_SUPPORT} from '../src/visuals/robber-support-data.js';
import {enhanceTerrainReadability} from '../src/visuals/terrain-readability.js';

import {PORT_LANDMARK_BOUNDS} from '../src/visuals/port-landmarks.js';
import {collectModelAssets} from './asset-cache.mjs';

const root = new URL('../', import.meta.url);
const terrain = 'public/assets/v11/catan/variants/';
const architecture = 'public/assets/v11/catan_architecture/';
const ports = 'public/assets/v11/catan_ports/';
const robber = 'public/assets/v11/catan_robber/';
// The approved v9 relief defines the protected ground loops and skirt.
const reliefRevision='e7b83c8683875036491006ef223f70b3771dc84f';
const extension = 'EXT_meshopt_compression';
const mapSlots=['map','normalMap','roughnessMap','metalnessMap','aoMap'];
const budgets={high:5_300_000,lod:2_000_000,architecture:750_000,ports:1_050_000,robber:200_000,total:9_000_000};
const loader = configureGLTFLoader(new GLTFLoader());
const normals = Array.from({length: 6}, (_, i) => [Math.cos(i*Math.PI/3), Math.sin(i*Math.PI/3)]);
const corners = normals.map((_, i) => [Math.cos((i+.5)*Math.PI/3), Math.sin((i+.5)*Math.PI/3)]);
const triCount = mesh => mesh.geometry.index.count / 3;
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);
const approx = (a,b,tol=1e-6) => assert.ok(Math.abs(a-b) < tol, `${a} differs from ${b}`);
const manifest = async path => JSON.parse(await readFile(new URL(path,root)));
const extent = (meshes, scene) => {
  const box = new Box3(), vec = new Vector3();
  scene.updateMatrixWorld(true);
  for (const mesh of meshes) {
    const pos = mesh.geometry.attributes.position;
    for (let i=0; i<pos.count; ++i) box.expandByPoint(vec.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld));
  }
  return box;
};

async function inventory(path, files) {
  assert.deepEqual((await readdir(new URL(path,root))).sort(),files.slice().sort(),path);
}

async function load(path, record) {
  const bytes=await readFile(new URL(path,root));
  assert.equal(record.compression,extension,path);
  assert.equal(record.bytes,bytes.length,path);
  assert.equal(record.sha256,createHash('sha256').update(bytes).digest('hex'),path);
  // Check resource references before GLTFLoader can attempt to resolve them.
  assert.equal(bytes.toString('ascii',0,4),'glTF',path);
  assert.equal(bytes.readUInt32LE(4),2,path);
  assert.equal(bytes.readUInt32LE(8),bytes.length,path);
  assert.equal(bytes.toString('ascii',16,20),'JSON',path);
  const jsonEnd=20+bytes.readUInt32LE(12);
  const doc=JSON.parse(bytes.toString('utf8',20,jsonEnd));
  const binStart=jsonEnd+8;
  const binLength=bytes.readUInt32LE(jsonEnd);
  assert.equal(bytes.toString('ascii',jsonEnd+4,binStart),'BIN\0',path);
  assert.equal(binStart+binLength,bytes.length,path);
  assert.ok(doc.extensionsRequired.includes(extension),path);
  assert.ok(doc.bufferViews.length>0,path);
  const geometryViews=new Set();
  for(const accessor of doc.accessors){
    if(accessor.bufferView!==undefined)geometryViews.add(accessor.bufferView);
    if(accessor.sparse){
      geometryViews.add(accessor.sparse.indices.bufferView);
      geometryViews.add(accessor.sparse.values.bufferView);
    }
  }
  assert.ok(geometryViews.size>0,path);
  for(const index of geometryViews)assert.ok(doc.bufferViews[index]?.extensions?.[extension],path+' geometry bufferView '+index);

  assert.ok(doc.extensionsUsed.includes('EXT_texture_webp')&&doc.images?.length>0,path);
  const imageViews=new Set();
  for(const {bufferView,mimeType} of doc.images){
    const view=doc.bufferViews[bufferView];
    assert.ok(view&&!geometryViews.has(bufferView)&&!view.extensions?.[extension],path+' image bufferView '+bufferView);
    imageViews.add(bufferView);
    assert.equal(mimeType,'image/webp',path);
    const offset=view.byteOffset??0;
    assert.ok(view.buffer===0&&offset>=0&&view.byteLength>=12&&offset+view.byteLength<=binLength,path);
    const start=binStart+offset;
    assert.equal(bytes.toString('ascii',start,start+4),'RIFF',path);
    assert.equal(bytes.toString('ascii',start+8,start+12),'WEBP',path);
  }
  assert.equal(geometryViews.size+imageViews.size,doc.bufferViews.length,path+' unclassified bufferViews');
  assert.ok(doc.buffers.length>0,path);
  for (const dependency of [...doc.buffers,...doc.images??[]]) assert.ok(!Object.hasOwn(dependency,'uri'),path);
  assert.equal(record.primitives,doc.meshes.flatMap(mesh=>mesh.primitives).length,path);
  for (const {primitives} of doc.meshes) for (const primitive of primitives) {
    assert.equal(primitive.mode??4,4,path);
    const material=doc.materials[primitive.material];
    if(material.name==='WindowGlow'){
      assert.equal(material.pbrMetallicRoughness.baseColorTexture,undefined,path);
      assert.ok(material.emissiveFactor?.[0]>material.emissiveFactor[1]&&
        material.emissiveFactor[1]>material.emissiveFactor[2]&&material.emissiveFactor[2]>0,path);
      assert.ok(material.extensions?.KHR_materials_emissive_strength?.emissiveStrength>1,path);
    }else{
      assert.ok(Number.isInteger(primitive.attributes.TEXCOORD_0),path);
      const {baseColorTexture,metallicRoughnessTexture}=material.pbrMetallicRoughness;
      assert.equal(metallicRoughnessTexture.index,material.occlusionTexture.index,path+' packed ORM');
      for(const {index} of [baseColorTexture,metallicRoughnessTexture,material.normalTexture]){
        const source=doc.textures[index]?.extensions?.EXT_texture_webp?.source;
        assert.ok(doc.images[source],path+' WebP texture source');
      }
    }
  }
  const {scene}=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const meshes=[];
  scene.traverse(node=>{
    if(!node.isMesh)return;
    meshes.push(node);
    const material=node.material, label=path+' '+node.name;
    if(material.name==='WindowGlow'){
      assert.ok(material.isMeshStandardMaterial&&material.emissiveIntensity>1,label);
      for(const key of mapSlots)assert.equal(material[key],null,label);
      assert.equal(node.geometry.attributes.color,undefined,label);
      return;
    }
    assert.ok(material.isMeshStandardMaterial&&node.geometry.attributes.uv,label);
    for(const key of mapSlots){
      const texture=material[key];
      assert.ok(texture?.isDataTexture&&texture.userData.nodeStub,label+' '+key);
      assert.equal(texture.colorSpace,key==='map'?SRGBColorSpace:NoColorSpace,label+' '+key);
    }
    assert.equal(material.roughness,1,label);
    assert.equal(material.metalness,1,label);
    assert.equal(material.roughnessMap,material.metalnessMap,label);
    assert.equal(material.roughnessMap,material.aoMap,label);
  });
  const box=extent(meshes,scene);
  assert.equal(meshes.length,record.primitives,path);
  assert.equal(meshes.reduce((n,m)=>n+triCount(m),0),record.triangles,path);
  box.min.toArray().forEach((n,i)=>approx(n,record.bounds_min_xyz[i]));
  box.max.toArray().forEach((n,i)=>approx(n,record.bounds_max_xyz[i]));
  box.getSize(new Vector3()).toArray().forEach((n,i)=>approx(n,record.dimensions_xyz[i]));
  if(record.nodes)assert.deepEqual(meshes.map(m=>m.name).sort(),record.nodes.slice().sort(),path);
  return {scene,meshes,box,bytes:bytes.length};
}

function posAt(mesh,i) {
  const p=mesh.geometry.attributes.position;
  return [p.getX(i),p.getY(i),p.getZ(i)];
}

function projectedClearance(mesh) {
  const index=mesh.geometry.index;
  let center=Infinity, edge=Infinity, corner=Infinity, physicalCorner=Infinity;
  const referencePoints=[[0,0],...corners,...corners.map(([x,z])=>[x*.985,z*.985])];
  for (let i=0;i<index.count;i+=3) {
    const points = [0,1,2].map(k=>posAt(mesh,index.getX(i+k))).map(([x,,z])=>[x,z]);
    for (const [x,z] of points) for (const [nx,nz] of normals) edge=Math.min(edge,Math.sqrt(3)/2-x*nx-z*nz);
    for (const [j,[x,z]] of referencePoints.entries()) {
      let min=Infinity, positive=true, negative=true;
      for (let k=0;k<3;k++) {
        const [ax,az]=points[k], [bx,bz]=points[(k+1)%3];
        const dx=bx-ax, dz=bz-az, cross=(ax-x)*(bz-z)-(az-z)*(bx-x);
        positive &&= cross>=0;
        negative &&= cross<=0;
        const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)||0));
        min=Math.min(min,Math.hypot(ax+t*dx-x,az+t*dz-z));
      }
      if ((positive || negative) && min>0) {
        const [[ax,az],[bx,bz],[cx,cz]]=points;
        if ((bx-ax)*(cz-az)-(bz-az)*(cx-ax)!==0) min=0;
      }
      if (j===0) center=Math.min(center,min);
      else if (j<=6) corner=Math.min(corner,min);
      else physicalCorner=Math.min(physicalCorner,min);
    }
  }
  return {center,edge,corner,physicalCorner};
}

// The v11 trim adds seven 12-triangle bands below the flat pad.
const inlayProfile=[[.169,.981],[.173,.984],[.179,.984],[.181,.982],
  [.198,.978],[.201,.978],[.205,.976],[.208,.970]];

function skirtTriangles(mesh) {
  const {attributes:{position,normal},index}=mesh.geometry;
  const vertices=Array.from({length:position.count},(_,i)=>
    [position,normal].map(a=>[a.getX(i),a.getY(i),a.getZ(i)].join(',')).join('|'));
  const skirt=[],inlay=[];
  const bands=Array(inlayProfile.length-1).fill(0);
  for(let i=0;i<index.count;i+=3){
    const ids=[0,1,2].map(k=>index.getX(i+k)),ys=ids.map(id=>position.getY(id));
    if(ys.every(y=>y>=.2665))continue;
    const v=ids.map(id=>vertices[id]);
    // Match oriented faces across cache reindexing and UV seam splits.
    const key=[v.join('/'),[v[1],v[2],v[0]].join('/'),[v[2],v[0],v[1]].join('/')].sort()[0];
    if(ys.every(y=>y>.168&&y<.209)){
      const levels=ys.map(y=>inlayProfile.findIndex(([level])=>Math.abs(y-level)<1e-6));
      const bottom=Math.min(...levels);
      assert.ok(bottom>=0&&Math.max(...levels)===bottom+1,mesh.name+' inlay band');
      for(const [j,id] of ids.entries()){
        const radius=Math.hypot(position.getX(id),position.getZ(id));
        approx(radius,inlayProfile[levels[j]][1]);
      }
      bands[bottom]++;
      inlay.push(key);
    }else{
      skirt.push(key);
    }
  }
  return {skirt:skirt.sort(),inlay:inlay.sort(),bands};
}

async function referenceGround(id) {
  const path=`public/assets/v9/catan/variants/models/${id}.glb`;
  const bytes=execFileSync('git',['show',`${reliefRevision}:${path}`],{cwd:fileURLToPath(root),maxBuffer:4_000_000});
  const {scene}=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const ground=scene.getObjectByName(id+'_ground');
  assert.ok(ground?.isMesh,id);
  return ground;
}

function lockedGround(source,high,lod) {
  const pad=.2675;
  const projection=([x,,z])=>Math.max(...normals.map(([nx,nz])=>nx*x+nz*z));
  const top=[];
  const {index}=source.geometry;
  for (let i=0;i<index.count;i+=3) {
    const triangle=[0,1,2].map(j=>posAt(source,index.getX(i+j)));
    if (triangle.every(([,y])=>y>=pad-1e-5))top.push(triangle);
  }
  const rim=Math.max(...top.map(triangle=>Math.max(...triangle.map(projection))));
  const peak=Math.max(...top.map(triangle=>Math.max(...triangle.map(([,y])=>y))));
  const locked=new Set();
  for (const triangle of top) {
    const touchesRelief=triangle.some(([,y])=>y>=pad+1e-7);
    for (const p of triangle) {
      const [x,y,z]=p,edge=projection(p);
      const flatLock=y<pad+1e-7&&(Math.hypot(x,z)<.4||edge>.74)&&(touchesRelief||edge>rim-1e-5);
      if (flatLock||y===peak) {
        locked.add(p.join(','));
      }
    }
  }
  assert.ok(locked.size>0,source.name);
  const reference=skirtTriangles(source);
  assert.equal(reference.inlay.length,0);
  const highSkirt=skirtTriangles(high),lodSkirt=skirtTriangles(lod);
  for(const {skirt,bands} of [highSkirt,lodSkirt]){
    assert.equal(skirt.length,reference.skirt.length,source.name);
    assert.ok(skirt.every((key,i)=>key===reference.skirt[i]),source.name+' changed base skirt triangles or normals');
    assert.deepEqual(bands,[12,12,12,12,12,12,12],source.name);
  }
  assert.ok(highSkirt.inlay.every((key,i)=>key===lodSkirt.inlay[i]),source.name+' changed inlay across tiers');
  for(const mesh of [high,lod]){
    const actual=new Map();
    const {position}=mesh.geometry.attributes;
    for(let i=0;i<position.count;i++){
      const point=posAt(mesh,i),[x,y,z]=point,key=[x,z].join(',');
      if(!actual.has(key))actual.set(key,new Set());
      actual.get(key).add(y);
      if(y>=pad-1e-5&&(projection(point)>.80||Math.hypot(x,z)<=.36))approx(y,pad);
    }
    for(const point of locked){
      const [x,y,z]=point.split(',').map(Number),levels=actual.get([x,z].join(','));
      // The export snaps flat points to the pad, within float32 tolerance.
      assert.ok(levels&&[...levels].some(level=>Math.abs(level-y)<1e-6),mesh.name+' displaced protected vertex '+point);
    }
  }
}

// Memoize repeat vertical samples in local space across the six rotations.
// All cache misses still use Three.js Mesh.raycast on the decoded triangles.
function cacheRays(meshes) {
  const restore=[];
  for (const mesh of meshes) {
    const memo=new Map(), raycast=mesh.raycast;
    restore.push(()=>{mesh.raycast=raycast;});
    mesh.raycast=(ray,hits)=>{
      const o=ray.ray.origin;
      const key=[o.x,o.y,o.z].join(',');
      if (!memo.has(key)) {
        const intersections=[];
        raycast.call(mesh,ray,intersections);
        memo.set(key,intersections.sort((a,b)=>a.distance-b.distance).slice(0,1));
      }
      hits.push(...memo.get(key));
    };
  }
  return ()=>restore.forEach(reset=>reset());
}

function sampleRing(source, lod) {
  const ray=new Raycaster(), down=new Vector3(0,-1,0);
  let maxDelta=0;
  for (const radius of [.40,.43,.47,.51,.54]) for (let i=0;i<72;i++) {
    const angle=(i+.37)*Math.PI/36;
    ray.set(new Vector3(radius*Math.cos(angle),2,radius*Math.sin(angle)),down);
    const groundHeight=mesh=>{
      const hit=ray.intersectObject(mesh,false)[0];
      assert.ok(hit,mesh.name+' hole in robber support annulus');
      return hit.point.y;
    };
    maxDelta=Math.max(maxDelta,Math.abs(groundHeight(source)-groundHeight(lod)));
  }
  return maxDelta;
}

// Also hold the pawn at the production X/Z and heading while switching tiers.
function fixedSupport(asset,pose,angle) {
  const local=([x,z],a)=>[x*Math.cos(a)+z*Math.sin(a),z*Math.cos(a)-x*Math.sin(a)];
  const ground=asset.meshes.filter(m=>m.name.endsWith('_ground'));
  const ray=new Raycaster(), down=new Vector3(0,-1,0);
  function height(x,z,meshes) {
    const [dx,dz]=local([x*ROBBER_SCALE,z*ROBBER_SCALE],pose.rotationY);
    const [lx,lz]=local([pose.x+dx,pose.z+dz],-angle);
    ray.set(new Vector3(lx,4,lz),down);
    const hit=ray.intersectObjects(meshes,false)[0];
    assert.ok(hit,'ground hole at pawn footprint');
    return hit.point.y;
  }
  const feet=[[-.055,-.025],[.055,-.025],[-.055,.07],[.055,.07],[0,.02]].map(([x,z])=>height(x,z,ground));
  const cover=[[-.195,.02],[-.08,-.051],[.083,.02],[-.08,.109],[0,.02]].map(([x,z])=>height(x,z,asset.meshes));
  const y=Math.max(...feet);
  return {y,spread:y-Math.min(...feet),obstruction:Math.max(0,Math.max(...cover)-y-.035)};
}

let maxSpread=0,maxRawObstruction=0,maxRingDelta=0,maxFootDelta=0,rotationChecks=0;
let runtimePoseChecks=0,pairedPoseChecks=0,maxRuntimeObstruction=0,maxRuntimeSpread=0;
const terrainRows=[],boardRows=[];
const terrainManifest=await manifest(terrain+'manifest.json');
assert.equal(terrainManifest.version,'v11');
assert.equal(terrainManifest.assets.length,17);
assert.deepEqual(Object.keys(ROBBER_SUPPORT).sort(),terrainManifest.assets.map(a=>a.id).sort());
await inventory(terrain+'models',terrainManifest.assets.map(a=>a.id+'.glb'));
await inventory(terrain+'lod',terrainManifest.assets.map(a=>a.id+'.glb'));
for (const a of terrainManifest.assets) {
  assert.equal(a.file,`models/${a.id}.glb`);
  assert.equal(a.lod.file,`lod/${a.id}.glb`);
  const high=await load(terrain+a.file,a),lod=await load(terrain+a.lod.file,a.lod);
  const lookup=(asset,role)=>asset.meshes.find(m=>m.name===a.id+'_'+role);
  const row={id:a.id.slice('catan_terrain_'.length),highTris:a.triangles,highBytes:high.bytes,
    lodTris:a.lod.triangles,lodBytes:lod.bytes};
  const resetRays=[];
  for (const [asset,record] of [[high,a],[lod,a.lod]]) {
    assert.equal(asset.meshes.length,2);
    const ground=lookup(asset,'ground'),deco=lookup(asset,'decoration');
    assert.ok(ground&&deco);
    assert.equal(ground.material,deco.material);
    for(const mesh of asset.meshes){
      assert.equal(mesh.material.name,terrainManifest.static_material);
      assert.equal(mesh.geometry.attributes.color,undefined);
    }
    const apothem=.985*Math.sqrt(3)/2;
    asset.box.min.toArray().forEach((v,i)=>approx(v,[-apothem,0,-.985][i]));
    approx(asset.box.max.x,apothem);approx(asset.box.max.z,.985);
    const {center,edge,corner,physicalCorner}=projectedClearance(deco);
    const physicalEdge=edge-(1-.985)*Math.sqrt(3)/2,cornerClearance=Math.min(corner,physicalCorner);
    assert.ok(center>=.355&&physicalEdge>=.105&&cornerClearance>=.255,a.id+' clearance');
    approx(center,record.validation.minimum_center_clearance);
    approx(physicalEdge,record.validation.minimum_edge_margin);
    approx(cornerClearance,record.validation.minimum_corner_clearance);
    assert.equal(triCount(ground),record.validation.ground_triangles);
    assert.equal(triCount(deco),record.validation.decorative_triangles_tested);
    assert.equal(record.validation.pass,true);
    assert.deepEqual(record.validation.violations,[]);
    assert.ok(record.validation.max_annulus_delta<=.015);
    resetRays.push(cacheRays(asset.meshes));
    for (let i=0;i<6;i++) {
      const pose=robberSupport(asset.scene,i*Math.PI/3),radius=Math.hypot(pose.x,pose.z);
      assert.ok(radius>=.40&&radius<=.54&&pose.y>.25&&pose.y<.60);
      assert.ok(pose.spread<.075&&pose.obstruction<.025,a.id+' raw robber '+JSON.stringify(pose));
      maxSpread=Math.max(maxSpread,pose.spread);
      maxRawObstruction=Math.max(maxRawObstruction,pose.obstruction);
      rotationChecks++;
    }
  }
  const highGround=lookup(high,'ground'),lodGround=lookup(lod,'ground');
  const reference=await referenceGround(a.id);
  lockedGround(reference,highGround,lodGround);
  maxRingDelta=Math.max(maxRingDelta,sampleRing(highGround,lodGround));
  const baked=ROBBER_SUPPORT[a.id];
  for (const [i,pose] of baked.poses.entries())for (const asset of [high,lod]) {
    const contact=fixedSupport(asset,pose,i*Math.PI/3);
    assert.ok(contact.spread<.075&&contact.obstruction<.025,a.id+' raw baked footprint '+JSON.stringify(contact));
    maxSpread=Math.max(maxSpread,contact.spread);
    maxRawObstruction=Math.max(maxRawObstruction,contact.obstruction);
  }
  resetRays.forEach(reset=>reset());
  assert.equal(baked.sha256,a.sha256);
  assert.equal(baked.lod.sha256,a.lod.sha256);
  assert.equal(baked.poses.length,6);
  assert.equal(baked.lod.poses.length,6);
  enhanceTerrainReadability(high.scene,a.resource,'high');
  enhanceTerrainReadability(lod.scene,a.resource,'lod');
  approx(extent(high.meshes,high.scene).max.y,a.validation.peak_after_readability);
  approx(extent(lod.meshes,lod.scene).max.y,a.lod.validation.peak_after_readability);
  const restoreRuntimeRays=cacheRays([...high.meshes,...lod.meshes]);
  for (let i=0;i<6;i++) {
    const angle=i*Math.PI/3;
    const pair=robberSupportPair(high.scene,lod.scene,angle);
    assert.deepEqual(pair.high,baked.poses[i]);
    assert.deepEqual(pair.lod,baked.lod.poses[i]);
    for(const key of ['x','z','rotationY'])assert.equal(pair.high[key],pair.lod[key],a.id);
    maxFootDelta=Math.max(maxFootDelta,Math.abs(pair.high.y-pair.lod.y));
    pairedPoseChecks++;
    for (const [asset,pose] of [[high,pair.high],[lod,pair.lod]]) {
      const contact=fixedSupport(asset,pose,angle),radius=Math.hypot(pose.x,pose.z);
      assert.ok(radius>=.43-1e-6&&radius<=.51+1e-6&&pose.y>=.25&&pose.y<=.60,a.id);
      approx(pose.y,contact.y+.008);
      approx(pose.spread,contact.spread);
      assert.equal(pose.obstruction,0,a.id);
      assert.equal(contact.obstruction,0,a.id);
      assert.ok(contact.spread<.075,a.id);
      maxRuntimeSpread=Math.max(maxRuntimeSpread,contact.spread);
      maxRuntimeObstruction=Math.max(maxRuntimeObstruction,contact.obstruction);
      runtimePoseChecks++;
    }
  }
  restoreRuntimeRays();
  terrainRows.push(row);
}
const terrainTotal={id:'TOTAL',...Object.fromEntries(Object.keys(terrainRows[0]).filter(k=>k!=='id').map(k=>[k,sum(terrainRows,k)]))};
assert.ok(maxRingDelta<=.015&&maxFootDelta<=.015);
assert.equal(pairedPoseChecks,102);
assert.equal(runtimePoseChecks,204);
console.table([...terrainRows,terrainTotal]);
for (const expansion of [false,true]) {
  const {tiles}=createBoard(()=>.41,expansion?{playerExpansion:'five-six-2025'}:{});
  const row={tiles:tiles.length};
  for (const key of ['highTris','lodTris'])row[key]=tiles.reduce((n,t)=>{
    const r={wood:'forest',brick:'clay'}[t.resource]||t.resource;
    return n+Math.max(...terrainRows.filter(a=>a.id.startsWith(r+'_')).map(a=>a[key]));
  },0);
  assert.ok(row.highTris<=(expansion?220_000:140_000));
  assert.ok(row.lodTris<=95_000);
  boardRows.push(row);
}
console.table(boardRows);
console.log({rotationChecks,maxSpread,maxRawObstruction,pairedPoseChecks,maxFootDelta,
  pairedRingSamples:terrainRows.length*360,maxRingDelta,runtimePoseChecks,maxRuntimeSpread,maxRuntimeObstruction});

const footprints={village_timber:[.33,.30],village_dormer:[.34,.31],
  city_citadel:[.46,.44],city_clockhall:[.46,.44],pier_detailed:[.42,.17]};
const buildingRows=[],architectureManifest=await manifest(architecture+'manifest.json');
assert.equal(architectureManifest.version,'v11');
assert.deepEqual(architectureManifest.assets.map(a=>a.id).sort(),Object.keys(footprints).sort());
await inventory(architecture+'models',Object.keys(footprints).map(id=>id+'.glb'));
for (const a of architectureManifest.assets) {
  assert.equal(a.file,`models/${a.id}.glb`);
  const {box,meshes,bytes}=await load(architecture+a.file,a),size=box.getSize(new Vector3());
  const [width,depth]=footprints[a.id];
  approx(size.x,width);approx(size.z,depth);
  approx(box.min.y,0);approx(box.min.x+box.max.x,0);approx(box.min.z+box.max.z,0);
  const staticMesh=meshes.find(m=>m.name===a.id+'_static');
  assert.equal(staticMesh?.material.name,terrainManifest.static_material);
  assert.equal(staticMesh.geometry.attributes.color,undefined);
  if (a.id==='pier_detailed') assert.equal(meshes.length,1);
  else {
    assert.equal(meshes.length,3);
    const owner=meshes.find(m=>m.name===a.id+'_owner'),windows=meshes.find(m=>m.name===a.id+'_windows');
    assert.equal(owner?.material.name,'OwnerTint');
    assert.equal(windows?.material.name,'WindowGlow');
    assert.ok(owner.material.isMeshPhysicalMaterial);
    approx(owner.material.clearcoat,.16);approx(owner.material.clearcoatRoughness,.24);
    assert.equal(owner.material.clearcoatNormalMap,owner.material.normalMap);
    for (const mesh of [owner,windows]) {
      assert.equal(mesh.material.vertexColors,false);
      assert.equal(mesh.geometry.attributes.color,undefined);
    }
  }
  buildingRows.push({id:a.id,footprint:`${width} × ${depth}`,height:Number(size.y.toFixed(6)),
    primitives:meshes.length,triangles:a.triangles,bytes});
}
const heights=prefix=>buildingRows.filter(row=>row.id.startsWith(prefix)).map(row=>row.height);
assert.ok(Math.min(...heights('city'))>=1.9*Math.max(...heights('village')));
const architectureBytes=sum(buildingRows,'bytes');
console.table(buildingRows);

const portIds=['port_any','port_wood','port_brick','port_sheep','port_wheat','port_ore','merchant_ship','windmill_blades'];
const portRows=[],portManifest=await manifest(ports+'manifest.json');
assert.equal(portManifest.version,'v11');
assert.deepEqual(portManifest.assets.map(a=>a.id).sort(),portIds.slice().sort());
await inventory(ports+'models',portIds.map(id=>id+'.glb'));
for (const a of portManifest.assets) {
  assert.equal(a.file,`models/${a.id}.glb`);
  const {box,meshes,bytes}=await load(ports+a.file,a);
  const windows=['port_any','merchant_ship'].includes(a.id)?1:0;
  assert.equal(meshes.length,1+windows);
  assert.equal(meshes.filter(m=>m.material.name==='WindowGlow').length,windows);
  const staticMesh=meshes.find(m=>m.name===a.id+'_static');
  assert.equal(staticMesh?.material.name,terrainManifest.static_material);
  assert.equal(staticMesh.geometry.attributes.color,undefined);
  assert.equal(staticMesh.material.emissive.getHex(),0);
  if(windows)assert.equal(meshes.find(m=>m.name===a.id+'_windows')?.material.name,'WindowGlow');
  if (a.id.startsWith('port_')) {
    const {x,z,height}=PORT_LANDMARK_BOUNDS;
    assert.ok(box.min.x> -x&&box.max.x<x&&box.min.z> -z&&box.max.z<z&&box.min.y>=0&&box.max.y<height,a.id);
    approx(box.min.y,0);
  }
  portRows.push({id:a.id,primitives:meshes.length,triangles:a.triangles,bytes,windows});
}
const portBytes=sum(portRows,'bytes');
console.table(portRows);

const pawn=await manifest(robber+'manifest.json');
assert.equal(pawn.version,'v11');
assert.equal(pawn.file,'hooded.glb');
await inventory(robber,['hooded.glb','manifest.json']);
const {box,meshes,bytes}=await load(robber+pawn.file,pawn);
const scaledHeight=box.getSize(new Vector3()).y*ROBBER_SCALE;
assert.equal(meshes.length,1);
assert.equal(pawn.triangles,2321);
assert.equal(meshes[0].geometry.attributes.color.normalized,true);
assert.equal(ROBBER_SCALE,1.28);
approx(box.min.y,0);
approx(scaledHeight,.664,.001);
assert.ok(scaledHeight>Math.max(...heights('village'))&&scaledHeight<Math.min(...heights('city')));

let centerClearance=Infinity,roadClearance=Infinity,clearancePoses=0;
for (const {poses} of Object.values(ROBBER_SUPPORT))for (const pose of poses) {
  const c=Math.cos(pose.rotationY),s=Math.sin(pose.rotationY);
  for(const mesh of meshes){
    const position=mesh.geometry.attributes.position,point=new Vector3();
    for(let i=0;i<position.count;i++){
      point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
      const x=pose.x+ROBBER_SCALE*(c*point.x+s*point.z),z=pose.z+ROBBER_SCALE*(c*point.z-s*point.x);
      centerClearance=Math.min(centerClearance,Math.hypot(x,z));
      for(const [nx,nz] of normals)roadClearance=Math.min(roadClearance,Math.sqrt(3)/2-nx*x-nz*z);
    }
  }
  clearancePoses++;
}
assert.equal(clearancePoses,102);
assert.ok(centerClearance>.34&&roadClearance>.14);
console.table([{id:pawn.id,triangles:pawn.triangles,bytes,scaledHeight,clearancePoses,centerClearance,roadClearance}]);
const summary=[
  {group:'Terrain High',models:17,triangles:terrainTotal.highTris,bytes:terrainTotal.highBytes,budget:budgets.high},
  {group:'Terrain LOD',models:17,triangles:terrainTotal.lodTris,bytes:terrainTotal.lodBytes,budget:budgets.lod},
  {group:'Architecture',models:buildingRows.length,triangles:sum(buildingRows,'triangles'),bytes:architectureBytes,budget:budgets.architecture},
  {group:'Ports / ship / blades',models:portRows.length,triangles:sum(portRows,'triangles'),bytes:portBytes,budget:budgets.ports},
  {group:'Robber',models:1,triangles:pawn.triangles,bytes,budget:budgets.robber},
];
const total={group:'TOTAL',models:sum(summary,'models'),triangles:sum(summary,'triangles'),bytes:sum(summary,'bytes'),budget:budgets.total};
assert.equal(total.models,48);
for(const {group,bytes,budget} of [...summary,total]){
  assert.ok(bytes<=budget,group+' exceeds its download budget');
}
const cached=await collectModelAssets(new URL('public/',root));
assert.equal(cached.length,48);
assert.ok(cached.every(asset=>asset.logical.startsWith('/assets/v11/')));
console.table([...summary,total]);
