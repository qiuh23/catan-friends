import * as THREE from 'three';
import {buildPierFallback,buildTileTerrain} from '../terrain.js';
import {PIER_URL,PORT_LANDMARK_URL} from './board-models.js';

// Keep every mesh directly under land for the existing nonrecursive occlusion
// and instance picking. A completed download replaces only its own placeholder,
// never the coast, labels, other tiles, selection or camera.
export class ProgressiveTerrain {
  constructor(models,assets,land){this.models=models;this.assets=assets;this.land=land;this.parts=new Map();this.fades=[];}
  attach(holder){const nodes=[...holder.children];this.land.add(...nodes);return {holder,nodes};}
  release(part){
    this.models.releaseLayer(part.holder);
    for(const node of part.nodes){if(node.parent){node.removeFromParent();if(node.isInstancedMesh)node.dispose();}}
  }
  reset(board){
    this.dispose();this.board=board;this.groups=this.models.choices(board);
    for(const group of this.groups){
      const ids=new Set(group.instances.map(i=>i.tileId)),tiles=board.tiles.filter(t=>ids.has(t.id));
      this.parts.set(group.url,{group,tiles,status:'pending',placeholder:null,display:null});
    }
    if(board.ports.length)this.parts.set(PIER_URL,{status:'pending',placeholder:null,display:null});
    for(const {resource}of board.ports)this.parts.set(PORT_LANDMARK_URL(resource),{resource,status:'pending',placeholder:null,display:null});
    this.update({immediate:true});
  }
  retarget(){
    if(!this.board)return;
    const previous=new Map(this.groups.map(group=>[group.asset,this.parts.get(group.url)]));
    const ports=[...this.parts].filter(([,part])=>!part.group);
    this.groups=this.models.choices(this.board);
    this.parts=new Map(this.groups.map(group=>{
      const part=previous.get(group.asset);part.group=group;
      return [group.url,part];
    }));
    for(const [url,part]of ports)this.parts.set(url,part);
  }
  displayedGroups(){
    return [...this.parts.values()].flatMap(part=>part.displayGroup?[part.displayGroup]:[]);
  }
  hasPendingSwaps(){return Boolean(this.pendingSwaps);}
  update({immediate=false,reducedMotion=false,now=performance.now(),maxSwaps=2}={}){
    let changed=false,swaps=0;
    this.pendingSwaps=false;
    for(const [url,part]of this.parts){
      const status=this.models.ready.has(url)?'ready':this.models.failed.has(url)?'failed':'pending';
      part.status=status;
      if(status==='pending'||(!part.group&&status==='failed')){
        if(!part.display&&!part.placeholder){
          const holder=new THREE.Group();
          if(part.tiles)buildTileTerrain(part.tiles,this.assets,holder,{placeholder:true});
          else if(url===PIER_URL)buildPierFallback(this.board,this.assets,holder);
          else this.models.landmark(this.board,holder,part.resource,this.assets.portLandmarks);
          part.placeholder=this.attach(holder);changed=true;
        }
        continue;
      }
      if(part.display&&(status==='failed'||part.displayUrl===url))continue;
      if(!immediate&&swaps>=maxSwaps){
        part.status='pending';this.pendingSwaps=true;continue;
      }
      swaps++;
      // Keep the previous tier until its replacement is ready. Only a cold
      // reveal fades in, so a tier swap never exposes the colored placeholder.
      this.finishPart(part);
      const previous=part.display;
      const holder=new THREE.Group();
      if(status==='ready'){
        if(part.group)this.models.add(holder,url,part.group.instances,{tileIds:part.group.instances.map(i=>i.tileId)});
        else if(url===PIER_URL)this.models.piers(this.board,holder);
        else this.models.landmark(this.board,holder,part.resource,this.assets.portLandmarks);
      }else buildTileTerrain(part.tiles,this.assets,holder);
      part.display=this.attach(holder);
      part.displayUrl=status==='ready'?url:null;
      part.displayGroup=part.displayUrl?part.group:null;
      if(previous)this.release(previous);
      changed=true;
      if(previous||immediate||reducedMotion){if(part.placeholder)this.release(part.placeholder);part.placeholder=null;}
      else {
        const materials=[];
        const outgoing=part.group?[]:part.placeholder?.nodes??[];
        for(const mesh of [...part.display.nodes,...outgoing]){
          const original=mesh.material,fade=original.clone(),leaving=outgoing.includes(mesh);
          fade.transparent=true;fade.opacity=leaving?1:0;fade.depthWrite=false;
          mesh.material=fade;materials.push({mesh,original,fade,leaving});
        }
        this.fades.push({part,materials,start:now});
      }
    }
    return changed;
  }
  finishPart(part){for(const fade of [...this.fades])if(fade.part===part)this.finish(fade);}
  finish(fade){
    for(const {mesh,original,fade:material}of fade.materials){mesh.material=original;material.dispose();}
    if(fade.part.placeholder)this.release(fade.part.placeholder);fade.part.placeholder=null;
    this.fades.splice(this.fades.indexOf(fade),1);
  }
  tick(now,{reducedMotion=false}={}){
    for(const fade of [...this.fades]){
      const t=reducedMotion?1:Math.min(1,Math.max(0,(now-fade.start)/240));
      const opacity=t*t*(3-2*t);
      for(const {fade:material,original,leaving}of fade.materials){
        material.opacity=leaving?1-opacity:opacity;
        if(original.name==='WindowGlow')material.emissiveIntensity=original.emissiveIntensity;
      }
      if(t===1)this.finish(fade);
    }
    return this.fades.length>0;
  }
  stats(){
    let tiles=0,pending=0,failed=0;for(const part of this.parts.values()){
      if(part.status==='ready')tiles+=part.tiles?.length||0;
      else if(part.status==='failed')failed++;else pending++;
    }
    return {version:10,tier:this.models.terrainTier,tiles,total:this.board?.tiles.length||0,ports:this.parts.get(PIER_URL)?.status==='ready',pending,failed};
  }
  dispose(){
    for(const fade of [...this.fades])this.finish(fade);
    for(const part of this.parts.values()){if(part.placeholder)this.release(part.placeholder);if(part.display)this.release(part.display);}
    this.parts.clear();this.board=null;this.groups=[];this.pendingSwaps=false;
  }
}
