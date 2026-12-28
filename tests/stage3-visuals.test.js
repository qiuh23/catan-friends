import test from 'node:test';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBoard} from '../shared/board.js';
import {BoardAssets,Batches,buildTerrain,clearLayer} from '../src/terrain.js';
import {addRoadNetwork} from '../src/pieces.js';
import {extractCoastLoops,buildCoastSdfTexture} from '../src/visuals/coastline.js';
import {TERRAIN_SURFACE} from '../src/visuals/terrain-readability.js';
import {enhanceTerrainSurface} from '../src/visuals/terrain-materials.js';
import {CachedModelLoader} from '../src/visuals/model-byte-cache.js';
import {BoardModels,ARCHITECTURE_URL,TERRAIN_URL,TERRAIN_LOD_URL} from '../src/visuals/board-models.js';
import {createBoardEnvironment} from '../src/visuals/board-environment.js';
import {createNightLights} from '../src/visuals/night-lights.js';
import {createRoadLights} from '../src/visuals/road-lights.js';
import {dayNightAt,GAME_DAY_MS,HOME_DAY_MS} from '../src/visuals/day-night.js';

const board=expanded=>createBoard(()=>.43,expanded?{playerExpansion:'five-six-2025'}:{});
const close=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} versus ${b}`);
// Select the shader's conditional branches without a WebGL context.
function shaderVariant(shader,defines={}){
  const active=[true],lines=[];
  for(const line of shader.split('\n')){
    const [directive,macro]=line.trim().split(/\s+/);
    if(directive==='#ifdef'||directive==='#ifndef'){
      const enabled=Object.hasOwn(defines,macro);
      active.push(active.at(-1)&&(directive==='#ifdef'?enabled:!enabled));
    }else if(directive==='#else'){
      const previous=active.pop();
      active.push(active.at(-1)&&!previous);
    }else if(directive==='#endif'){
      active.pop();
    }else if(active.at(-1))lines.push(line);
  }
  assert.equal(active.length,1);
  return lines.join('\n');
}

for(const expanded of [false,true]){
  const title=expanded?'30 tiles':'19 tiles';
  test(title+' has a watertight five-ring beach, outward winding and board-owned geometry',()=>{
    const b=board(expanded),before=JSON.stringify(b),[loop,...rest]=extractCoastLoops(b);
    assert.equal(rest.length,0);
    const coast=b.edges.filter(e=>e.tiles.length===1);
    assert.equal(loop.length,coast.length);assert.equal(new Set(loop).size,loop.length);
    loop.forEach((a,i)=>{
      const end=loop[(i+1)%loop.length];
      const edge=coast.find(e=>[e.a,e.b].includes(a.id)&&[e.a,e.b].includes(end.id));
      const tile=b.tiles[edge.tiles[0]];
      assert.ok((end.x-a.x)*(tile.z-a.z)-(end.z-a.z)*(tile.x-a.x)>0);
    });
    const assets=new BoardAssets(),layer=new THREE.Group();
    buildTerrain(b,assets,layer,{loadedPorts:true,loadedTiles:new Set(b.tiles.map(t=>t.id))});
    const shore=layer.getObjectByName('Coastline'),geo=shore.geometry,{position,color,normal}=geo.attributes;
    assert.ok(shore.receiveShadow&&!shore.castShadow&&shore.userData.ignoreOcclusion&&shore.userData.ownedGeometry);
    assert.equal(geo.groups.length,0);assert.equal(shore.material.vertexColors,true);
    close(shore.material.roughness,.88);assert.equal(shore.material.metalness,0);
    assert.deepEqual(new THREE.Raycaster().intersectObject(shore),[]);
    const uses=new Map(),a=new THREE.Vector3(),v=new THREE.Vector3(),c=new THREE.Vector3();
    for(let i=0;i<position.count;i++){
      const ring=i%5;
      close(position.getY(i),[.215,.168,.095,.034,-.038][ring]);
      assert.equal(new THREE.Color().fromBufferAttribute(color,i).getHex(),[0xa89368,0xe7d6a5,0xd7bf88,0x9c855b,0x63887f][ring]);
      close(a.fromBufferAttribute(normal,i).length(),1);
    }
    for(let i=0;i<geo.index.count;i+=3){
      const ids=[0,1,2].map(j=>geo.index.getX(i+j));
      [a,v,c].forEach((vec,j)=>vec.fromBufferAttribute(position,ids[j]));
      assert.ok(v.sub(a).cross(c.sub(a)).y>0);
      ids.forEach((id,j)=>{
        const pair=[id,ids[(j+1)%3]].sort((x,y)=>x-y).join(',');
        uses.set(pair,(uses.get(pair)??0)+1);
      });
    }
    for(const [key,n] of uses){
      const [i,j]=key.split(',').map(Number);
      assert.equal(n,i%5===j%5&&[0,4].includes(i%5)?1:2);
    }
    assert.equal(before,JSON.stringify(b));
    let releases=0;geo.addEventListener('dispose',()=>releases++);
    clearLayer(layer);clearLayer(layer);assert.equal(releases,1);assets.dispose();
  });

  test(title+' coast texture measures the real signed waterline and encodes seaward normals',()=>{
    const b=board(expanded),radius=expanded?Math.max(...b.tiles.map(t=>Math.hypot(t.x,t.z)+1.5)):5.8;
    const texture=buildCoastSdfTexture(THREE,b,{radius});
    assert.equal(texture.type,THREE.UnsignedByteType);assert.equal(texture.format,THREE.RGBAFormat);
    assert.equal(texture.magFilter,THREE.LinearFilter);assert.equal(texture.wrapS,THREE.ClampToEdgeWrapping);
    const {data,width,height}=texture.image;
    assert.equal(width,128);assert.equal(height,128);
    const channel=(x,z,k)=>{
      const at=v=>Math.max(0,Math.min(127,Math.floor((v/radius+1)*64)));
      return data[(at(z)*128+at(x))*4+k]/255;
    };
    assert.ok(channel(0,0,0)<.05);
    for(const edge of b.edges.filter(e=>e.tiles.length===1)){
      const a=b.vertices[edge.a],v=b.vertices[edge.b],tile=b.tiles[edge.tiles[0]];
      const x=(a.x+v.x)/2,z=(a.z+v.z)/2,len=Math.hypot(x-tile.x,z-tile.z);
      const nx=(x-tile.x)/len,nz=(z-tile.z)/len;
      for(const offset of [.02,.22,.46,.68]){
        const px=x+nx*offset,pz=z+nz*offset,dist=offset-.22;
        close((channel(px,pz,0)-.5)*4,dist,.085);
        close(channel(px,pz,1)*.95,Math.max(0,dist),.085);
        assert.ok((channel(px,pz,2)*2-1)*nx+(channel(px,pz,3)*2-1)*nz>.88);
      }
    }
    // A translated outline has the same field but bypasses the span lookup.
    const shifted=structuredClone(b);
    for(const p of [...shifted.vertices,...shifted.tiles]){p.x+=3;p.z-=1;}
    const reference=buildCoastSdfTexture(THREE,shifted,{radius,center:[3,-1]});
    for(let i=0;i<data.length;i+=4){
      assert.ok(Math.abs(data[i]-reference.image.data[i])<=1);
      assert.ok(Math.abs(data[i+1]-reference.image.data[i+1])<=1);
    }
    reference.dispose();texture.dispose();
  });
}

test('coastal paving steps face away from the incident tile, including the junction footings',()=>{
  const b=board(false),assets=new BoardAssets(),edge=b.edges.find(e=>e.tiles.length===1);
  const v=b.vertices[edge.a],adjacent=v.edges.map(id=>b.edges[id]).find(e=>e!==edge&&e.tiles.length===1);
  edge.owner=adjacent.owner='p0';
  const batch=new Batches(assets);addRoadNetwork(batch,b,()=>0xcc6655,{tagPieces:true});
  const steps=batch.entries.get('pieces:paving').items.filter(p=>p.y<.26);
  for(const e of [edge,adjacent]){
    const a=b.vertices[e.a],end=b.vertices[e.b],tile=b.tiles[e.tiles[0]];
    const x=(a.x+end.x)/2,z=(a.z+end.z)/2;
    const parts=steps.filter(p=>p.piece.kind==='road'&&p.piece.id===e.id);
    assert.equal(parts.length,2);
    for(const p of parts)assert.ok((p.x-x)*(x-tile.x)+(p.z-z)*(z-tile.z)>0);
  }
  assert.equal(steps.filter(p=>p.piece.kind==='junction').length,4);
  const inland=board(false);inland.edges.find(e=>e.tiles.length===2).owner='p0';
  const inlandBatch=new Batches(assets);addRoadNetwork(inlandBatch,inland,()=>0xcc6655);
  assert.ok(inlandBatch.entries.get('pieces:paving').items.every(p=>p.y>.26));
  assets.dispose();
});

test('junction skirts follow only the owner’s built coast branches and reach below the beach',()=>{
  const b=board(false),assets=new BoardAssets(),layer=new THREE.Group();
  const vertex=b.vertices.find(v=>v.edges.length===3&&v.edges.filter(id=>b.edges[id].tiles.length===1).length===2);
  const incident=vertex.edges.map(id=>b.edges[id]);
  const [linked,other]=incident.filter(edge=>edge.tiles.length===1);
  linked.owner=incident.find(edge=>edge.tiles.length===2).owner='p0';
  buildTerrain(b,assets,layer,{loadedPorts:true,loadedTiles:new Set(b.tiles.map(t=>t.id))});
  const coast=layer.getObjectByName('Coastline');
  const beach=new THREE.Mesh(coast.geometry,coast.material);
  const down=new THREE.Vector3(0,-1,0);
  for(const owner of [null,'p1','p0']){
    other.owner=owner;
    const batch=new Batches(assets);
    addRoadNetwork(batch,b,()=>0xcc6655,{tagPieces:true});
    const skirts=batch.entries.get('pieces:paving').items.filter(p=>p.color===0x817a69);
    const joined=skirts.filter(p=>p.piece.kind==='junction'&&p.piece.id===vertex.id);
    assert.equal(joined.length,owner==='p0'?2:1);
    for(const edge of [linked,other]){
      const end=b.vertices[edge.a===vertex.id?edge.b:edge.a],tile=b.tiles[edge.tiles[0]];
      const axis=new THREE.Vector3(end.x-vertex.x,0,end.z-vertex.z).normalize();
      const mid=new THREE.Vector3((vertex.x+end.x)/2,0,(vertex.z+end.z)/2);
      const outward=mid.clone().sub(new THREE.Vector3(tile.x,0,tile.z)).normalize();
      const footing=joined.find(p=>new THREE.Vector3(1,0,0).applyAxisAngle(new THREE.Vector3(0,1,0),p.rotation).dot(axis)>.99);
      assert.equal(Boolean(footing),edge.owner==='p0');
      if(!edge.owner)continue;
      const road=skirts.find(p=>p.piece.kind==='road'&&p.piece.id===edge.id);
      for(const part of [road,footing].filter(Boolean)){
        const y=part.y+part.sy*assets.geometries.paving.boundingBox.min.y;
        close(y,.070);
        const side=new THREE.Vector3(part.x,1,part.z).addScaledVector(outward,part.sz*.48);
        const hit=new THREE.Raycaster(side,down).intersectObject(beach)[0];
        assert.ok(hit&&hit.point.y>y+.015);
      }
    }
  }
  clearLayer(layer);assets.dispose();
});

test('resource PBR and linear contact AO are local, hue-preserving and idempotent',()=>{
  const specs={forest:[.84,0,.88,0,.74],clay:[.86,0,.90,0,.78],sheep:[.85,0,.92,0,.80],
    wheat:[.78,.02,.62,.04,.80],ore:[.68,.08,.48,.22,.76],desert:[.80,.02,.76,.03,.82]};
  for(const [resource,[gr,gm,dr,dm,floor]] of Object.entries(specs)){
    const scene=new THREE.Group(),source=new THREE.MeshStandardMaterial({vertexColors:true});
    function mesh(name,positions,normals){
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
      geometry.setAttribute('color',new THREE.Float32BufferAttribute(positions.map((_,i)=>[.32,.20,.12][i%3]),3));
      const part=new THREE.Mesh(geometry,source);part.name=resource+'_'+name;scene.add(part);return part;
    }
    const h=TERRAIN_SURFACE,ground=mesh('ground',[0,h,0,.8,h,0,0,0,0,.8,h,.8],[0,1,0,0,1,0,0,0,1,0,.5,.866]);
    const decor=mesh('decoration',[0,h,0,0,h+.3,0,0,h+.3,0,0,h+.3,0],[0,1,0,0,1,0,0,-1,0,0,-1,0]);
    decor.geometry.attributes.color.setXYZ(3,.78,.72,.61);
    const owned=enhanceTerrainSurface(scene,resource);
    assert.deepEqual(owned,[ground.material,decor.material]);assert.notEqual(owned[0],owned[1]);
    assert.deepEqual(owned.flatMap(m=>[m.roughness,m.metalness]),[gr,gm,dr,dm]);
    function factor(part,i,expected){
      const c=part.geometry.attributes.color;
      for(const [value,base] of [[c.getX(i),.32],[c.getY(i),.20],[c.getZ(i),.12]])close(value/base,expected);
    }
    factor(ground,0,.80);factor(ground,1,1);factor(ground,2,.82);
    assert.ok(ground.geometry.attributes.color.getX(3)<.32);
    factor(decor,0,floor);factor(decor,1,1);factor(decor,2,({forest:.85,clay:.86,ore:.86})[resource]??1);
    if(resource==='ore')close(decor.geometry.attributes.color.getX(3),.78);
    const before=ground.geometry.attributes.color.array.slice();
    assert.deepEqual(enhanceTerrainSurface(scene,resource),[]);
    assert.deepEqual(ground.geometry.attributes.color.array,before);
    for(const m of owned)m.dispose();ground.geometry.dispose();decor.geometry.dispose();source.dispose();
  }
});

test('world sun, moon, shadows and sea share direction while the camera orbits; freeze uses the scene clock',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),seaMesh=new THREE.Mesh(),renderer={shadowMap:{}};
  const env=createBoardEnvironment({scene,camera,seaMesh,renderer});
  const u=env.sea.material.uniforms,sky=env.sky.uniforms;
  assert.equal(renderer.toneMapping,THREE.AgXToneMapping);assert.equal(renderer.toneMappingExposure,1.04);
  assert.ok(env.sea.material.toneMapped);
  const shader=env.sea.material.fragmentShader;
  assert.match(shader,/#include <tonemapping_fragment>/);assert.match(shader,/#include <colorspace_fragment>/);
  assert.equal(shader.match(/texture2D\(/g).length,1);
  const orbit=env.sky.material.fragmentShader.split('if (uOrbit > .5)')[1];
  assert.doesNotMatch(orbit,/vSkyNdc/);assert.match(orbit,/length\(ray-solar\)/);assert.match(orbit,/length\(ray-lunar\)/);
  assert.equal(env.sky.getState().starMode,'physical');assert.equal(u.uHasCoast.value,0);
  env.sea.setCoastline({edges:[],vertices:[],tiles:[]});assert.equal(u.uHasCoast.value,0);
  env.setBoard(board(false),1);
  let freed=0;u.uCoast.value.addEventListener('dispose',()=>freed++);
  env.setBoard(board(true),1.2);assert.equal(freed,1);assert.equal(u.uHasCoast.value,1);
  for(const [time,body] of [[.14,'sun'],[.63,'moon']]){
    const state=env.setCycle(time*GAME_DAY_MS);
    const expected=new THREE.Vector3(...state[body].direction);
    close(expected.length(),1);assert.deepEqual(expected.toArray(),[state[body].x,state[body].y,state[body].z]);
    assert.ok(u.uLightDirection.value.distanceTo(expected)<1e-9);
    assert.ok(env.lighting.sun.position.clone().sub(env.lighting.sun.target.position).normalize().distanceTo(expected)<1e-9);
    assert.equal(sky.uOrbitSunOpacity.value,state.sun.opacity);assert.equal(sky.uOrbitMoonOpacity.value,state.moon.opacity);
    close(u.uTime.value,time*GAME_DAY_MS/1000);
    camera.position.set(-expected.x*8,4,-expected.z*8);camera.lookAt(0,0,0);env.sky.update({camera});
    close(env.sky.projectDirection(expected).x,0);
    camera.position.set(expected.z*8,4,-expected.x*8);camera.lookAt(0,0,0);env.sky.update({camera});
    assert.ok(!env.sky.projectDirection(expected).visible);
    assert.ok(u.uLightDirection.value.distanceTo(expected)<1e-9);
  }
  const frozen=u.uTime.value;
  for(const flags of [{lowPower:true},{reducedMotion:true},{paused:true}]){
    env.setQuality(flags);env.setCycle(153000);assert.equal(u.uTime.value,frozen);assert.equal(u.uMotion.value,0);
    assert.equal(env.update(.1),false);
  }
  env.setQuality({});env.setCycle(250000);assert.equal(u.uTime.value,250);assert.equal(u.uMotion.value,1);
  u.uCoast.value.addEventListener('dispose',()=>freed++);
  env.dispose();assert.equal(freed,2);seaMesh.material.dispose();seaMesh.geometry.dispose();
});

test('standard sea limits the swell, fine detail and coastal lights without changing cinematic',()=>{
  const scene=new THREE.Scene(),seaMesh=new THREE.Mesh(),renderer={shadowMap:{}};
  const env=createBoardEnvironment({scene,camera:new THREE.PerspectiveCamera(),renderer,seaMesh});
  const {material}=env.sea,variant=()=>shaderVariant(material.fragmentShader,material.defines);
  const cinematic=variant();
  assert.match(cinematic,/i<12/);assert.match(cinematic,/lampRange=2\.2/);
  assert.match(cinematic,/uNightLightCount>0/);assert.match(cinematic,/coast\.r<1\./);
  env.setQuality({quality:'standard'});
  const standard=variant();
  assert.equal(standard.match(/gerstner\(q,/g).length,2);
  assert.match(standard,/dist<1\.85 && footprint<\.095/);
  assert.match(standard,/fbm2\(turn/);assert.doesNotMatch(standard,/fbm\(turn/);
  assert.match(standard,/i<6/);assert.match(standard,/lampRange=1\.8/);
  env.setQuality({quality:'standard',paused:true});
  assert.doesNotMatch(variant(),/gerstner|fbm2|lanterns/);
  env.setQuality({quality:'smooth'});env.lighting.markDirty();
  assert.equal(renderer.shadowMap.needsUpdate,false);
  env.setQuality({quality:'cinematic'});assert.equal(variant(),cinematic);
  env.dispose();seaMesh.geometry.dispose();seaMesh.material.dispose();
});

test('frozen sea compiles out wave work and leaves only one static foam line',()=>{
  const scene=new THREE.Scene(),seaMesh=new THREE.Mesh();
  const env=createBoardEnvironment({scene,camera:new THREE.PerspectiveCamera(),renderer:{shadowMap:{}},seaMesh});
  const {material}=env.sea,{fragmentShader:shader,uniforms}=material,initial=material.version;
  const dynamic=shaderVariant(shader,material.defines);
  assert.match(dynamic,/1\.-clamp\(dot\(view,\s*n\),\s*0\.,\s*1\.\)/);
  const derivative=dynamic.indexOf('fwidth(dist)'),surface=dynamic.indexOf('if(vNormalY');
  assert.ok(derivative>=0&&derivative<surface);
  const beforeDerivative=dynamic.slice(0,derivative);
  assert.equal((beforeDerivative.match(/\{/g)||[]).length-(beforeDerivative.match(/\}/g)||[]).length,1);
  assert.equal(dynamic.match(/\bgerstner\(q,/g).length,4);
  assert.match(dynamic,/caustics/);assert.match(dynamic,/uNightLights\[12\]/);
  env.setCycle(2300);
  for(const quality of [{lowPower:true},{reducedMotion:true},{paused:true},{paused:true}]){
    env.setQuality(quality);
    assert.equal(material.defines.SEA_STATIC,1);assert.equal(material.version,initial+1);
    env.sea.setTime(10);env.setCycle(5600);
    assert.equal(uniforms.uTime.value,2.3);assert.equal(uniforms.uMotion.value,0);
  }
  const still=shaderVariant(shader,material.defines);
  assert.equal(still.match(/texture2D\(/g).length,1);
  assert.equal(still.match(/mix\(color,uFoam/g).length,1);
  assert.match(still,/mix\(uWetSand,uShallow/);assert.match(still,/mix\(color,uMid/);assert.match(still,/mix\(color,uDeep/);
  assert.doesNotMatch(still,/\b(sin|normalize|fwidth|uTime|uLightDirection|outward|glint|fresnel|crest1|fbm|gerstner|uNightLights|caustics)\b/);
  env.setQuality({});env.setQuality({});
  assert.equal(material.version,initial+2);assert.equal(material.defines.SEA_STATIC,undefined);
  env.setCycle(6400);assert.equal(uniforms.uTime.value,6.4);assert.equal(uniforms.uMotion.value,1);
  env.dispose();seaMesh.material.dispose();seaMesh.geometry.dispose();
});

test('each visible disc and the directional light coincide throughout dawn and dusk',()=>{
  const scene=new THREE.Scene(),seaMesh=new THREE.Mesh();
  const env=createBoardEnvironment({scene,camera:new THREE.PerspectiveCamera(),renderer:{shadowMap:{}},seaMesh});
  for(const horizon of [0,Math.PI,2*Math.PI]){
    for(const delta of [-.22,-.12,-.050001,-.049999,-.025,0,.025,.049999,.050001,.12,.22]){
      const t=((horizon+Math.asin(delta))/(2*Math.PI)-.08)*GAME_DAY_MS;
      const state=env.setCycle(t),theta=state.cycle*2*Math.PI,altitude=Math.sin(theta);
      const sun=new THREE.Vector3(-Math.cos(theta),altitude*.78,-.58).normalize();
      const moon=new THREE.Vector3(Math.cos(theta),-altitude*.78,-.58).normalize();
      close(new THREE.Vector3(...state.sun.direction).distanceTo(sun),0,1e-12);
      close(new THREE.Vector3(...state.moon.direction).distanceTo(moon),0,1e-12);
      const light=env.lighting.getLightingState().direction;
      const visible=altitude>.05?'sun':altitude<-.05?'moon':null;
      for(const [name,height] of [['sun',altitude],['moon',-altitude]]){
        const fade=THREE.MathUtils.clamp((height-.05)/.15,0,1);
        close(state[name].opacity,fade*fade*(3-2*fade),1e-12);
        assert.equal(state[name].opacity>0,name===visible);
      }
      if(visible){
        assert.deepEqual(state.direction,state[visible].direction);
        close(light.distanceTo(visible==='sun'?sun:moon),0,1e-12);
        close(env.sky.getLightingState().direction.distanceTo(light),0,1e-12);
        close(env.sea.material.uniforms.uLightDirection.value.distanceTo(light),0,1e-12);
      }else{
        assert.ok(light.y>0);
        if(delta===0)close(light.y,.05);
      }
    }
  }
  for(const period of [GAME_DAY_MS,HOME_DAY_MS]){
    let previous,maxStep=0;
    for(let t=0;t<=period;t+=33){
      const light=new THREE.Vector3(...dayNightAt(t,period).direction);
      close(light.length(),1);assert.ok(light.y>0);
      if(previous)maxStep=Math.max(maxStep,previous.angleTo(light));
      previous=light;
    }
    const limit=period===GAME_DAY_MS?.015:.085;
    assert.ok(maxStep<limit,`largest 33 ms step ${maxStep}`);
  }
  // C1 velocity continuity across all four dawn/dusk handoff endpoints (altitude = ±0.05).
  const eps=1e-6;
  for(const theta of [Math.asin(.05),Math.PI-Math.asin(.05),Math.PI+Math.asin(.05),2*Math.PI-Math.asin(.05)]){
    const base=(theta/(2*Math.PI)-.08)*GAME_DAY_MS,dt=eps*GAME_DAY_MS;
    const prev=new THREE.Vector3(...dayNightAt(base-dt).direction);
    const curr=new THREE.Vector3(...dayNightAt(base).direction);
    const next=new THREE.Vector3(...dayNightAt(base+dt).direction);
    const left=curr.clone().sub(prev).divideScalar(eps);
    const right=next.clone().sub(curr).divideScalar(eps);
    assert.ok(left.distanceTo(right)<1e-2,`C1 discontinuity at theta=${theta}: ${left.toArray()} vs ${right.toArray()}`);
  }
  env.dispose();seaMesh.material.dispose();seaMesh.geometry.dispose();
});

test('the pitched world sky follows camera pitch, yaw and HUD projection for both discs',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(34,1.5,.1,200),seaMesh=new THREE.Mesh();
  const renderer={shadowMap:{},getViewport:v=>v.set(0,0,1200,800)};
  const env=createBoardEnvironment({scene,camera,renderer,seaMesh});
  const {sky}=env,worldUp=new THREE.Vector3(0,1,0),rad=THREE.MathUtils.degToRad;
  assert.equal(sky.getProjectionState().horizonPitchOffset,34);
  assert.equal(sky.uniforms.uDiorama.value,0);
  assert.match(sky.material.fragmentShader,/uInverseProjection\*vec4\(vSkyNdc,1\.,1\.\)/);
  assert.match(shaderVariant(sky.material.fragmentShader),/atan\(ray.z,ray.x\)/);
  env.setQuality({lowPower:true});
  assert.equal(sky.material.defines.SKY_LOW_QUALITY,1);
  assert.doesNotMatch(shaderVariant(sky.material.fragmentShader,sky.material.defines),/atan\(ray.z,ray.x\)|asin\(clamp\(ray.y/);
  for(const [body,offset] of [['Sun',0],['Moon',Math.PI]]){
    env.setCycle(((offset+Math.asin(.060))/(2*Math.PI)-.08)*GAME_DAY_MS);
    const world=sky.uniforms['uOrbit'+body].value.clone();
    const heading=new THREE.Vector3(world.x,0,world.z).normalize();
    const aim=(pitch,yaw=0)=>{
      const front=heading.clone().applyAxisAngle(worldUp,rad(yaw));
      camera.position.copy(front).multiplyScalar(-Math.cos(rad(pitch))*10);
      camera.position.y=Math.sin(rad(pitch))*10;
      camera.lookAt(0,0,0);camera.updateMatrixWorld();
      sky.mesh.onBeforeRender(renderer,scene,camera);
    };
    const project=direction=>{
      const result=sky.projectDirection(direction);
      assert.equal(sky.uniforms.uInverseProjection.value.equals(camera.projectionMatrixInverse),true);
      const viewRay=new THREE.Vector4(result.x,result.y,1,1).applyMatrix4(sky.uniforms.uInverseProjection.value);
      const worldRay=new THREE.Vector3(viewRay.x,viewRay.y,viewRay.z).divideScalar(viewRay.w)
        .transformDirection(sky.uniforms.uCameraWorld.value);
      close(worldRay.distanceTo(direction),0,1e-9);
      return result;
    };
    camera.clearViewOffset();
    aim(26);const shallow=project(world),shallowHorizon=project(heading);
    aim(48);const steep=project(world),steepHorizon=project(heading);
    const elevation=Math.asin(world.y);
    close(shallow.y,Math.tan(elevation+rad(26-34))/Math.tan(rad(17)));
    close(steep.y,Math.tan(elevation+rad(48-34))/Math.tan(rad(17)));
    assert.ok(steepHorizon.y>shallowHorizon.y+.5);
    assert.ok(shallow.visible&&steep.visible);
    aim(26,-12);const west=project(world);
    aim(26,12);const east=project(world);
    assert.ok(west.x*east.x<0);close(west.x,-east.x);
    aim(26,180);assert.equal(sky.projectDirection(world).visible,false);
    aim(26);camera.setViewOffset(1440,920,155,130,1200,800);aim(26);
    const padded=project(world);
    assert.ok(Math.abs(padded.x-shallow.x)>.01&&Math.abs(padded.y-shallow.y)>.01);
    assert.deepEqual(sky.uniforms['uOrbit'+body].value.toArray(),world.toArray());
    close(env.lighting.getLightingState().direction.distanceTo(world),0,1e-12);
  }
  env.dispose();seaMesh.material.dispose();seaMesh.geometry.dispose();
});

test('late-loaded windows, road pools and every port lantern share dusk and night warmth',async()=>{
  class GlassLoader{async loadAsync(){
    const scene=new THREE.Group(),mat=new THREE.MeshStandardMaterial();mat.name='WindowGlow';
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(),mat));return {scene};
  }}
  const models=new BoardModels({Loader:GlassLoader}),scene=new THREE.Scene(),roads=createRoadLights(scene),ports=createNightLights(scene);
  const b=board(true);b.edges[0].owner='p0';roads.setBoard(b);ports.setBoard(b);
  const harbour=ports.group.children.filter(o=>o.isInstancedMesh),points=ports.group.children.filter(o=>o.isPointLight);
  assert.equal(harbour.length,3);assert.ok(harbour.every(m=>m.count===b.ports.length));assert.equal(points.length,2);
  models.setNight(0,{warmth:.52});
  const gltf=await models.load(ARCHITECTURE_URL+'village_timber.glb'),glass=gltf.scene.children[0].material;
  close(glass.emissiveIntensity,.52*3.6);
  for(const [cycle,amount,night] of [[.2,0,0],[.46,.52,0],[.72,1,1]]){
    const state=dayNightAt((cycle-.08)*GAME_DAY_MS);
    close(state.warmth,amount);close(state.night,night);
    for(const controller of [models,roads,ports])controller.setNight(state.night,{warmth:state.warmth});
    close(glass.emissiveIntensity,3.6*amount);close(harbour[1].material.emissiveIntensity,4*amount);
    close(roads.group.children[1].material.emissiveIntensity,3.8*amount);
    close(harbour[2].material.uniforms.uNight.value,amount);close(roads.group.children[2].material.uniforms.uNight.value,amount);
    close(glass.emissive.r,new THREE.Color('#ff9436').lerp(new THREE.Color('#ffad4d'),amount).r);
    for(const p of points)close(p.intensity,.12*amount);
  }
  ports.setNight(1,{lowPower:true});assert.ok(points.every(p=>!p.visible&&p.intensity===0));
  let released=0;glass.addEventListener('dispose',()=>released++);
  await models.dispose();assert.equal(released,1);roads.dispose();ports.dispose();assert.equal(scene.children.length,0);
});

test('both real terrain tiers preserve baked textures and release owned resources exactly once',async()=>{
  const originals=new Map(),clones=new Set(),textures=new Set();
  const slots=['map','normalMap','roughnessMap','metalnessMap','aoMap'];
  class AssetLoader extends CachedModelLoader{
    async loadAsync(url){
      const bytes=await readFile(new URL('../public'+url,import.meta.url));
      const gltf=await this.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
      gltf.scene.traverse(o=>{if(o.isMesh)originals.set(o,o.material);});
      return gltf;
    }
  }
  const models=new BoardModels({Loader:AssetLoader});
  for(const base of [TERRAIN_URL,TERRAIN_LOD_URL]){
    const {scene}=await models.load(base+'catan_terrain_ore_01.glb');
    scene.traverse(o=>{
      if(!o.isMesh)return;
      const original=originals.get(o),{material}=o;
      assert.ok(material.isMeshStandardMaterial&&material!==original);
      clones.add(material);
      close(material.roughness,1);close(material.metalness,1);close(material.aoMapIntensity,.85);
      for(const slot of slots){
        const texture=material[slot];
        assert.ok(texture?.isTexture);
        assert.equal(texture,original[slot]);
        textures.add(texture);
      }
    });
  }
  assert.equal(clones.size,4);
  assert.equal(textures.size,6);
  const disposals=new Map([...originals.values(),...clones,...textures].map(resource=>[resource,0]));
  for(const resource of disposals.keys())resource.addEventListener('dispose',()=>disposals.set(resource,disposals.get(resource)+1));
  await models.dispose();
  await models.dispose();
  for(const count of disposals.values())assert.equal(count,1);
});

test('the three AgX presets reach the specified sea, atmosphere and light endpoints',()=>{
  const scene=new THREE.Scene(),seaMesh=new THREE.Mesh(),renderer={shadowMap:{}};
  const env=createBoardEnvironment({scene,camera:new THREE.PerspectiveCamera(),seaMesh,renderer});
  const presets={
    day:['103e80 087ca8 38cbbc dbb36a f2f7f4 fff3da','3c86c4 d3eae9 6f9ea6 fff6e8','ffe2b6 dff0ff 6f8470',4.05,.68],
    dusk:['21375c 3c5d7e 5f8c96 8c735a f6d7bd ffbe7d','25335c d6825b 46566f ffd9a6','ffb36b 8ea9d8 54505c',2.35,.52],
    night:['0b1f3b 143459 1f546d 304352 8ab8d0 cfe4ff','051026 1b385e 0c2038 e2efff','aad0ff 5882ba 25384f',1.65,.46],
  };
  const colors=(uniforms,keys)=>keys.map(k=>uniforms[k].value.getHexString()).join(' ');
  for(const [phase,[water,air,lights,sun,fill]] of Object.entries(presets)){
    env.setEnvironment({phase});
    assert.equal(colors(env.sea.material.uniforms,['uDeep','uMid','uShallow','uWetSand','uFoam','uSpec']),water);
    assert.equal(colors(env.sky.uniforms,['uZenith','uHorizon','uNadir','uSourceColor']),air);
    const {sun:key,sky}=env.lighting;
    assert.equal([key.color,sky.color,sky.groundColor].map(c=>c.getHexString()).join(' '),lights);
    close(key.intensity,sun);close(sky.intensity,fill);
  }
  env.dispose();seaMesh.geometry.dispose();seaMesh.material.dispose();
});
