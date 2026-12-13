// Offline grouping only. Runtime uses small baked ranges, never mesh clustering.
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {readableHeight} from '../src/visuals/terrain-readability.js';

const root=new URL('../public/assets/v10/catan/variants/',import.meta.url);
const loader=configureGLTFLoader(new GLTFLoader());
const targets={forest:1.18,wheat:1.20,sheep:1.55,ore:1.50,clay:1.50,desert:1.30};
const normals=Array.from({length:6},(_,i)=>[Math.cos(i*Math.PI/3),Math.sin(i*Math.PI/3)]);
const corners=normals.map((_,i)=>[Math.cos((i+.5)*Math.PI/3),Math.sin((i+.5)*Math.PI/3)]);
const physicalCorners=corners.map(([x,z])=>[x*.985,z*.985]);

function triangleClearance(points,vx,vz){
  let minimum=Infinity,positive=true,negative=true;
  for(let i=0;i<3;i++){
    const [ax,az]=points[i],[bx,bz]=points[(i+1)%3],x=ax-vx,z=az-vz,dx=bx-ax,dz=bz-az;
    const cross=x*dz-z*dx;
    positive&&=cross>0;negative&&=cross<0;
    const t=Math.max(0,Math.min(1,-(x*dx+z*dz)/(dx*dx+dz*dz)||0));
    minimum=Math.min(minimum,Math.hypot(x+t*dx,z+t*dz));
  }
  return positive||negative?0:minimum;
}

function decorationGroups(position,index){
  const parent=Array.from({length:position.count},(_,i)=>i),seen=new Map();
  const root=i=>parent[i]===i?i:parent[i]=root(parent[i]);
  const union=(a,b)=>{parent[root(b)]=root(a);};
  for(let i=0;i<position.count;i++){
    const key=[position.getX(i),position.getY(i),position.getZ(i)].map(n=>Math.round(n*1e5)).join(',');
    if(seen.has(key))union(i,seen.get(key));else seen.set(key,i);
  }
  for(let i=0;i<index.length;i+=3){union(index[i],index[i+1]);union(index[i],index[i+2]);}
  const components=new Map();
  for(let i=0;i<position.count;i++){
    const r=root(i);
    if(!components.has(r))components.set(r,{ids:[],min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]});
    const component=components.get(r);
    component.ids.push(i);
    for(let axis=0;axis<3;axis++){
      const value=position.getComponent(i,axis);
      component.min[axis]=Math.min(component.min[axis],value);
      component.max[axis]=Math.max(component.max[axis],value);
    }
  }
  // Group overlapping parts of one tree, sheep or sheaf.
  const groups=[...components.values()];
  for(let changed=true;changed;){
    changed=false;
    outer:for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
      const a=groups[i],b=groups[j];
      if(!a.min.every((n,k)=>n<=b.max[k]+.012&&a.max[k]>=b.min[k]-.012))continue;
      a.ids.push(...b.ids);
      a.min=a.min.map((n,k)=>Math.min(n,b.min[k]));
      a.max=a.max.map((n,k)=>Math.max(n,b.max[k]));
      groups.splice(j,1);changed=true;break outer;
    }
  }
  return groups;
}

