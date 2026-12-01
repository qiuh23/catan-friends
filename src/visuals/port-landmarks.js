import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {portGeometry} from '../ports.js';

export const PORT_LANDMARK_Y=.02;
export const PORT_LANDMARK_BOUNDS=Object.freeze({x:.29,z:.43,height:.402});

const hullColors={any:0x8f5d38,wood:0x835634,brick:0x7d5a42,sheep:0x8b6340,wheat:0x8a6139,ore:0x59534c};
const sailCloth=0xf7f1e1,sailTrim=0x2c6d6a;

function colorPart(geometry,paint){
  const positions=geometry.attributes.position;
  const colors=new Float32Array(positions.count*3);
  for(let i=0;i<positions.count;i++)paint(i).toArray(colors,i*3);
  geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
  geometry.deleteAttribute('uv');
  return geometry;
}

function buildLandmark(resource){
  const parts=[];
  const add=(source,color,waterline=false)=>{
    const geometry=source.index?source.toNonIndexed():source;
    if(geometry!==source)source.dispose();
    const tint=new THREE.Color(color);
    const keel=waterline?tint.clone().multiplyScalar(.82):tint;
    parts.push(colorPart(geometry,i=>waterline&&geometry.attributes.position.getY(i)<=.015?keel:tint));
  };
  const poly=(vertices,color,waterline=false)=>{
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices.flat(),3));
    geometry.computeVertexNormals();
    add(geometry,color,waterline);
  };
  const box=(x,y,z,w,h,d,color,angle=0)=>{
    add(new THREE.BoxGeometry(w,h,d).rotateY(angle).translate(x,y,z),color);
  };
  const stone=(x,y,z,w,h,d,color,angle=0)=>{
    add(new THREE.OctahedronGeometry(1).scale(w,h,d).rotateY(angle).translate(x,y,z),color);
  };
  const bar=(from,to,width,color)=>{
    const a=new THREE.Vector3(...from),b=new THREE.Vector3(...to),direction=b.clone().sub(a);
    const geometry=new THREE.BoxGeometry(width,direction.length(),width);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize()));
    geometry.translate(...a.lerp(b,.5).toArray());
    add(geometry,color);
  };

  const straight=['wood','brick','ore'].includes(resource);
  const rim=straight?[[-.24,-.10],[.14,-.12],[.26,-.065],[.26,.065],[.14,.12],[-.24,.10]]
    :[[-.24,-.065],[-.14,-.112],[.082,-.119],[.28,0],[.082,.119],[-.14,.112],[-.24,.065]];
  const keel=rim.map(([x,z])=>[x*.82,.012,z*.64]);
  const chine=rim.map(([x,z])=>[x,.071,z]);
  const deck=rim.map(([x,z])=>[x,.103,z]);
  const hull=[],rail=[],deckFaces=[];
  for(let i=0;i<rim.length;i++){
    const j=(i+1)%rim.length;
    hull.push(keel[i],chine[i],chine[j],keel[i],chine[j],keel[j]);
    rail.push(chine[i],deck[i],deck[j],chine[i],deck[j],chine[j]);
    if(i>0&&j>0){
      hull.push(keel[0],keel[i],keel[j]);
      deckFaces.push(deck[0],deck[j],deck[i]);
    }
  }
  poly(hull,hullColors[resource],true);
  poly(rail,resource==='ore'?0x373c39:0x5e3b22);
  poly(deckFaces,resource==='ore'?0x756b5c:0xad8050);

  for(const z of [-.402,.402]){
    box(-.065,.046,z,.034,.092,.034,0x5c432d);
    box(-.065,.098,z,.048,.016,.048,resource==='ore'?0x4d5b60:0x745135);
  }

  if(resource==='any'){
    box(-.045,.228,0,.024,.277,.024,0x6b472b);
    box(.13,.177,0,.017,.16,.017,0x6b472b);
    const offset=(list,dz)=>list.map(([x,y,z])=>[x,y,z+dz]);
    const sail=(a,b,c,billow)=>{
      const center=a.map((n,i)=>(n+b[i]+c[i])/3);center[2]+=billow;
      const hem=b.map((n,i)=>n*.90+a[i]*.10),tip=c.map((n,i)=>n*.90+a[i]*.10);
      const cloth=[a,hem,center,hem,tip,center,tip,a,center];
      const trim=[b,c,hem,c,tip,hem];
      // Separate front and back sail planes slightly to eliminate coplanar z-fighting and self-shadowing.
      poly([...offset(cloth,.0045),...offset(cloth,-.0045).reverse()],sailCloth);
      poly([...offset(trim,.0045),...offset(trim,-.0045).reverse()],sailTrim);
    };
    sail([-.054,.353,0],[-.055,.157,0],[-.217,.158,.005],.031);
    sail([.121,.252,0],[.119,.138,0],[.239,.144,.003],.024);
    bar([-.055,.153,0],[-.217,.153,.005],.011,0x6b472b);
    bar([.119,.134,0],[.239,.140,.003],.009,0x6b472b);
    const flag=[[-.047,.370,0],[-.047,.402,0],[-.126,.390,.012]];
    poly([...offset(flag,.0035),...offset(flag,-.0035).reverse()],0xb65c35);
  }else if(resource==='wood'){
    const bark=new THREE.Color(0x6f492d),ends=new THREE.Color(0xd6b482);
    for(const [y,z]of [[.131,-.046],[.131,0],[.131,.046],[.171,-.024],[.171,.024]]){
      const source=new THREE.CylinderGeometry(.026,.026,.26,5),log=source.toNonIndexed();
      source.dispose();
      colorPart(log,i=>Math.abs(log.attributes.normal.getY(i))>.9?ends:bark);
      log.rotateZ(Math.PI/2).translate(-.034,y,z);
      parts.push(log);
    }
    bar([.149,.104,-.059],[.149,.297,-.059],.024,0x397456);
    bar([.149,.285,-.059],[.042,.285,-.059],.018,0x397456);
  }else if(resource==='brick'){
    const terracotta=[0xb65c35,0xcc7750,0x994828];
    for(let row=0;row<3;row++)for(let i=0;i<3-row;i++)for(const z of [-.031,.031]){
      box(-.131+i*.081+row*.039,.120+row*.032,z,.078,.029,.057,terracotta[(i+row+(z>0?1:0))%3]);
    }
    bar([.14,.102,-.064],[.14,.252,-.064],.018,0x6b4b32);
    bar([.14,.252,-.064],[.14,.252,.064],.018,0x6b4b32);
    bar([.14,.252,.064],[.14,.102,.064],.018,0x6b4b32);
  }else if(resource==='sheep'){
    box(.16,.185,0,.021,.168,.021,0x6b472b);
    for(const z of [-.086,.086])box(-.045,.125,z,.278,.052,.016,0x6b4b32);
    for(const x of [-.138,-.043,.052]){
      add(new THREE.IcosahedronGeometry(1).scale(.051,.055,.074).translate(x,.15,0),0xf5eedc);
      box(x,.193,0,.017,.020,.112,0x66863e);
    }
  }else if(resource==='wheat'){
    for(const [x,z,angle]of [[-.138,-.034,.15],[-.075,.032,-.18],[-.024,-.04,.28]]){
      add(new THREE.CylinderGeometry(.027,.035,.116,5).rotateZ(Math.PI/2).rotateY(angle).translate(x,.148,z),0xd9a734);
      box(x,.151,z,.016,.060,.059,0xb88823,angle);
    }
    for(const [x,z]of [[.057,.045],[.122,0],[.053,-.049]])
      add(new THREE.IcosahedronGeometry(1).scale(.046,.057,.043).translate(x,.15,z),0xe8d39f);
  }else{
    for(const [i,[x,y,z]]of [[-.15,.145,.043],[-.14,.144,-.039],[-.04,.16,.018],[.03,.147,-.05],[.085,.146,.043],[.16,.137,-.017]].entries()){
      stone(x,y,z,.065,.061,.057,i%2?0x637e8c:0x8ea8b5,i*.73);
      if(i%2===0)stone(x+.02,y+.038,z+.014,.014,.019,.017,0xe2cf98,i*.73);
    }
  }
  const geometry=mergeGeometries(parts);
  for(const part of parts)part.dispose();
  return geometry;
}

