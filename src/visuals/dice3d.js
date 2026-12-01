import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {portGeometry} from '../ports.js';

export const ROLL_DURATION=720;
export const REST_DURATION=1400;
export const FADE_DURATION=260;

const faces=[3,4,1,6,2,5];
const normals=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const up=new THREE.Vector3(0,1,0);
const clamp=value=>THREE.MathUtils.clamp(value,0,1);

export function dieFaceNormal(value) {
  return new THREE.Vector3(...normals[faces.indexOf(value)]);
}

export function dieFaceQuaternion(value,yaw=0) {
  const face=new THREE.Quaternion().setFromUnitVectors(dieFaceNormal(value),up);
  return new THREE.Quaternion().setFromAxisAngle(up,yaw).multiply(face);
}

const pipPositions=[
  [[0,0]],
  [[-1,-1],[1,1]],
  [[-1,-1],[0,0],[1,1]],
  [[-1,-1],[-1,1],[1,-1],[1,1]],
  [[-1,-1],[-1,1],[0,0],[1,-1],[1,1]],
  [[-1,-1],[-1,0],[-1,1],[1,-1],[1,0],[1,1]],
];

function canvasTexture(assets,size,paint) {
  let canvas;
  try{canvas=assets?.createCanvas?.();}
  catch(error){
    if(typeof document!=='undefined')throw error;
  }
  if(!canvas)return null;
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext?.('2d');
  if(!ctx)return null;
  paint(ctx);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=4;
  return texture;
}

function faceTexture(assets,value) {
  return canvasTexture(assets,128,ctx=>{
    const ivory=ctx.createRadialGradient(64,56,24,64,64,84);
    ivory.addColorStop(0,'#f6efe0');
    ivory.addColorStop(.68,'#f6efe0');
    ivory.addColorStop(1,'#e5d9c0');
    ctx.fillStyle=ivory;
    ctx.fillRect(0,0,128,128);
    for(const [col,row] of pipPositions[value-1]){
      const x=64+col*26,y=64+row*26,radius=value===1?18:11.5;
      const dimple=ctx.createRadialGradient(x,y+radius*.34,1,x,y-radius*.12,radius*1.12);
      dimple.addColorStop(0,value===1?'#b65c35':'#25484a');
      dimple.addColorStop(.77,value===1?'#b65c35':'#173b3d');
      dimple.addColorStop(1,value===1?'#7f3a1c':'#0f2a2d');
      ctx.beginPath();
      ctx.arc(x,y,radius,0,Math.PI*2);
      ctx.fillStyle=dimple;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x,y,radius-.65,.26,Math.PI-.26);
      ctx.strokeStyle=value===1?'#f6efe0':'#607d75';
      ctx.lineWidth=.85;
      ctx.stroke();
    }
  });
}

function shadowTexture(assets) {
  return canvasTexture(assets,64,ctx=>{
    const gradient=ctx.createRadialGradient(32,32,1,32,32,32);
    gradient.addColorStop(0,'rgba(23, 59, 61, 0.34)');
    gradient.addColorStop(.4,'rgba(23, 59, 61, 0.22)');
    gradient.addColorStop(1,'rgba(23, 59, 61, 0)');
    ctx.fillStyle=gradient;
    ctx.fillRect(0,0,64,64);
  });
}

function groundClearance(x,z,coast,points,protectEdge=true) {
  let minimum=Infinity,inside=false;
  for(const [a,b] of coast){
    const dx=b.x-a.x,dz=b.z-a.z;
    if(protectEdge){
      const t=clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz));
      minimum=Math.min(minimum,(x-a.x-t*dx)**2+(z-a.z-t*dz)**2);
    }
    if((a.z>z)!==(b.z>z)&&x<a.x+(z-a.z)*dx/dz)inside=!inside;
  }
  if(inside)return -1;
  for(const point of points)minimum=Math.min(minimum,(x-point.x)**2+(z-point.z)**2);
  return Math.sqrt(minimum);
}

