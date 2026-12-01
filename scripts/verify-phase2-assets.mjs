// node scripts/verify-phase2-assets.mjs (offline; reads the approved Git baseline)
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {Box3, Raycaster, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {createBoard} from '../shared/board.js';
import {ROBBER_SCALE,robberSupport} from '../src/visuals/robber.js';
import {ROBBER_SUPPORT} from '../src/visuals/robber-support-data.js';
import {enhanceTerrainReadability} from '../src/visuals/terrain-readability.js';

const root = new URL('../', import.meta.url);
const terrain = 'public/assets/v9/catan/variants/';
const architecture = 'public/assets/v9/catan_architecture/';
const baseline = 'c1a8b46d1d5c16a41e5b1be3a8d655509a3d6575';
const extension = 'EXT_meshopt_compression';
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

async function load(path, record) {
  const bytes = record ? await readFile(new URL(path,root)) :
    execFileSync('git',['show',baseline+':'+path],{cwd:fileURLToPath(root),maxBuffer:4_000_000});
  const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const meshes = [];
  gltf.scene.traverse(node => { if (node.isMesh) meshes.push(node); });
  const box = extent(meshes,gltf.scene);
  if (record) {
    const doc = gltf.parser.json;
    assert.ok(doc.extensionsRequired.includes(extension),path);
    for (const view of doc.bufferViews) assert.ok(view.extensions?.[extension],path);
    assert.equal(record.compression,extension);
    assert.equal(record.bytes,bytes.length);
    assert.equal(record.sha256,createHash('sha256').update(bytes).digest('hex'));
    assert.equal(record.primitives,doc.meshes.flatMap(mesh=>mesh.primitives).length);
    assert.equal(record.triangles,meshes.reduce((n,m)=>n+triCount(m),0));
    assert.equal(meshes.length,record.primitives);
  }
  return {scene:gltf.scene,meshes,box,bytes:bytes.length};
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
        positive &&= cross>0;
        negative &&= cross<0;
        const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)||0));
        min=Math.min(min,Math.hypot(ax+t*dx-x,az+t*dz-z));
      }
      if (positive || negative) min=0;
      if (j===0) center=Math.min(center,min);
      else if (j<=6) corner=Math.min(corner,min);
      else physicalCorner=Math.min(physicalCorner,min);
    }
  }
  return {center,edge,corner,physicalCorner};
}

// Compare the oriented triangle multiset, including every normal, color and UV.
// GPU cache reindexing and cyclic rotations of a triangle do not affect it.
function triangleKeys(mesh, skirtOnly) {
  const {attributes,index}=mesh.geometry;
  const attrs=Object.entries(attributes).sort(([a],[b])=>a.localeCompare(b));
  const vertices=Array.from({length:attributes.position.count},(_,i)=>
    attrs.map(([key,a])=>key+'='+Array.from({length:a.itemSize},(_,k)=>a.getComponent(i,k)).join(',')).join('|'));
  const keys=[];
  for (let i=0;i<index.count;i+=3) {
    const ids=[0,1,2].map(k=>index.getX(i+k));
    if (skirtOnly && ids.every(id=>attributes.position.getY(id)>=.2665)) continue;
    const v=ids.map(id=>vertices[id]);
    keys.push([v.join('/'),[v[1],v[2],v[0]].join('/'),[v[2],v[0],v[1]].join('/')].sort()[0]);
  }
  return keys.sort();
}

function identicalMesh(a,b,skirtOnly=false) {
  const left=triangleKeys(a,skirtOnly), right=triangleKeys(b,skirtOnly);
  assert.equal(left.length,right.length,a.name);
  assert.ok(left.every((key,i)=>key===right[i]),'Changed triangle/corner attributes in '+a.name);
}

