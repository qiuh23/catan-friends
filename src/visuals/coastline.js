import {BufferGeometry,Color,Float32BufferAttribute} from 'three';

import {coastSpans} from './coast-spans.js';

// In the XZ plane, land is always on the left of an oriented segment.
// Each loop implicitly closes from its last vertex to its first.
export function extractCoastLoops(board){
  const next=new Map(),loops=[];
  for(const edge of board.edges.filter(e=>e.tiles.length===1)){
    const a=board.vertices[edge.a],b=board.vertices[edge.b],tile=board.tiles[edge.tiles[0]];
    if((b.x-a.x)*(tile.z-a.z)-(b.z-a.z)*(tile.x-a.x)>0)next.set(a,b);
    else next.set(b,a);
  }
  while(next.size){
    const start=next.keys().next().value,loop=[];
    let p=start;
    do{
      loop.push(p);
      const end=next.get(p);
      if(!end)throw new Error('Open coastline');
      next.delete(p);p=end;
    }while(p!==start);
    // Stable starting vertex also keeps the acceleration table valid if a
    // snapshot serializes the same boundary edges in another order.
    let first=0;
    for(let i=1;i<loop.length;i++)if(loop[i].id<loop[first].id)first=i;
    loops.push(loop.slice(first).concat(loop.slice(0,first)));
  }
  return loops;
}

function frames(loop){
  const edges=loop.map((p,i)=>{
    const b=loop[(i+1)%loop.length],dx=b.x-p.x,dz=b.z-p.z,length=Math.hypot(dx,dz);
    return {x:p.x,z:p.z,dx:dx/length,dz:dz/length,length,nx:dz/length,nz:-dx/length};
  });
  return edges.map((e,i)=>{
    const prev=edges[(i+edges.length-1)%edges.length];
    const divisor=1+prev.nx*e.nx+prev.nz*e.nz;
    return {...e,mx:(prev.nx+e.nx)/divisor,mz:(prev.nz+e.nz)/divisor,prev};
  });
}