function seaObstacles(board) {
  const coast=(board.edges||[]).filter(edge=>edge.tiles?.length===1).map(edge=>[board.vertices[edge.a],board.vertices[edge.b]]);
  const points=[...(board.vertices||[])];
  for(const port of board.ports||[]){
    const {landmark,label,label3d}=portGeometry(board,port);
    points.push(landmark,label,label3d);
  }
  return {coast,points};
}

export function chooseDiceSeaZone(board,camera,target,boardScale=1) {
  const dx=(camera?.position?.x??0)-(target?.x??0),dz=(camera?.position?.z??1)-(target?.z??0);
  const length=Math.hypot(dx,dz);
  const forwardX=length?dx/length:0,forwardZ=length?dz/length:1;
  const rightX=forwardZ,rightZ=-forwardX;
  const {coast,points}=seaObstacles(board);
  const project=camera?.isCamera;
  if(project)camera.updateMatrixWorld();
  const screen=new THREE.Vector3();
  const radius=5.25*boardScale;
  const bearing=Math.atan2(forwardZ,forwardX);
  let bestScore=-Infinity,best;
  for(let a=0;a<96;a++){
    const angle=bearing+2*Math.PI*a/96,c=Math.cos(angle),s=Math.sin(angle);
    const front=c*forwardX+s*forwardZ,right=c*rightX+s*rightZ;
    for(let step=0;step<=18;step++){
      const distance=radius*(1-step*.022),x=c*distance,z=s*distance;
      const clearance=groundClearance(x,z,coast,points,false);
      let footprint=Infinity,screenMargin=Infinity,launchClearance=Infinity;
      for(const side of [-1,1]){
        const px=x+side*.35*boardScale*rightX+side*.09*boardScale*forwardX;
        const pz=z+side*.35*boardScale*rightZ+side*.09*boardScale*forwardZ;
        footprint=Math.min(footprint,groundClearance(px,pz,coast,points));
        launchClearance=Math.min(launchClearance,groundClearance(px-1.2*boardScale*forwardX,pz-1.2*boardScale*forwardZ,coast,points));
        if(project){
          screen.set(px,.5*boardScale,pz).project(camera);
          screenMargin=Math.min(screenMargin,Math.abs(screen.z)>1?-2:1-Math.max(Math.abs(screen.x),Math.abs(screen.y)));
        }
      }
      // Prefer a fully clear, visible resting footprint before scoring the
      // foreground-right placement and the approach over the water.
      const score=(clearance>=.78?100:0)+(footprint>=.46*boardScale?40:0)+(screenMargin>=.075?24:screenMargin>=0?16:0)
        +4*front+2.4*right+Math.min(clearance,1.5)+Math.min(footprint,1)
        +1.5*Math.min(launchClearance,.6)+8*Math.min(screenMargin,.3);
      if(score>bestScore){bestScore=score;best={x,z,rightX,rightZ,forwardX,forwardZ};}
    }
  }
  return best;
}

function diceRestPoints(zone,boardScale) {
  return [-1,1].map(side=>({
    x:zone.x+side*(.35*zone.rightX+.09*zone.forwardX)*boardScale,
    z:zone.z+side*(.35*zone.rightZ+.09*zone.forwardZ)*boardScale,
  }));
}

function launchOffset(board,zone,rests,boardScale) {
  const {coast,points}=seaObstacles(board);
  const minClearance=.34*boardScale;
  let best=null,score=-Infinity;
  // Require every swept die sample to clear land, ports and sea rim; fall back
  // to shorter angles or a compact drop rather than crossing a harbor label.
  for(const distance of [1.15,.88,.62,.36])for(let stepAngle=0;stepAngle<16;stepAngle++){
    const angle=(stepAngle-8)*Math.PI/8;
    const dx=(zone.forwardX*Math.cos(angle)+zone.rightX*Math.sin(angle))*distance*boardScale;
    const dz=(zone.forwardZ*Math.cos(angle)+zone.rightZ*Math.sin(angle))*distance*boardScale;
    let margin=Infinity;
    for(const rest of rests)for(let step=1;step<=6;step++){
      const x=rest.x-dx*step/6,z=rest.z-dz*step/6;
      margin=Math.min(margin,groundClearance(x,z,coast,points),5.8*boardScale-Math.hypot(x,z));
    }
    if(margin<minClearance)continue;
    const alignment=Math.abs(Math.atan2(Math.sin(angle),Math.cos(angle)));
    const rank=distance+Math.min(margin,.65*boardScale)-alignment*.22;
    if(rank>score){score=rank;best={dx,dz};}
  }
  return best||{dx:0,dz:0};
}