function bakeGroup(group,position,index,target){
  const cx=(group.min[0]+group.max[0])/2,cz=(group.min[2]+group.max[2])/2;
  const ids=new Set(group.ids),triangles=[];
  for(let i=0;i<index.length;i+=3)if(ids.has(index[i]))triangles.push([index[i],index[i+1],index[i+2]]);
  const point=(i,scale)=>[Math.fround(cx+(position.getX(i)-cx)*scale),Math.fround(cz+(position.getZ(i)-cz)*scale)];
  const points=scale=>triangles.map(triangle=>triangle.map(i=>point(i,scale)));
  const cornerClearance=(projected,vertices)=>{
    let minimum=Infinity;
    for(const triangle of projected)for(const [x,z]of vertices)minimum=Math.min(minimum,triangleClearance(triangle,x,z));
    return minimum;
  };
  const original=points(1);
  const cornerMargins=[corners,physicalCorners].map(vertices=>Math.min(.25,cornerClearance(original,vertices)));
  const safe=scale=>{
    for(const i of ids){
      const [x,z]=point(i,scale);
      if(normals.some(([nx,nz])=>x*nx+z*nz>.985*Math.sqrt(3)/2-.10))return false;
    }
    const projected=points(scale);
    if(projected.some(triangle=>triangleClearance(triangle,0,0)<.35))return false;
    return [corners,physicalCorners].every((vertices,i)=>cornerClearance(projected,vertices)>=cornerMargins[i]-1e-7);
  };
  if(!safe(1))throw new Error('Source decoration violates a protected lane');
  let low=1,high=target;
  for(let i=0;i<20;i++){
    const mid=(low+high)/2;
    if(safe(mid))low=mid;else high=mid;
  }
  const scale=Math.floor(low*10000)/10000,ranges=[];
  group.ids.sort((a,b)=>a-b);
  for(const id of group.ids){
    const last=ranges.at(-1);
    if(last&&last[1]===id)last[1]++;else ranges.push([id,id+1]);
  }
  return {center:[cx,cz],scale,ranges};
}

// Find the actual shaft/cap cluster before applying that tier's dilation.
function mappedAnchor(anchor,position,groups,resource){
  let best=Infinity,cluster;
  for(const group of groups)for(const [start,end]of group.ranges)for(let i=start;i<end;i++){
    const distance=Math.hypot(position.getX(i)-anchor.x,position.getY(i)-anchor.y,position.getZ(i)-anchor.z);
    if(distance<best){best=distance;cluster=group;}
  }
  if(best>.041)throw new Error('No matching shaft or chimney for '+resource);
  const {center:[x,z],scale}=cluster;
  return {...anchor,x:x+(anchor.x-x)*scale,y:readableHeight(anchor.y,resource),z:z+(anchor.z-z)*scale};
}

const result={},mills={},kilns={},buildings={};
const {assets}=JSON.parse(await readFile(new URL('manifest.json',root)));
const architecture=JSON.parse(await readFile(new URL('../../catan_architecture/manifest.json',root)));
for(const {id,anchors}of architecture.assets)if(anchors?.chimneys?.length)buildings[id]=anchors.chimneys[0];
for(const [dir,tier]of [['models','high'],['lod','lod']]){
  const folder=new URL(dir+'/',root);
  for(const file of (await readdir(folder)).filter(file=>file.endsWith('.glb'))){
    const bytes=await readFile(new URL(file,folder));
    const {scene}=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
    const mesh=scene.children.find(x=>x.name.endsWith('_decoration'));
    const {attributes:{position},index:{array:index}}=mesh.geometry;
    const resource=file.match(/catan_terrain_([a-z]+)_/)[1];
    const groups=decorationGroups(position,index).map(group=>bakeGroup(group,position,index,targets[resource]));
    if(resource==='wheat'||resource==='clay'){
      const id=file.slice(0,-4),{anchors}=assets.find(asset=>asset.id===id);
      const [anchor]=anchors.windmills??anchors.smoke;
      const table=resource==='wheat'?mills:kilns;
      (table[id]??={})[tier]=mappedAnchor(anchor,position,groups,resource);
    }
    (result[mesh.name]??=[]).push({tier,vertices:position.count,groups});
    console.log(tier,file,groups.map(group=>group.scale));
  }
}
await writeFile(new URL('../src/visuals/terrain-decoration-layout.js',import.meta.url),
  '// Generated from the High and LOD GLBs by bake-terrain-readability.mjs.\nexport const DECORATION_LAYOUT='+JSON.stringify(result)+';\n');
await writeFile(new URL('../src/visuals/v10-anchors.js',import.meta.url),
  '// Generated by bake-terrain-readability.mjs. Y-up local coordinates after readability mapping.\n'+
  Object.entries({WINDMILL_ANCHORS:mills,KILN_SMOKE_ANCHORS:kilns,BUILDING_SMOKE_ANCHORS:buildings})
    .map(([name,table])=>'export const '+name+'='+JSON.stringify(table)+';\n').join(''));