function lockedGround(source,lod) {
  const actual=new Set();
  const {position}=lod.geometry.attributes;
  for (let i=0;i<position.count;i++) actual.add(posAt(lod,i).join(','));
  let shoulders=0;
  for (let i=0;i<source.geometry.attributes.position.count;i++) {
    const point=posAt(source,i), [x,y,z]=point;
    const projection=Math.max(...normals.map(([a,b])=>a*x+b*z));
    if (y<.2665 || projection>.80 || Math.hypot(x,z)<=.36) assert.ok(actual.has(point.join(',')),source.name+' displaced lock');
    if (projection>.80 && y>=.2665) { approx(y,.2675); shoulders++; }
  }
  assert.ok(shoulders>0);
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

let maxSpread=0, maxRawObstruction=0, maxRingDelta=0, maxFootDelta=0, rotationChecks=0;
let runtimePoseChecks=0,maxRuntimeObstruction=0;
const terrainRows=[], boardRows=[];
for (const a of (await manifest(terrain+'manifest.json')).assets) {
  const original=await load(terrain+a.file);
  const high=await load(terrain+a.file,a), lod=await load(terrain+a.lod.file,a.lod);
  const lookup=(asset,role)=>asset.meshes.find(m=>m.name===a.id+'_'+role);
  const sourceGround=lookup(original,'ground'), sourceDeco=lookup(original,'decoration');
  const sourceClearance=projectedClearance(sourceDeco);
  const floor=Math.min(.25,sourceClearance.corner);
  const row={id:a.id.slice('catan_terrain_'.length),oldTris:triCount(sourceGround)+triCount(sourceDeco),
             oldBytes:original.bytes,highTris:a.triangles,highBytes:high.bytes,lodTris:a.lod.triangles,lodBytes:lod.bytes};
  const resetRays=[];
  for (const [asset,record] of [[high,a],[lod,a.lod]]) {
    assert.equal(asset.meshes.length,2);
    const ground=lookup(asset,'ground'), deco=lookup(asset,'decoration');
    assert.ok(ground && deco);
    assert.equal(ground.material,deco.material);
    for (const m of asset.meshes) {
      approx(m.material.roughness,.72);
      assert.ok(m.material.vertexColors && m.geometry.attributes.color);
    }
    for (const [i,v] of asset.box.min.toArray().entries()) {
      approx(v,[-.853035,0,-.985][i],1e-4);
      approx(v,record.bounds_min_xyz[i]);
    }
    approx(asset.box.max.x,.853035,1e-4); approx(asset.box.max.z,.985,1e-4);
    asset.box.max.toArray().forEach((v,i)=>approx(v,record.bounds_max_xyz[i]));
    const {center,edge,corner,physicalCorner}=projectedClearance(deco);
    assert.ok(edge-(1-.985)*Math.sqrt(3)/2>=.10 && physicalCorner>=Math.min(.25,sourceClearance.physicalCorner)-1e-7);
    assert.ok(center>=.35 && edge>=.10 && corner>=floor-1e-7,a.id+' clearance');
    approx(center,record.validation.minimum_center_clearance);
    approx(edge,record.validation.minimum_edge_margin);
    approx(corner,record.validation.minimum_corner_clearance);
    lockedGround(sourceGround,ground);
    if (asset===high) {
      identicalMesh(sourceGround,ground);
      identicalMesh(sourceDeco,deco);
    } else {
      if (['ore','clay','desert'].includes(a.resource)) identicalMesh(sourceDeco,deco);
      identicalMesh(sourceGround,ground,true);
      maxRingDelta=Math.max(maxRingDelta,sampleRing(sourceGround,ground));
      row.ground=triCount(ground); row.decor=triCount(deco);
    }
    resetRays.push(cacheRays(asset.meshes));
    for (let i=0;i<6;i++) {
      const pose=robberSupport(asset.scene,i*Math.PI/3), radius=Math.hypot(pose.x,pose.z);
      assert.ok(radius>=.40 && radius<=.54 && pose.y>.25 && pose.y<.60);
      assert.ok(pose.spread<.075 && pose.obstruction<.025,a.id+' robber '+JSON.stringify(pose));
      maxSpread=Math.max(maxSpread,pose.spread); maxRawObstruction=Math.max(maxRawObstruction,pose.obstruction);
      rotationChecks++;
    }
  }
  for (const [i,pose] of ROBBER_SUPPORT[a.id].poses.entries()) {
    const [h,l]=[high,lod].map(asset=>fixedSupport(asset,pose,i*Math.PI/3));
    for (const contact of [h,l]) {
      assert.ok(contact.spread<.075 && contact.obstruction<.025,a.id+' baked footprint '+JSON.stringify(contact));
      maxSpread=Math.max(maxSpread,contact.spread);
      maxRawObstruction=Math.max(maxRawObstruction,contact.obstruction);
    }
    maxFootDelta=Math.max(maxFootDelta,Math.abs(h.y-l.y));
  }
  resetRays.forEach(reset=>reset());
  for (const [asset,tier,record] of [[high,'high',ROBBER_SUPPORT[a.id]],[lod,'lod',ROBBER_SUPPORT[a.id].lod]]) {
    enhanceTerrainReadability(asset.scene,a.resource,tier);
    for (const [i,pose] of record.poses.entries()) {
      const contact=fixedSupport(asset,pose,i*Math.PI/3);
      approx(pose.y,contact.y+.008);
      assert.ok(contact.obstruction<1e-6,`${tier} ${a.id} rotation ${i} obstruction ${contact.obstruction}`);
      maxRuntimeObstruction=Math.max(maxRuntimeObstruction,contact.obstruction);
      runtimePoseChecks++;
    }
  }
  terrainRows.push(row);
}
console.table([...terrainRows,{id:'TOTAL',...Object.fromEntries(Object.keys(terrainRows[0]).filter(k=>k!=='id').map(k=>[k,sum(terrainRows,k)]))}]);
assert.ok(sum(terrainRows,'lodBytes')<=2_500_000 && sum(terrainRows,'highBytes')<=5_000_000);
for (const expansion of [false,true]) {
  const {tiles}=createBoard(()=>.41, expansion?{playerExpansion:'five-six-2025'}:{});
  const row={tiles:tiles.length};
  for (const key of ['oldTris','highTris','lodTris']) row[key]=tiles.reduce((n,t)=>{
    const r={wood:'forest',brick:'clay'}[t.resource] || t.resource;
    return n+Math.max(...terrainRows.filter(a=>a.id.startsWith(r+'_')).map(a=>a[key]));
  },0);
  row.saved=(100*(1-row.lodTris/row.oldTris)).toFixed(2)+'%';
  assert.ok(row.lodTris<=(expansion?150000:100000));
  assert.ok(row.lodTris<=.36*row.oldTris);
  boardRows.push(row);
}
console.table(boardRows);
console.log({rotationChecks,maxSpread,maxRawObstruction,fixedPoseChecks:terrainRows.length*12,maxFootDelta,
  pairedRingSamples:terrainRows.length*360,maxRingDelta,runtimePoseChecks,maxRuntimeObstruction});

const buildingRows=[];
for (const a of (await manifest('docs/visuals/architecture-source-manifest.json')).assets) {
  if (!a.compression) continue;
  const old=await load(architecture+a.file), asset=await load(architecture+a.file,a);
  const size=asset.box.getSize(new Vector3()), before=old.box.getSize(new Vector3());
  size.toArray().forEach((v,i)=>approx(v,a.dimensions_xyz[i]));
  approx(asset.box.min.y,0,1e-5);
  approx(asset.box.min.x+asset.box.max.x,0); approx(asset.box.min.z+asset.box.max.z,0);
  let matches=0;
  if (a.id==='pier_detailed') identicalMesh(old.meshes[0],asset.meshes[0]);
  else {
    const stone=asset.meshes.find(m=>m.name===a.id+'_static'),roof=asset.meshes.find(m=>m.name===a.id+'_owner');
    assert.equal(asset.meshes.length,2);
    assert.equal(roof.material.name,'OwnerTint'); assert.equal(stone.material.name,'Catan_Palette');
    assert.ok(!roof.material.vertexColors && !roof.geometry.attributes.color && stone.material.vertexColors);
    approx(roof.material.roughness,.62); approx(roof.material.metalness,.02);
    approx(stone.material.roughness,.72); approx(stone.material.metalness,0);
    const c=stone.geometry.attributes.color;
    for (let i=0;i<c.count;i++) {
      if (Math.abs(c.getX(i)-.019)<.004 && Math.abs(c.getY(i)-.058)<.004 && Math.abs(c.getZ(i)-.068)<.004) {
        approx(c.getX(i),.019); approx(c.getY(i),.058); approx(c.getZ(i),.068);
        matches++;
      }
    }
    assert.ok(matches>0,a.id);
    const [w,d,low,high,minTri,maxTri]={
      village_timber:[.33,.30,.37,.39,400,900],village_dormer:[.34,.31,.37,.39,500,1000],
      city_citadel:[.46,.44,.78,.80,900,1600],city_clockhall:[.46,.44,.80,.82,1000,1700]
    }[a.id];
    approx(size.x,w); approx(size.z,d);
    assert.ok(size.y>=low && size.y<=high && a.triangles>=minTri && a.triangles<=maxTri);
  }
  const footprint=v=>[v.x,v.z].map(x=>x.toFixed(3)).join(' × ');
  buildingRows.push({id:a.id,oldFoot:footprint(before),foot:footprint(size),oldHeight:before.y.toFixed(4),
    height:size.y.toFixed(4),oldTris:old.meshes.reduce((n,m)=>n+triCount(m),0),tris:a.triangles,
    oldBytes:old.bytes,bytes:asset.bytes,windowVertices:matches});
}
assert.equal(terrainRows.length,17); assert.equal(buildingRows.length,5);
console.table(buildingRows);
