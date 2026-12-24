import * as THREE from 'three';
import {portGeometry} from '../ports.js';
import {lanternFrame,lanternPool} from './road-lights.js';

// Use the same location for the lamp frame, point light and ocean reflection.
function beacon(board,port){
  const {arms,angle}=portGeometry(board,port),{from:a,to:b}=arms[0];
  return {x:a.x+(b.x-a.x)*.7,y:.203+.309*.72,z:a.z+(b.z-a.z)*.7,angle,strength:1};
}

export function coastalLights(board,vertices){
  const coast=new Set();
  for(const edge of board.edges)if(edge.tiles.length===1){coast.add(edge.a);coast.add(edge.b);}
  const lights=board.ports.map(port=>beacon(board,port));
  for(const v of vertices){
    if(!v.owner||!v.level||!coast.has(v.id))continue;
    const city=v.level===2;
    lights.push({x:v.x,y:city?.65:.46,z:v.z,strength:city?1.3:.78});
  }
  // A busy expansion island can exceed the uniform budget. Merge the
  // closest neighbours so a late-built city always contributes light.
  while(lights.length>12){
    let closest=Infinity,a,b;
    for(let i=0;i<lights.length;i++)for(let j=i+1;j<lights.length;j++){
      const d=(lights[i].x-lights[j].x)**2+(lights[i].z-lights[j].z)**2;
      if(d<closest){closest=d;a=i;b=j;}
    }
    const left=lights[a],right=lights[b],weight=right.strength/(left.strength+right.strength);
    for(const key of ['x','y','z'])left[key]=THREE.MathUtils.lerp(left[key],right[key],weight);
    left.strength=Math.min(1.8,left.strength+right.strength);
    lights.splice(b,1);
  }
  return lights;
}

export function createNightLights(scene){
  const group=new THREE.Group();group.name='HarbourLanterns';scene.add(group);
  const bronze=new THREE.MeshStandardMaterial({color:0x483520,roughness:.8});
  const glass=new THREE.MeshStandardMaterial({color:0xffbd69,emissive:0xff9b37,emissiveIntensity:0,roughness:.48});
  const pool=lanternPool();
  const parts=[
    [lanternFrame(),bronze,'HarbourFrames'],
    [new THREE.BoxGeometry(.041,.064,.041).translate(0,.309,0),glass,'HarbourGlass'],
    [new THREE.PlaneGeometry(.41,.17).rotateX(-Math.PI/2),pool,'HarbourPools'],
  ];
  const lights=[0,1].map(()=>{
    const light=new THREE.PointLight(0xffab55,0,.85,2);
    light.castShadow=false;light.visible=false;group.add(light);return light;
  });
  let meshes=[],low=false,warmth=0;
  function update(){
    glass.emissiveIntensity=warmth*4;pool.uniforms.uNight.value=warmth;
    pool.uniforms.uStrength.value=low?.60:1;
    if(meshes.length)meshes[2].visible=warmth>.001;
    for(const light of lights){
      light.intensity=low?0:warmth*.12;light.visible=light.intensity>0&&meshes.length>0;
    }
  }
  function clear(){for(const mesh of meshes){mesh.removeFromParent();mesh.dispose();}meshes=[];}
  return {
    group,
    setBoard(board){
      clear();
      if(board.ports.length){
        meshes=parts.map(([geometry,material,name])=>{
          const mesh=new THREE.InstancedMesh(geometry,material,board.ports.length);
          mesh.name=name;mesh.userData.gtaoIgnore=material===pool;mesh.raycast=()=>{};group.add(mesh);return mesh;
        });
        const pose=new THREE.Object3D();
        board.ports.forEach((port,i)=>{
          const {x,z,angle}=beacon(board,port);
          pose.position.set(x,.203,z);pose.rotation.y=angle;pose.scale.setScalar(.72);pose.updateMatrix();
          meshes[0].setMatrixAt(i,pose.matrix);meshes[1].setMatrixAt(i,pose.matrix);
          pose.position.y=.211;pose.scale.setScalar(1);pose.updateMatrix();meshes[2].setMatrixAt(i,pose.matrix);
          if(i===0)lights[0].position.set(x,.425,z);
          if(i===Math.floor(board.ports.length/2))lights[1].position.set(x,.425,z);
        });
        for(const mesh of meshes){mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();}
      }
      update();
    },
    setNight(value,{lowPower=false,warmth:amount=value}={}){
      warmth=THREE.MathUtils.clamp(amount,0,1);low=lowPower;update();
    },
    dispose(){
      clear();group.removeFromParent();group.clear();
      for(const [geometry,material] of parts){geometry.dispose();material.dispose();}
      for(const light of lights)light.dispose();
    },
  };
}