function nonBlocking(mesh) {
  mesh.raycast=()=>{};
  mesh.userData.ignoreOcclusion=true;
  mesh.castShadow=mesh.receiveShadow=false;
  return mesh;
}

const impacts=[[0,.48,.94],[.48,.78,.24],[.78,.94,.082]];
function bounceHeight(t) {
  for(const [start,end,height] of impacts){
    if(t>=end)continue;
    const u=(t-start)/(end-start);
    // The first throw begins in the air. Later bounces start at contact.
    return height*4*u*(1-u)+(start===0?.32*(1-u):0);
  }
  const u=clamp((t-.94)/.06);
  return .015*4*u*(1-u);
}

export class DiceTray3D {
  constructor({assets,scene,onWake}) {
    this.group=new THREE.Group();
    this.group.name='DiceTray3D';
    this.group.visible=false;
    scene.add(this.group);
    this.onWake=onWake;
    this.assets=assets;
    this.active=false;
    this.phase='idle';
    this.values=[];
    this.spin=new THREE.Euler();
    this.worldUpInDie=new THREE.Vector3();
  }

  createMeshes() {
    const geometry=new RoundedBoxGeometry(1,1,1,2,.14);
    const shadowGeometry=new THREE.CircleGeometry(.46,24);
    this.faceMaterials=faces.map(value=>{
      const map=faceTexture(this.assets,value);
      return new THREE.MeshStandardMaterial({
        map,color:map?0xffffff:0xf6efe0,roughness:.34,metalness:.04,transparent:true,opacity:1,
      });
    });
    const map=shadowTexture(this.assets);
    return [0,1].map(()=>{
      const mesh=nonBlocking(new THREE.Mesh(geometry,this.faceMaterials));
      const shadow=nonBlocking(new THREE.Mesh(shadowGeometry,new THREE.MeshBasicMaterial({
        color:map?0xffffff:0x173b3d,map,transparent:true,depthWrite:false,toneMapped:false,
      })));
      shadow.rotation.x=-Math.PI/2;
      shadow.position.y=.036;
      this.group.add(shadow,mesh);
      return {mesh,shadow};
    });
  }

  roll(values,{board,camera,target,boardScale=1,now=performance.now(),rollId=0}={}) {
    if(!Array.isArray(values)||values.length!==2||![values[0],values[1]].every(v=>Number.isInteger(v)&&v>=1&&v<=6)||!board)return false;
    const zone=chooseDiceSeaZone(board,camera,target,boardScale),rests=diceRestPoints(zone,boardScale);
    const {dx,dz}=launchOffset(board,zone,rests,boardScale);
    this.clear();
    this.dice??=this.createMeshes();
    this.start=now;
    this.boardScale=boardScale;
    this.dieSize=.46*boardScale;
    this.values=values.slice();
    this.active=this.group.visible=true;
    this.phase='rolling';
    const seed=Number.isFinite(rollId)?Math.abs(Math.trunc(rollId)):0;
    for(const [index,die] of this.dice.entries()){
      const side=index*2-1;
      Object.assign(die,rests[index],{dx,dz});
      const finalYaw=Math.atan2(zone.forwardX,zone.forwardZ)+side*.20+(seed%11-5)*.055;
      die.final=dieFaceQuaternion(values[index],finalYaw);
      die.turns=side*(2.35+(seed+index)%4*.18);
    }
    this.tick(now);
    return true;
  }

