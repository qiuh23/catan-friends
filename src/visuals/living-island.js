import * as THREE from 'three';
import {portGeometry} from '../ports.js';
import {ARCHITECTURE_URL,buildingAsset,MERCHANT_SHIP_URL,TERRAIN_LOD_URL,WINDMILL_BLADES_URL} from './board-models.js';
import {WINDMILL_ANCHORS,KILN_SMOKE_ANCHORS,BUILDING_SMOKE_ANCHORS} from './v10-anchors.js';
import {createInstancedParts} from './vendor/asset-library.mjs';

const TAU=2*Math.PI,MAX_PUFFS=48,MIN_LANE=4.8;
const skipRaycast=()=>{};

// The long board has ports almost at the old disk edge. Size only the sea,
// leaving gameplay distances, camera fitting and the dice tray unchanged.
export function oceanScale(board,boardScale){
  let reach=0;
  for(const port of board.ports){
    const {landmark,arms}=portGeometry(board,port);
    reach=Math.max(reach,Math.hypot(landmark.x,landmark.z)+.52);
    for(const {to}of arms)reach=Math.max(reach,Math.hypot(to.x,to.z)+.1);
  }
  return Math.max(boardScale,(reach+.32)/MIN_LANE);
}

function worldAnchor(a,{x,z,rotationY,tileId}){
  const c=Math.cos(rotationY),s=Math.sin(rotationY);
  return {x:x+c*a.x+s*a.z,y:a.y,z:z+c*a.z-s*a.x,yaw:rotationY+(a.yaw??0),phase:tileId*2.4};
}

function dynamic(mesh){
  mesh.userData.ignoreOcclusion=true;
  mesh.raycast=skipRaycast;
  mesh.frustumCulled=false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
}

// No clock of its own. Sources (including glowing glass) live in BoardModels.
// Only instance buffers and the single smoke geometry/material belong here.
export class LivingIsland {
  constructor(scene,models){
    this.scene=scene;this.models=models;this.pose=new THREE.Object3D();
    this.time=0;this.last=null;this.mills=[];this.chimneys=[];
    this.smoke=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),
      new THREE.MeshBasicMaterial({color:'#f4efe4',opacity:.21,transparent:true,depthWrite:false}),MAX_PUFFS);
    this.smoke.name='ChimneySmoke';this.smoke.count=0;this.smoke.visible=false;
    dynamic(this.smoke);scene.add(this.smoke);
  }
  setBoard(board,scale){
    this.blades?.dispose();this.ships?.dispose();
    this.blades=this.ships=null;
    this.scale=scale;this.shipCount=board.tiles.length>19?3:2;
    this.millCount=board.tiles.filter(t=>t.resource==='wheat').length;
    this.mills=[];this.chimneys=[];this.smoke.count=0;this.last=null;
  }
  instances(url,count){
    const source=this.models.ready.get(url);
    if(!source||!count)return null;
    const handle=createInstancedParts(THREE,source,Array(count).fill(new THREE.Matrix4()),{castShadow:false});
    for(const mesh of handle.meshes){dynamic(mesh);this.scene.add(mesh);}
    return handle;
  }
  sync(groups,vertices){
    this.blades??=this.instances(WINDMILL_BLADES_URL,this.millCount);
    this.ships??=this.instances(MERCHANT_SHIP_URL,this.shipCount);
    this.mills=[];this.chimneys=[];
    // Use the displayed tier, which can lag the requested tier during zoom.
    for(const {asset,url,instances}of groups){
      const tier=url.startsWith(TERRAIN_LOD_URL)?'lod':'high';
      const hub=WINDMILL_ANCHORS[asset]?.[tier],kiln=KILN_SMOKE_ANCHORS[asset]?.[tier];
      if(hub)for(const tile of instances)this.mills.push(worldAnchor(hub,tile));
      if(kiln)for(const tile of instances)this.chimneys.push(worldAnchor(kiln,tile));
    }
    for(const v of vertices){
      if(!v.owner||!v.level)continue;
      const name=buildingAsset(v),a=BUILDING_SMOKE_ANCHORS[name];
      if(a&&this.models.ready.has(ARCHITECTURE_URL+name+'.glb')){
        this.chimneys.push({x:v.x+a.x,y:.27+a.y,z:v.z+a.z,phase:v.id*1.7});
      }
    }
    this.smoke.count=Math.min(MAX_PUFFS,this.chimneys.length*3);
    this.draw();
  }
  freeze(){this.last=null;}
  tick(now,{active,hideSmoke}){
    this.smoke.visible=!hideSmoke&&this.smoke.count>0;
    if(!active||!(this.ships||this.blades&&this.mills.length||this.smoke.visible)){
      this.freeze();return false;
    }
    if(this.last===null)this.last=now;
    const dt=now-this.last;
    if(dt>=32){
      this.time+=Math.min(.1,dt/1000);this.last=now;this.draw();
    }
    return true;
  }
  draw(){
    const t=this.time,p=this.pose;
    p.scale.setScalar(1);
    if(this.blades)for(const mesh of this.blades.meshes){
      mesh.count=this.mills.length;
      for(let i=0;i<mesh.count;i++){
        const a=this.mills[i];
        p.position.set(a.x,a.y,a.z);
        p.rotation.set(0,a.yaw,t*.55+a.phase,'YXZ');
        p.updateMatrix();mesh.setMatrixAt(i,p.matrix);
      }
      mesh.instanceMatrix.needsUpdate=true;
    }
    if(this.ships){
      for(let i=0;i<this.shipCount;i++){
        const angle=.56+i*TAU/this.shipCount+t*.047,c=Math.cos(angle),s=Math.sin(angle);
        const rx=(MIN_LANE+.05*i)*this.scale,rz=(4.95-.05*i)*this.scale;
        const bob=t*1.53+i*2.7;
        p.position.set(rx*c,.023+.007*Math.sin(bob),rz*s);
        // +X points along d(x,z)/d(angle), with roll about that local bow axis.
        p.rotation.set(.048*Math.sin(bob*.87),-Math.atan2(rz*c,-rx*s),.027*Math.cos(bob),'YZX');
        p.updateMatrix();
        for(const mesh of this.ships.meshes)mesh.setMatrixAt(i,p.matrix);
      }
      for(const mesh of this.ships.meshes)mesh.instanceMatrix.needsUpdate=true;
    }
    for(let i=0;i<this.smoke.count;i++){
      const a=this.chimneys[Math.floor(i/3)],age=(t*.29+i/3+a.phase)%1;
      const r=.035*Math.sin(Math.PI*age)*(.75+.65*age);
      p.position.set(a.x+age*(.085+.02*Math.sin(t+a.phase)),a.y+.012+.285*age,a.z+.032*age*Math.cos(t*.7+i));
      p.rotation.set(age,i,age*2);
      p.scale.set(r,r*.85,r);p.updateMatrix();this.smoke.setMatrixAt(i,p.matrix);
    }
    this.smoke.instanceMatrix.needsUpdate=true;
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.freeze();
    this.ships?.dispose();this.blades?.dispose();
    this.smoke.removeFromParent();this.smoke.dispose();
    this.smoke.geometry.dispose();this.smoke.material.dispose();
  }
}