export class PortLandmarks {
  constructor(){this.geometries=new Map();this.material=null;}
  add(board,layer){
    if(!board.ports.length)return [];
    this.material??=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.72,metalness:.02,flatShading:true});
    const ports=new Map();
    for(const port of board.ports){
      if(!ports.has(port.resource))ports.set(port.resource,[]);
      ports.get(port.resource).push(portGeometry(board,port));
    }
    const meshes=[],transform=new THREE.Object3D();
    for(const [resource,sites]of ports){
      if(!this.geometries.has(resource))this.geometries.set(resource,buildLandmark(resource));
      const mesh=new THREE.InstancedMesh(this.geometries.get(resource),this.material,sites.length);
      mesh.name='PortLandmark:'+resource;
      mesh.userData.ignoreOcclusion=true;mesh.raycast=()=>{};
      mesh.castShadow=mesh.receiveShadow=true;
      sites.forEach(({landmark,angle},i)=>{
        transform.position.set(landmark.x,PORT_LANDMARK_Y,landmark.z);transform.rotation.y=angle;
        transform.updateMatrix();mesh.setMatrixAt(i,transform.matrix);
      });
      mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
      layer.add(mesh);meshes.push(mesh);
    }
    return meshes;
  }
  dispose(){
    for(const geometry of this.geometries.values())geometry.dispose();
    this.geometries.clear();this.material?.dispose();this.material=null;
  }
}