const rings=[
  [-.040,.215,0xa89368],[.032,.168,0xe7d6a5],[.135,.095,0xd7bf88],
  [.240,.034,0x9c855b],[.385,-.038,0x63887f],
];
export function buildCoastlineGeometry(board){
  const positions=[],colors=[],indices=[],paints=rings.map(ring=>new Color(ring[2]));
  for(const loop of extractCoastLoops(board)){
    const samples=[];
    for(const e of frames(loop)){
      const {prev}=e;
      if(prev.dx*e.dz-prev.dz*e.dx>0){
        samples.push([e.x-.05*prev.dx,e.z-.05*prev.dz,prev.nx,prev.nz],
          [e.x+.05*e.dx,e.z+.05*e.dz,e.nx,e.nz]);
      }else samples.push([e.x,e.z,e.mx,e.mz]);
      for(const t of [.25,.5,.75])samples.push([e.x+e.dx*t*e.length,e.z+e.dz*t*e.length,e.nx,e.nz]);
    }
    const start=positions.length/3;
    for(const [x,z,nx,nz] of samples){
      const ripple=.008*Math.sin(7*x+2*z)+.006*Math.sin(9*z-3*x);
      for(let r=0;r<rings.length;r++){
        const [offset,y]=rings[r];
        positions.push(x+nx*(offset+ripple),y,z+nz*(offset+ripple));
        paints[r].toArray(colors,colors.length);
      }
    }
    for(let i=0;i<samples.length;i++)for(let j=0;j<rings.length-1;j++){
      const a=start+i*rings.length+j,b=start+(i+1)%samples.length*rings.length+j;
      indices.push(a,b,a+1,b,b+1,a+1);
    }
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  return geometry;
}

export const COAST_DISTANCE_RANGE=2;

function squaredDistance(e,x,z){
  const dx=x-e.x,dz=z-e.z,t=Math.min(e.length,Math.max(0,dx*e.dx+dz*e.dz));
  return (dx-t*e.dx)**2+(dz-t*e.dz)**2;
}

function writeVertex(bytes,k,dx,dz,sign){
  const d=sign*Math.sqrt(dx*dx+dz*dz),inv=d?127.5/d:0;
  bytes[k]=127.5+(d-.22)*(127.5/COAST_DISTANCE_RANGE);bytes[k+1]=(d-.22)*(255/.95);
  bytes[k+2]=127.5+dx*inv;bytes[k+3]=127.5+dz*inv;
}

function writeEdge(bytes,k,e,dx,dz){
  let nx=e.nx,nz=e.nz;
  const dist=dx*nx+dz*nz-.22,t=dx*e.dx+dz*e.dz,reach=Math.min(t,e.length-t);
  if(reach<.15){
    const corner=t<e.length*.5?e:e.end,blend=1-reach/.15;
    nx+=(corner.mx-nx)*blend;nz+=(corner.mz-nz)*blend;
    const length=Math.sqrt(nx*nx+nz*nz);nx/=length;nz/=length;
  }
  bytes[k]=127.5+dist*(127.5/COAST_DISTANCE_RANGE);bytes[k+1]=dist*(255/.95);
  bytes[k+2]=127.5+nx*127.5;bytes[k+3]=127.5+nz*127.5;
}

// A run is a row interval whose texels all have the same nearest geometric
// feature. Evaluate its exact signed distances at full resolution. No sampled
// distances or colors are stored in the small topology lookup.
function rasterSpans(data,edges,radius,plan){
  const spans=atob(plan.spans),normals=atob(plan.normals),pixels=new Uint32Array(data.buffer);
  const step=radius/64,start=-radius+step*.5;
  let run=0,gradient=0;
  for(let j=0;j<64;j++){
    const z=start+j*step,base=j*128,opposite=(127-j)*128;
    for(let i=0;i<64;){
      const feature=spans.charCodeAt(run++),end=i+spans.charCodeAt(run++),e=edges[feature>>1];
      const dz=z-e.z,vertex=feature&1,sign=e.prev.dx*e.dz-e.prev.dz*e.dx>0?1:-1;
      for(;i<end;i++){
        const dx=start+i*step-e.x;
        const dist=(vertex?sign*Math.sqrt(dx*dx+dz*dz):dx*e.nx+dz*e.nz)-.22;
        const red=Math.min(255,Math.max(0,Math.round(127.5+dist*(127.5/COAST_DISTANCE_RANGE))));
        const green=Math.min(255,Math.max(0,Math.round(dist*(255/.95))));
        const packed=red|(green<<8)|(normals.charCodeAt(gradient++)<<16)|(normals.charCodeAt(gradient++)<<24);
        pixels[base+i]=packed;pixels[base+127-i]=packed^0xff0000;
        pixels[opposite+i]=packed^0xff000000;pixels[opposite+127-i]=packed^0xffff0000;
      }
    }
  }
}

// For a different outline, center or scale, cull segments once per 8x8
// block. The half-diagonal bounds the variation of distance from its center.
function rasterContour(data,edges,center,radius,size){
  const bytes=new Uint8ClampedArray(data.buffer);
  const step=2*radius/size,x0=center[0]-radius+step*.5,z0=center[1]-radius+step*.5;
  const block=8,margin=block*step*Math.SQRT2;
  const distances=new Float64Array(edges.length),candidates=[];
  for(let row=0;row<size;row+=block)for(let col=0;col<size;col+=block){
    const cx=x0+(col+3.5)*step,cz=z0+(row+3.5)*step;
    let closest=Infinity;
    for(let i=0;i<edges.length;i++){
      distances[i]=squaredDistance(edges[i],cx,cz);closest=Math.min(closest,distances[i]);
    }
    const bound=(Math.sqrt(closest)+margin)**2;
    candidates.length=0;
    for(let i=0;i<edges.length;i++)if(distances[i]<=bound)candidates.push(edges[i]);
    for(let j=row;j<Math.min(size,row+block);j++)for(let i=col;i<Math.min(size,col+block);i++){
      const x=x0+i*step,z=z0+j*step;
      let nearest=candidates[0],best=Infinity;
      for(const e of candidates){
        const squared=squaredDistance(e,x,z);
        if(squared<best){best=squared;nearest=e;}
      }
      const t=(x-nearest.x)*nearest.dx+(z-nearest.z)*nearest.dz;
      const vertex=t<=0||t>=nearest.length;
      if(t>=nearest.length)nearest=nearest.end;
      const dx=x-nearest.x,dz=z-nearest.z,k=(j*size+i)*4;
      if(vertex)writeVertex(bytes,k,dx,dz,dx*nearest.mx+dz*nearest.mz<0?-1:1);
      else writeEdge(bytes,k,nearest,dx,dz);
    }
  }
}

export function buildCoastSdfTexture(THREE,board,{radius,size=128,center=[0,0]}){
  const edges=extractCoastLoops(board).flatMap(loop=>{
    const list=frames(loop);
    list.forEach((e,i)=>{e.end=list[(i+1)%list.length];});
    return list;
  });
  if(!edges.length)return null;
  const data=new Uint8Array(size*size*4),plan=coastSpans[edges.length];
  const regular=size===128&&plan&&Math.abs(plan.radius-radius)<1e-8&&center[0]===0&&center[1]===0&&
    edges.map(e=>Math.round(e.x*1e6)+','+Math.round(e.z*1e6)).join('/')===plan.contour;
  if(regular)rasterSpans(data,edges,radius,plan);
  else rasterContour(data,edges,center,radius,size);
  const texture=new THREE.DataTexture(data,size,size,THREE.RGBAFormat,THREE.UnsignedByteType);
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.wrapS=texture.wrapT=THREE.ClampToEdgeWrapping;texture.needsUpdate=true;
  return texture;
}