  tick(now) {
    if(!this.active)return false;
    const elapsed=Math.max(0,now-this.start),fadeStart=ROLL_DURATION+REST_DURATION;
    if(elapsed>=fadeStart+FADE_DURATION){this.clear();return false;}
    if(elapsed>=ROLL_DURATION&&elapsed<fadeStart){
      if(this.phase==='resting'){
        if(!this.wakeTimer)this.scheduleWake(fadeStart-elapsed);
        return true;
      }
      this.phase='resting';
      this.scheduleWake(fadeStart-elapsed);
    }else if(elapsed>=fadeStart){
      this.phase='fading';
      clearTimeout(this.wakeTimer);
      this.wakeTimer=null;
    }
    const t=clamp(elapsed/ROLL_DURATION),fade=clamp((elapsed-fadeStart)/FADE_DURATION);
    const size=this.dieSize*(1-.08*fade),height=bounceHeight(t)*this.boardScale;
    const turn=clamp(t/.78),brakedTurn=turn*(1+turn-turn*turn);
    const settle=clamp((t-.78)/.18),blend=settle*settle*(3-2*settle);
    const travel=(1-Math.min(1,t/.94))**2;
    for(const material of this.faceMaterials)material.opacity=1-fade;
    for(const {mesh,shadow,x,z,dx,dz,final,turns} of this.dice){
      mesh.scale.setScalar(size);
      if(blend>=1)mesh.quaternion.copy(final);
      else {
        const spin=brakedTurn*2*Math.PI*turns;
        this.spin.set(.32+spin,.48+spin*.43,-.31+spin*.72);
        mesh.quaternion.setFromEuler(this.spin).slerp(final,blend);
      }
      // Support of the rounded cube along the world vertical, so a tilted
      // corner stays above the sea at each impact.
      const rotation=mesh.quaternion;
      const {x:ux,y:uy,z:uz}=this.worldUpInDie.set(
        2*(rotation.x*rotation.y+rotation.z*rotation.w),1-2*(rotation.x**2+rotation.z**2),
        2*(rotation.y*rotation.z-rotation.x*rotation.w),
      );
      const support=blend>=1?.5:.14+.36*(Math.abs(ux)+Math.abs(uy)+Math.abs(uz));
      mesh.position.set(x-dx*travel,.035+size*support+height,z-dz*travel);
      shadow.position.x=mesh.position.x;
      shadow.position.z=mesh.position.z;
      const lift=height/this.boardScale;
      shadow.scale.setScalar(this.boardScale*(.73+.39*lift)*(1-.08*fade));
      shadow.material.opacity=(shadow.material.map?1:.18)*(1-fade)/(1+3.7*lift);
    }
    return true;
  }

  scheduleWake(delay) {
    if(!this.onWake)return;
    this.wakeTimer=setTimeout(()=>{this.wakeTimer=null;this.onWake();},Math.ceil(delay));
    this.wakeTimer?.unref?.();
  }

  clear() {
    clearTimeout(this.wakeTimer);
    this.wakeTimer=null;
    this.active=this.group.visible=false;
    this.phase='idle';
    this.values=[];
    for(const material of this.faceMaterials||[])material.opacity=1;
    for(const {shadow} of this.dice||[])shadow.material.opacity=1;
  }

  dispose() {
    this.clear();
    this.group.removeFromParent();
    if(!this.dice)return;
    this.dice[0].mesh.geometry.dispose();
    this.dice[0].shadow.geometry.dispose();
    this.dice[0].shadow.material.map?.dispose();
    for(const {shadow} of this.dice)shadow.material.dispose();
    for(const material of this.faceMaterials){
      material.map?.dispose();
      material.dispose();
    }
    this.group.clear();
    this.dice=this.faceMaterials=null;
  }

  getState() {
    return {active:this.active,phase:this.phase,values:this.values.slice()};
  }
}
