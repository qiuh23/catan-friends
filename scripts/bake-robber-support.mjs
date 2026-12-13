// Run when support geometry, readability mapping or the robber footprint changes.
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {robberSupportPair} from '../src/visuals/robber.js';
import {enhanceTerrainReadability} from '../src/visuals/terrain-readability.js';

const root=new URL('../public/assets/v10/catan/variants/',import.meta.url),data={};
const loader=configureGLTFLoader(new GLTFLoader());
const highDir=new URL('models/',root),lodDir=new URL('lod/',root);
for(const file of (await readdir(highDir)).filter(file=>file.endsWith('.glb')).sort()){
  const resource=file.match(/catan_terrain_([a-z]+)_/)[1],asset=file.slice(0,-4);
  const [highBytes,lodBytes]=await Promise.all([readFile(new URL(file,highDir)),readFile(new URL(file,lodDir))]);
  const [highGltf,lodGltf]=await Promise.all([
    loader.parseAsync(highBytes.buffer.slice(highBytes.byteOffset,highBytes.byteOffset+highBytes.byteLength),''),
    loader.parseAsync(lodBytes.buffer.slice(lodBytes.byteOffset,lodBytes.byteOffset+lodBytes.byteLength),''),
  ]);
  enhanceTerrainReadability(highGltf.scene,resource,'high');
  enhanceTerrainReadability(lodGltf.scene,resource,'lod');
  const pairs=Array.from({length:6},(_,i)=>robberSupportPair(highGltf.scene,lodGltf.scene,i*Math.PI/3));
  const highPoses=pairs.map(p=>p.high),lodPoses=pairs.map(p=>p.lod);
  for(const [tier,poses]of [['high',highPoses],['lod',lodPoses]]){
    const obstruction=Math.max(...poses.map(pose=>pose.obstruction));
    if(obstruction>=1e-6)throw new Error(`${tier} ${asset} has obstruction ${obstruction}`);
  }
  data[asset]={
    sha256:createHash('sha256').update(highBytes).digest('hex'),
    poses:highPoses,
    lod:{sha256:createHash('sha256').update(lodBytes).digest('hex'),poses:lodPoses},
  };
}
await writeFile(new URL('../src/visuals/robber-support-data.js',import.meta.url),
  '// Baked from paired High and LOD terrain tiers after runtime readability mapping.\nexport const ROBBER_SUPPORT='+JSON.stringify(data,null,2)+';\n');
const poses=Object.values(data).flatMap(({poses,lod})=>[...poses,...lod.poses]);
console.log('Baked',Object.keys(data).length,'variants × 2 paired tiers × 6 rotations; maximum obstruction',Math.max(...poses.map(p=>p.obstruction)));
