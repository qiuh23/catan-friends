import * as THREE from 'three';
import {CachedModelLoader} from './model-byte-cache.js';
import {createAssetLibrary, createInstancedParts} from './vendor/asset-library.mjs';
import {deriveTerrainAppearanceSeed, groupTerrainVariants, hashAppearance} from './vendor/terrain-variants.mjs';
import {ROBBER_SUPPORT} from './robber-support-data.js';
import {ROBBER_URL, ROBBER_SCALE, ROBBER_HIGHLIGHT, robberSupport, createRobberOutline, positionRobberHighlight} from './robber.js';
import {enhanceTerrainReadability,alignTerrainPalette} from './terrain-readability.js';
import {enhanceTerrainSurface} from './terrain-materials.js';
import {portGeometry} from '../ports.js';
import {PortLandmarks,PORT_LANDMARK_Y} from './port-landmarks.js';

const duskGlass=new THREE.Color('#ff9436'),nightGlass=new THREE.Color('#ffad4d');
function warmGlass(material,w){
  material.emissive.copy(duskGlass).lerp(nightGlass,w);
  material.emissiveIntensity=w*3.6;
}

export const TERRAIN_URL='/assets/v11/catan/variants/models/';
export const TERRAIN_LOD_URL='/assets/v11/catan/variants/lod/';
export const ARCHITECTURE_URL='/assets/v11/catan_architecture/models/';
export const PIER_URL=ARCHITECTURE_URL+'pier_detailed.glb';
export const PORTS_URL='/assets/v11/catan_ports/models/';
export const PORT_LANDMARK_URL=resource=>PORTS_URL+'port_'+resource+'.glb';
export const MERCHANT_SHIP_URL=PORTS_URL+'merchant_ship.glb';
export const WINDMILL_BLADES_URL=PORTS_URL+'windmill_blades.glb';
export function buildingAsset(vertex) {
  const variant=hashAppearance(vertex.id)%2;
  return vertex.level===2?['city_citadel','city_clockhall'][variant]:['village_timber','village_dormer'][variant];
}
export function instanceMatrix({x=0,y=0,z=0,rotationY=0,scaleX=1,scaleY=1,scaleZ=1}) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),rotationY),new THREE.Vector3(scaleX,scaleY,scaleZ));
}

function estimateTerrainBytes(scene) {
  const textures=new Set(),buffers=new Set();
  scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const {attributes,index}=mesh.geometry;
    for(const attribute of Object.values(attributes))buffers.add(attribute.data??attribute);
    if(index)buffers.add(index);
    for(const material of [mesh.material].flat()){
      for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
    }
  });
  let bytes=0;
  for(const buffer of buffers)bytes+=buffer.array?.byteLength??0;
  for(const texture of textures){
    const {width,height}=texture.image??{};
    if(width>1&&height>1)bytes+=Math.ceil(width*height*4*4/3);
    // The Node loader uses 1x1 placeholders for the three baked PBR maps.
    else if(texture.userData?.nodeStub)bytes+=Math.ceil(2_500_000/3);
  }
  return bytes;
}

