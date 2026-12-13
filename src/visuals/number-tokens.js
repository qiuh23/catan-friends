import * as THREE from 'three';
import {TERRAIN_SURFACE} from './terrain-readability.js';

export const NUMBER_TOKEN_RADIUS=.32;
export const NUMBER_TOKEN_FACE_Y=.3485;
const segments=28;
const highProbability=number=>number===6||number===8;
const skipRaycast=()=>{};

function canvasTexture(assets,key,size,draw){
  const canvas=assets.createCanvas();
  canvas.width=canvas.height=size;
  draw(canvas.getContext('2d'));
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  assets.textures.set(key,map);
  return map;
}

function diskGeometry(){
  const profile=[
    [0,0],[.305,0],[.315,.009],[NUMBER_TOKEN_RADIUS,.024],[NUMBER_TOKEN_RADIUS,.062],
    [.315,.070],[.300,.078],[.274,.078],[.270,.071],[0,.071],
  ];
  const geometry=new THREE.LatheGeometry(profile.map(([x,y])=>new THREE.Vector2(x,y)),segments);
  const colors=[],wood=new THREE.Color('#8d6b46'),ceramic=new THREE.Color('#f5ebd2'),rim=new THREE.Color('#f6ebd1');
  // Lathe repeats the same profile at each angular segment.
  for(let i=0;i<=segments;i++)for(const [,y]of profile)(y<=.024?wood:y<=.062?ceramic:rim).toArray(colors,colors.length);
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return geometry;
}

function sharedTokenAssets(assets){
  const {geometries,materials}=assets;
  if(geometries['number-disk'])return;
  geometries['number-disk']=diskGeometry();
  // Concentric lathe cuts break the reflection across the brass shoulder.
  geometries['number-brass']=new THREE.LatheGeometry([
    [.316,.069],[.313,.074],[.309,.077],[.306,.0785],[.305,.0781],
    [.304,.0789],[.301,.0795],[.299,.0791],[.297,.0795],[.294,.077],
  ].map(([x,y])=>new THREE.Vector2(x,y)),segments);
  geometries['number-rim']=new THREE.RingGeometry(.274,.296,segments).rotateX(-Math.PI/2);
  geometries['number-shadow']=new THREE.PlaneGeometry(.76,.76).rotateX(-Math.PI/2);
  geometries['number-face']=new THREE.CircleGeometry(.272,segments).rotateX(-Math.PI/2);
  materials.set('number-disk',new THREE.MeshStandardMaterial({vertexColors:true,roughness:.56,metalness:.04}));
  materials.set('number-brass',new THREE.MeshStandardMaterial({color:'#c9a24e',roughness:.34,metalness:.42}));
  materials.set('number-rim',new THREE.MeshStandardMaterial({color:'#b52a1b',roughness:.24,metalness:.04}));
  const map=canvasTexture(assets,'number-shadow',128,c=>{
    const gradient=c.createRadialGradient(64,64,39,64,64,64);
    gradient.addColorStop(0,'rgba(26, 20, 14, 0.30)');
    gradient.addColorStop(.65,'rgba(26, 20, 14, 0.14)');
    gradient.addColorStop(1,'rgba(26, 20, 14, 0)');
    c.fillStyle=gradient;c.fillRect(0,0,128,128);
  });
  materials.set('number-shadow',new THREE.MeshBasicMaterial({
    map,transparent:true,toneMapped:false,depthTest:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
  }));
}

function faceMaterial(assets,number,anisotropy){
  const key=`number-face:${number}`;
  if(!assets.materials.has(key)){
    const hot=highProbability(number);
    const map=canvasTexture(assets,key,256,c=>{
      c.fillStyle='#f5ebd2';c.fillRect(0,0,256,256);
      c.beginPath();c.arc(128,128,119,0,Math.PI*2);
      c.strokeStyle=hot?'#b52a1b':'#cbb88f';c.lineWidth=4;c.stroke();
      c.beginPath();c.arc(128,128,108,0,Math.PI*2);
      c.strokeStyle=hot?'#c45b33':'rgba(184, 145, 75, 0.48)';c.lineWidth=1.8;c.stroke();
      if(hot)for(let i=0;i<24;i++){
        const angle=i*Math.PI/12;
        c.beginPath();c.arc(128+113*Math.cos(angle),128+113*Math.sin(angle),i%3?1.2:2.6,0,Math.PI*2);
        c.fillStyle='#c45b33';c.fill();
      }
      c.fillStyle=hot?'#b52a1b':'#173b3d';c.textAlign='center';c.textBaseline='middle';
      c.font='800 124px "Noto Serif SC","Songti SC",Georgia,serif';
      c.strokeStyle='#fffbed';c.lineWidth=3;c.strokeText(String(number),128,110);
      c.fillText(String(number),128,108);
      const dots=6-Math.abs(7-number);
      for(let i=0;i<dots;i++){
        c.beginPath();c.arc(128+(i-(dots-1)/2)*28,194,9.5,0,Math.PI*2);c.fill();
      }
    });
    map.anisotropy=Math.min(8,anisotropy);
    assets.materials.set(key,new THREE.MeshBasicMaterial({
      map,toneMapped:false,depthTest:true,depthWrite:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    }));
  }
  return assets.materials.get(key);
}

