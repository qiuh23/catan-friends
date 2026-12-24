import {NoColorSpace,SRGBColorSpace} from 'three';
import {TERRAIN_SURFACE} from './terrain-readability.js';

// Ground and decoration each own their PBR response. Heights are in board units
// after the readability pass, colors are GLTFLoader's linear vertex colors.
const surfaces={
  forest:{ground:[.84,0],decoration:[.88,0],contact:[.74,.15]},
  clay:{ground:[.86,0],decoration:[.90,0],contact:[.78,.12]},
  sheep:{ground:[.85,0],decoration:[.92,0],contact:[.80,.08]},
  wheat:{ground:[.78,.02],decoration:[.62,.04],contact:[.80,.08]},
  ore:{ground:[.68,.08],decoration:[.48,.22],contact:[.76,.14]},
  desert:{ground:[.80,.02],decoration:[.76,.03],contact:[.82,.08]},
};
function smooth(t){
  t=Math.min(1,Math.max(0,t));
  return t*t*(3-2*t);
}

function sampleFootprints(meshes){
  // Average vertices in .04-unit cells so dense rocks and sparse stalks have the
  // same contact radius. Index those centers by the maximum influence radius.
  const cells=new Map(),buckets=new Map();
  const key=(x,z)=>x+1024*z;
  for(const mesh of meshes){
    if(!mesh.name.endsWith('_decoration'))continue;
    const p=mesh.geometry.attributes.position;
    for(let i=0;i<p.count;i++){
      const y=p.getY(i)-TERRAIN_SURFACE;
      if(y<-.01||y>.09)continue;
      const x=p.getX(i),z=p.getZ(i),id=key(Math.floor(x/.04),Math.floor(z/.04));
      if(!cells.has(id))cells.set(id,{x:0,z:0,count:0});
      const cell=cells.get(id);cell.x+=x;cell.z+=z;cell.count++;
    }
  }
  for(const cell of cells.values()){
    cell.x/=cell.count;cell.z/=cell.count;
    const id=key(Math.floor(cell.x/.22),Math.floor(cell.z/.22));
    if(!buckets.has(id))buckets.set(id,[]);
    buckets.get(id).push(cell);
  }
  return (x,z)=>{
    let squared=.22**2;
    const bx=Math.floor(x/.22),bz=Math.floor(z/.22);
    for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
      const bucket=buckets.get(key(bx+j,bz+k));
      if(bucket)for(const p of bucket)squared=Math.min(squared,(x-p.x)**2+(z-p.z)**2);
    }
    return .80+.20*smooth((Math.sqrt(squared)-.04)/.18);
  };
}

export function enhanceTerrainSurface(scene,resource){
  const spec=surfaces[resource];
  if(!spec||scene.userData.terrainSurface)return [];
  const meshes=[],materials=[];
  scene.traverse(o=>{if(o.isMesh&&/_(ground|decoration)$/.test(o.name))meshes.push(o);});
  const legacyMeshes=meshes.filter(mesh=>!mesh.material.map);
  const footprint=legacyMeshes.length?sampleFootprints(legacyMeshes):null;
  for(const mesh of meshes){
    const ground=mesh.name.endsWith('_ground'),material=mesh.material.clone();
    mesh.material=material;materials.push(material);
    if(material.map){
      material.map.colorSpace=SRGBColorSpace;
      for(const key of ['normalMap','roughnessMap','metalnessMap','aoMap']){
        if(material[key])material[key].colorSpace=NoColorSpace;
      }
      material.aoMapIntensity=.85;
      continue;
    }
    [material.roughness,material.metalness]=ground?spec.ground:spec.decoration;
    const geometry=mesh.geometry,{position,normal,color}=geometry.attributes;
    if(!color)continue;
    if(!geometry.boundingBox)geometry.computeBoundingBox();
    const bottom=geometry.boundingBox.min.y,lip=TERRAIN_SURFACE-.015;
    for(let i=0;i<position.count;i++){
      const y=position.getY(i),ny=normal.getY(i);
      let ao;
      if(ground){
        if(y<lip)ao=.82+.18*smooth((y-bottom)/Math.max(.001,lip-bottom));
        else ao=footprint(position.getX(i),position.getZ(i))*(.90+.10*smooth((ny+1)/1.90));
      }else{
        const [floor,range]=spec.contact;
        ao=floor+(1-floor)*smooth((y-TERRAIN_SURFACE)/range);
        if(resource==='forest'&&ny<-.1)ao*=.85;
        if(resource==='clay'&&ny<-.25)ao*=.86;
        // Aligned ore has three tones; only the vein exceeds .40 in linear RGB.
        if(resource==='ore'&&ny<.15&&Math.max(color.getX(i),color.getY(i),color.getZ(i))<.40)ao*=.86;
      }
      ao=Math.max(.74,ao);
      color.setXYZ(i,color.getX(i)*ao,color.getY(i)*ao,color.getZ(i)*ao);
    }
    color.needsUpdate=true;
  }
  scene.userData.terrainSurface=resource;
  return materials;
}