// Each Board owns a URL cache. A disposed board never frees another board's
// geometry, and pending loads are released after they settle.
export class BoardModels {
  constructor({Loader=CachedModelLoader,terrainTier='high',maxAnisotropy=1,
    highTerrainMaxBytes=24*1024*1024,highTerrainIdleMs=45_000,now=()=>Date.now()}={}) {
    this.anisotropy=Math.min(8,Math.max(1,maxAnisotropy));
    this.library=createAssetLibrary({GLTFLoader:Loader});
    this.nightUniform={value:0};this.windowMaterials=new Map();this.terrainMaterials=new Set();this.warmth=0;this.robberMaterials=new Set();this.robberPlacements=new Map();
    this.terrainMaterialsByUrl=new Map();
    this.robberOutlineCache={geometries:new Map(),material:null};
    this.ready=new Map();this.requests=new Map();this.failed=new Set();this.layers=new Map();this.disposed=false;
    this.pending=[];this.active=0;
    this.highTerrainCache=new Map();this.highTerrainEvictionTimer=null;
    this.highTerrainMaxBytes=highTerrainMaxBytes;this.highTerrainIdleMs=highTerrainIdleMs;this.now=now;
    this.setTerrainTier(terrainTier);
    this.robberTransform=new THREE.Object3D();this.robberPartMatrix=new THREE.Matrix4();
  }
  load(url,{deferHighTerrainBudget=false}={}) {
    if(this.disposed)return Promise.reject(new Error('Board models disposed'));
    const high=url.startsWith(TERRAIN_URL);
    if(high&&this.touchHighTerrain(url))this.scheduleHighTerrainEviction();
    if(!this.requests.has(url))this.requests.set(url,new Promise((resolve,reject)=>{this.pending.push({url,resolve,reject});this.pump();}).then(gltf=>{
      if(!this.disposed){
        if(high||url.startsWith(TERRAIN_LOD_URL)){
          const resource=url.match(/catan_terrain_([a-z]+)_/)?.[1];
          alignTerrainPalette(gltf.scene,resource);
          enhanceTerrainReadability(gltf.scene,resource,high?'high':'lod');
          const materials=enhanceTerrainSurface(gltf.scene,resource);
          for(const material of materials)this.terrainMaterials.add(material);
          if(materials.length)this.terrainMaterialsByUrl.set(url,new Set(materials));
        }
        if((url.startsWith(ARCHITECTURE_URL)&&url!==PIER_URL)||url===PORT_LANDMARK_URL('any')||url===MERCHANT_SHIP_URL)gltf.scene.traverse(object=>{
          const original=object.material;
          if(!object.isMesh||original?.name!=='WindowGlow')return;
          if(!this.windowMaterials.has(original)){
            const material=original.clone();
            material.roughness=.24;material.metalness=.12;
            warmGlass(material,this.warmth);
            this.windowMaterials.set(original,material);
          }
          object.material=this.windowMaterials.get(original);
        });
        if(url===ROBBER_URL)gltf.scene.traverse(object=>{
          if(!object.isMesh)return;
          const material=object.material.clone();
          material.emissive.set(0x544531);material.emissiveIntensity=.38;
          material.onBeforeCompile=shader=>{
            shader.uniforms.uRobberNight=this.nightUniform;
            shader.fragmentShader='uniform float uRobberNight;\n'+shader.fragmentShader;
            shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
              float robberRim=pow(1.-abs(dot(normalize(normal),normalize(vViewPosition))),${ROBBER_HIGHLIGHT.rimPower}.);
              totalEmissiveRadiance+=vec3(1.,.69,.30)*robberRim*(${ROBBER_HIGHLIGHT.dayRim}+${ROBBER_HIGHLIGHT.nightRim-ROBBER_HIGHLIGHT.dayRim}*uRobberNight);`);
          };
          material.customProgramCacheKey=()=> 'catan-robber-rim-v3';
          object.material=material;this.robberMaterials.add(material);
        });
        gltf.scene.traverse(object=>{
          if(!object.isMesh)return;
          for(const material of [object.material].flat()){
            for(const tex of Object.values(material))if(tex?.isTexture)tex.anisotropy=this.anisotropy;
          }
        });
        this.ready.set(url,gltf.scene);
        if(high){
          this.touchHighTerrain(url,estimateTerrainBytes(gltf.scene));
          if(deferHighTerrainBudget&&this.terrainTier==='high')this.scheduleHighTerrainEviction();
          else this.evictHighTerrain();
        }
      }
      return gltf;
    }).catch(error=>{if(!this.disposed&&!error.cancelled)this.failed.add(url);throw error;}));
    return this.requests.get(url);
  }
  setNight(value,{warmth=value}={}){
    this.nightUniform.value=value;
    this.warmth=THREE.MathUtils.clamp(warmth,0,1);
    for(const material of this.windowMaterials.values())warmGlass(material,this.warmth);
  }
  setTerrainTier(tier){
    this.terrainTier=tier==='lod'?'lod':'high';
    if(this.terrainTier==='lod')this.scheduleHighTerrainEviction();
  }
  touchHighTerrain(url,bytes=this.highTerrainCache.get(url)?.bytes){
    if(bytes===undefined)return false;
    this.highTerrainCache.delete(url);
    this.highTerrainCache.set(url,{lastUsed:this.now(),bytes});
    return true;
  }
  isUrlInUse(url){
    for(const handles of this.layers.values())if(handles.some(handle=>handle.url===url))return true;
    return false;
  }
  #evictHighTerrainUrl(url){
    this.library.evict(url);
    for(const material of this.terrainMaterialsByUrl.get(url)??[]){
      material.dispose();
      this.terrainMaterials.delete(material);
    }
    this.terrainMaterialsByUrl.delete(url);
    this.ready.delete(url);this.requests.delete(url);this.failed.delete(url);this.highTerrainCache.delete(url);
    for(const key of this.robberPlacements.keys())if(JSON.parse(key)[0]===url)this.robberPlacements.delete(key);
  }
  evictHighTerrain({force=false}={}){
    if(this.disposed)return;
    const now=this.now();
    let bytes=0;
    for(const [url,entry] of this.highTerrainCache){
      if((force||now-entry.lastUsed>=this.highTerrainIdleMs)&&!this.isUrlInUse(url))this.#evictHighTerrainUrl(url);
      else bytes+=entry.bytes;
    }
    for(const [url,entry] of this.highTerrainCache){
      if(bytes<=this.highTerrainMaxBytes)break;
      if(this.isUrlInUse(url))continue;
      this.#evictHighTerrainUrl(url);
      bytes-=entry.bytes;
    }
    this.scheduleHighTerrainEviction();
  }
  scheduleHighTerrainEviction(){
    clearTimeout(this.highTerrainEvictionTimer);
    this.highTerrainEvictionTimer=null;
    if(this.disposed)return;
    let earliestLastUsed=Infinity;
    for(const [url,entry] of this.highTerrainCache){
      if(!this.isUrlInUse(url))earliestLastUsed=Math.min(earliestLastUsed,entry.lastUsed);
    }
    if(earliestLastUsed===Infinity)return;
    const delay=Math.max(0,this.highTerrainIdleMs-(this.now()-earliestLastUsed));
    if(!Number.isFinite(delay))return;
    this.highTerrainEvictionTimer=setTimeout(()=>{
      this.highTerrainEvictionTimer=null;
      this.evictHighTerrain();
    },delay);
    this.highTerrainEvictionTimer.unref?.();
  }
  highTerrainStats(){
    let bytes=0;
    for(const entry of this.highTerrainCache.values())bytes+=entry.bytes;
    return {count:this.highTerrainCache.size,bytes,maxBytes:this.highTerrainMaxBytes,
      idleMs:this.highTerrainIdleMs,urls:[...this.highTerrainCache.keys()]};
  }
  terrainBaseURL(tier=this.terrainTier){return tier==='lod'?TERRAIN_LOD_URL:TERRAIN_URL;}
  choices(board,tier=this.terrainTier) {
    return groupTerrainVariants(board.tiles,{seed:deriveTerrainAppearanceSeed(board),baseURL:this.terrainBaseURL(tier)});
  }
  pump() {
    while(!this.disposed&&this.active<4&&this.pending.length){
      const task=this.pending.shift();this.active++;
      this.library.load(task.url).then(task.resolve,task.reject).finally(()=>{this.active--;this.pump();});
    }
  }
  prioritize(urls) {
    const ranks=new Map(urls.map((url,index)=>[url,index])),keep=[];
    for(const task of this.pending){
      if(ranks.has(task.url))keep.push(task);
      else {this.requests.delete(task.url);const error=new Error('Model no longer needed by this board');error.cancelled=true;task.reject(error);}
    }
    this.pending=keep.sort((a,b)=>ranks.get(a.url)-ranks.get(b.url));
  }
  required(board,{vertices=board.vertices.filter(v=>v.owner),robber=false,homeDemo=null}={}) {
    // Most-used visible terrain first. Unbuilt cities and alternate building
    // variants must not compete with the island's first network/decode slots.
    const groups=this.choices(board).sort((a,b)=>b.instances.length-a.instances.length);
    const urls=groups.map(g=>g.url);
    if(board.ports.length)urls.push(PIER_URL,...board.ports.map(p=>PORT_LANDMARK_URL(p.resource)));
    if(homeDemo)vertices=homeDemo.buildings.flatMap(({vertex,upgradeAt})=>{
      const v=board.vertices[vertex];return upgradeAt===undefined?[{...v,level:1}]:[{...v,level:1},{...v,level:2}];
    });
    for(const vertex of vertices)urls.push(`${ARCHITECTURE_URL}${buildingAsset(vertex)}.glb`);
    if(robber)urls.push(ROBBER_URL);
    if(groups.some(g=>g.resource==='wheat'))urls.push(WINDMILL_BLADES_URL);
    if(board.tiles?.length)urls.push(MERCHANT_SHIP_URL);
    return [...new Set(urls)];
  }
  async prepare(board,{onAsset=()=>{},...options}={}) {
    const urls=this.required(board,options);this.prioritize(urls);
    // Give both the progressive board and callers of terrain() time to attach
    // the batch before trimming its unused assets.
    const requests=urls.map(url=>this.load(url,{deferHighTerrainBudget:true}).then(
      value=>{if(!this.disposed)onAsset(url,true);return value;},
      error=>{if(!this.disposed)onAsset(url,false);throw error;}
    ));
    this.prioritize(urls);const results=await Promise.allSettled(requests);
    return {requested:urls.length,loaded:results.filter(r=>r.status==='fulfilled').length,failed:urls.filter((_,i)=>results[i].status==='rejected')};
  }
  retryFailed(){for(const url of this.failed)this.requests.delete(url);this.failed.clear();}
  releaseLayer(layer) {
    const handles=this.layers.get(layer)||[];
    for(const handle of handles)handle.dispose();
    this.layers.delete(layer);
    if(this.disposed)return;
    const highUrls=new Set(handles.map(handle=>handle.url).filter(url=>url?.startsWith(TERRAIN_URL)));
    if(highUrls.size){
      // Start the idle grace period when the last layer stops using the asset.
      for(const url of highUrls)if(!this.isUrlInUse(url))this.touchHighTerrain(url);
      this.evictHighTerrain();
    }
  }
  add(layer,url,instances,{tileIds,ownerColors,pieces,landmark}={}) {
    const source=this.ready.get(url);if(!source||!instances.length)return false;
    const handle=createInstancedParts(THREE,source,instances.map(instanceMatrix),{tileIds,ownerColors});
    for(const mesh of handle.meshes){
      mesh.userData.blender=true;
      if(landmark){
        mesh.name='PortLandmark:'+landmark;
        mesh.userData.ignoreOcclusion=true;mesh.raycast=()=>{};
      }
      if(pieces)mesh.userData.pieces=[...pieces];
      layer.add(mesh);
    }
    if(!this.layers.has(layer))this.layers.set(layer,[]);
    handle.url=url;
    this.layers.get(layer).push(handle);
    if(url.startsWith(TERRAIN_URL)&&this.touchHighTerrain(url))this.scheduleHighTerrainEviction();
    return true;
  }
  terrain(board,layer) {
    const loaded=new Set();
    for(const group of this.choices(board))if(this.add(layer,group.url,group.instances,{tileIds:group.instances.map(i=>i.tileId)}))for(const item of group.instances)loaded.add(item.tileId);
    this.evictHighTerrain();
    return loaded;
  }
  piers(board,layer) {
    const instances=board.ports.flatMap(port=>portGeometry(board,port).arms.map(({from:a,to:b})=>({x:(a.x+b.x)/2,y:-.006,z:(a.z+b.z)/2,rotationY:-Math.atan2(b.z-a.z,b.x-a.x),scaleX:Math.hypot(b.x-a.x,b.z-a.z)/.42})));
    return this.add(layer,PIER_URL,instances);
  }
  landmark(board,layer,resource,landmarks){
    const ports=board.ports.filter(p=>p.resource===resource),url=PORT_LANDMARK_URL(resource);
    if(this.ready.has(url)){
      const instances=ports.map(port=>{
        const {landmark,angle}=portGeometry(board,port);
        return {...landmark,y:PORT_LANDMARK_Y,rotationY:angle};
      });
      this.add(layer,url,instances,{landmark:resource});
      return;
    }
    const meshes=(landmarks??(this.portLandmarks??=new PortLandmarks())).add({...board,ports},layer);
    if(!this.layers.has(layer))this.layers.set(layer,[]);
    this.layers.get(layer).push({dispose(){
      for(const mesh of meshes){mesh.removeFromParent();mesh.dispose();}
    }});
  }
  ports(board,layer,landmarks) {
    const loaded=this.piers(board,layer);
    for(const resource of new Set(board.ports.map(p=>p.resource)))this.landmark(board,layer,resource,landmarks);
    return loaded;
  }
  buildings(vertices,color,layer,{tagPieces=false}={}) {
    const groups=new Map(),loaded=new Set();
    for(const v of vertices){const name=buildingAsset(v);if(!groups.has(name))groups.set(name,[]);groups.get(name).push(v);}
    for(const [name,items]of groups)if(this.add(layer,`${ARCHITECTURE_URL}${name}.glb`,items.map(v=>({x:v.x,y:.27,z:v.z})),{ownerColors:items.map(v=>color(v.owner)),pieces:tagPieces?items.map(v=>({kind:'building',id:v.id})):null}))for(const v of items)loaded.add(v.id);
    return loaded;
  }
  robberPose(board,tile,groups=this.choices(board)) {
    const group=groups.find(group=>group.instances.some(instance=>instance.tileId===tile.id));
    const rotation=group?.instances.find(instance=>instance.tileId===tile.id)?.rotationY||0;
    const source=this.ready.get(group?.url),key=JSON.stringify([group?.url,rotation,Boolean(source)]);
    if(!this.robberPlacements.has(key)){
      const asset=group?.url.split('/').at(-1).replace('.glb','');
      const support=ROBBER_SUPPORT[asset],record=group?.url.startsWith(TERRAIN_LOD_URL)?support?.lod:support;
      const baked=source&&record?.poses[Math.round(rotation/(Math.PI/3))%6];
      this.robberPlacements.set(key,baked||robberSupport(null));
    }
    return this.robberPlacements.get(key);
  }
  robber(board,tile,layer,pose=this.robberPose(board,tile)) {
    const prior=layer.children.length;
    const loaded=this.add(layer,ROBBER_URL,[{x:tile.x+pose.x,y:pose.y,z:tile.z+pose.z,rotationY:pose.rotationY,scaleX:ROBBER_SCALE,scaleY:ROBBER_SCALE,scaleZ:ROBBER_SCALE}]);
    if(loaded)for(const body of layer.children.slice(prior)){
      const outline=createRobberOutline(body,this.robberOutlineCache);layer.add(outline.mesh);this.layers.get(layer).push(outline);
    }
    return {...pose,loaded};
  }
  updateRobberTransform(layer,tile,pose){
    this.applyRobberPose(layer,{x:tile.x+pose.x,y:pose.y,z:tile.z+pose.z,rotationY:pose.rotationY},tile,pose);
  }
  applyRobberPose(layer,worldPose,haloTile,haloPose,haloScale=1){
    const {x,y,z,rotationY,tiltX=0,tiltZ=0,scaleX=1,scaleY=1,scaleZ=1}=worldPose;
    const transform=this.robberTransform,matrix=this.robberPartMatrix;
    transform.position.set(x,y,z);
    transform.rotation.set(tiltX,rotationY,tiltZ,'YZX');
    transform.scale.set(ROBBER_SCALE*scaleX,ROBBER_SCALE*scaleY,ROBBER_SCALE*scaleZ);
    transform.updateMatrix();
    for(const mesh of layer.children){
      if(mesh.userData.robberHighlight){
        positionRobberHighlight(mesh,haloPose,haloTile);
        mesh.scale.x*=haloScale;mesh.scale.y*=haloScale;
        continue;
      }
      if(!mesh.isInstancedMesh)continue;
      matrix.copy(transform.matrix);
      if(mesh.userData.fallbackLocal)matrix.multiply(mesh.userData.fallbackLocal);
      mesh.setMatrixAt(0,matrix);mesh.instanceMatrix.needsUpdate=true;
      mesh.computeBoundingBox();mesh.computeBoundingSphere();
    }
  }
  async dispose() {
    if(this.disposed)return;this.disposed=true;
    clearTimeout(this.highTerrainEvictionTimer);this.highTerrainEvictionTimer=null;
    this.highTerrainCache.clear();
    for(const layer of [...this.layers.keys()])this.releaseLayer(layer);
    for(const task of this.pending.splice(0))task.reject(new Error('Board models disposed'));
    this.ready.clear();await this.library.dispose();this.requests.clear();this.failed.clear();
    this.portLandmarks?.dispose();
    for(const geometry of this.robberOutlineCache.geometries.values())geometry.dispose();
    this.robberOutlineCache.geometries.clear();
    this.robberOutlineCache.material?.dispose();this.robberOutlineCache.material=null;
    for(const material of this.robberMaterials)material.dispose();this.robberMaterials.clear();this.robberPlacements.clear();
    for(const material of this.terrainMaterials)material.dispose();this.terrainMaterials.clear();
    this.terrainMaterialsByUrl.clear();
    for(const material of this.windowMaterials.values())material.dispose();this.windowMaterials.clear();
  }
}