function faceThroughMaterial(assets,number,anisotropy){
  const key=`number-face-through:${number}`;
  if(!assets.materials.has(key)){
    const hot=highProbability(number);
    const map=canvasTexture(assets,key,256,c=>{
      const ink=hot?'#b52a1b':'#173b3d';
      c.clearRect(0,0,256,256);
      c.textAlign='center';c.textBaseline='middle';
      c.font='800 124px "Noto Serif SC","Songti SC",Georgia,serif';
      c.lineJoin='round';c.strokeStyle='rgba(251, 243, 223, 0.92)';c.lineWidth=22;
      c.strokeText(String(number),128,108);
      c.fillStyle=ink;
      c.fillText(String(number),128,108);
      const dots=6-Math.abs(7-number);
      for(let i=0;i<dots;i++){
        const x=128+(i-(dots-1)/2)*28;
        c.beginPath();c.arc(x,194,14,0,Math.PI*2);c.fillStyle='rgba(251, 243, 223, 0.92)';c.fill();
        c.beginPath();c.arc(x,194,9.5,0,Math.PI*2);c.fillStyle=ink;c.fill();
      }
    });
    map.anisotropy=Math.min(8,anisotropy);
    assets.materials.set(key,new THREE.MeshBasicMaterial({
      map,transparent:true,toneMapped:false,depthTest:true,depthWrite:false,depthFunc:THREE.GreaterDepth,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    }));
  }
  return assets.materials.get(key);
}

function markToken(mesh,part){
  mesh.name=part;
  mesh.userData.ignoreOcclusion=true;mesh.raycast=skipRaycast;
  return mesh;
}

export function addNumberTokens(tiles,assets,layer,anisotropy=1){
  const numbered=tiles.filter(tile=>tile.number);
  if(!numbered.length)return [];
  sharedTokenAssets(assets);
  const matrix=new THREE.Matrix4();
  const batch=(part,items,y,shadows)=>{
    if(!items.length)return;
    const mesh=markToken(new THREE.InstancedMesh(assets.geometries[part],assets.materials.get(part),items.length),part);
    items.forEach((tile,i)=>mesh.setMatrixAt(i,matrix.makeTranslation(tile.x,y,tile.z)));
    mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
    mesh.castShadow=mesh.receiveShadow=shadows;
    layer.add(mesh);
  };
  batch('number-shadow',numbered,.269,false);
  batch('number-disk',numbered,TERRAIN_SURFACE,true);
  batch('number-brass',numbered,TERRAIN_SURFACE,true);
  batch('number-rim',numbered.filter(tile=>highProbability(tile.number)),.3465,true);
  const faces=[];
  for(const tile of numbered){
    const face=markToken(new THREE.Mesh(assets.geometries['number-face'],faceMaterial(assets,tile.number,anisotropy)),'number-face');
    face.userData.number=tile.number;
    face.position.set(tile.x,NUMBER_TOKEN_FACE_Y,tile.z);
    // Keep physical depth on the ceramic disc; render only occluded digit/pip pixels cleanly through foreground cover.
    const through=markToken(new THREE.Mesh(assets.geometries['number-face'],faceThroughMaterial(assets,tile.number,anisotropy)),'number-face-through');
    through.userData.number=tile.number;
    through.position.set(tile.x,NUMBER_TOKEN_FACE_Y,tile.z);
    through.renderOrder=25;
    layer.add(face,through);
    faces.push(face,through);
  }
  return faces;
}

export function orientNumberTokens(faces,cameraPosition,target){
  if(!faces?.length)return;
  const x=cameraPosition.x-target.x,z=cameraPosition.z-target.z;
  if(x*x+z*z<1e-12)return;
  const angle=Math.atan2(x,z);
  // The top of the printed face points away from the camera on the board plane.
  for(const mesh of faces)mesh.rotation.y=angle;
}
