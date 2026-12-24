import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {configureGLTFLoader} from '../src/visuals/model-byte-cache.js';
import {terrain} from '../src/terrain.js';
import {resourceIllustration} from '../src/icons.js';
import {alignTerrainPalette,TERRAIN_SURFACE} from '../src/visuals/terrain-readability.js';
import {BoardModels,TERRAIN_URL,TERRAIN_LOD_URL} from '../src/visuals/board-models.js';
import {COLORS} from '../shared/board.js';
import {createHomeExample} from '../src/home-showcase.js';
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const parse=async file=>{const b=await readFile(new URL('../public'+file,import.meta.url));return configureGLTFLoader(new GLTFLoader()).parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');};
const mapping={forest:'wood',clay:'brick',sheep:'sheep',wheat:'wheat',ore:'ore',desert:'desert'};
const colors={wood:'#397456',brick:'#ae674a',sheep:'#66863e',wheat:'#a28027',ore:'#637e8c'};

test('resource and feedback tokens match both design records without changing player identity colors',async()=>{
 const css=await read('src/tokens.css'),design=await read('DESIGN.md'),json=JSON.parse(await read('.impeccable/design.json'));
 const values=Object.fromEntries([...css.split('@media')[0].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m=>[m[1],m[2]]));
 assert.deepEqual(json.extensions.tokens,values);
 for(const [r,value]of Object.entries({...colors,'feedback-gain':'#c99b3f','feedback-robber':'#493e57','feedback-select':'#c99b3f'})){
  assert.equal(values['--'+r],value);assert.ok(design.includes(`  ${r}: "${value}"`));
 }
 assert.deepEqual(terrain,{wood:0x477e5f,brick:0xb97854,sheep:0x7d9c4f,wheat:0xb08f31,ore:0x6d8794,desert:0xdfc88d});
 for(const [r,value]of Object.entries(terrain))assert.equal(json.extensions.terrainPalette[r],'#'+value.toString(16));
 assert.deepEqual(COLORS,['#e57c54','#5997d0','#e6bd55','#ae8bca','#52a57b','#a47b54']);
 assert.equal(createHomeExample('#123456').players[0].color,'#123456');
 assert.match(await read('src/main.js'),/createHomeExample\(getComputedStyle\(document.documentElement\).getPropertyValue\('--accent'\)/);
 assert.match(await read('src/ui/table.tsx'),/owner\?\.color \|\| "var\(--line\)"/);
});

test('standalone resource illustrations carry token main fills and keep recognizable detail',()=>{
 for(const [r,value]of Object.entries(colors)){
  const svg=resourceIllustration(r);assert.ok(svg.includes(`fill="${value}"`),r+' has its main resource color');
  assert.ok(new Set([...svg.matchAll(/(?:fill|stroke)="(#[a-f0-9]+)"/g)].map(m=>m[1])).size>=4,r+' retains light and shade');
  assert.ok(!svg.includes('var('),'standalone image/canvas textures must resolve their own fills');
 }
 assert.ok(resourceIllustration('sheep').includes('fill="#fffdf0"'),'sheep keep white wool');
 assert.ok(resourceIllustration('wood').includes('fill="#8e6240"'),'trees keep brown trunks');
});

test('all 34 v11 variants keep the baked palette and UVs through palette alignment',async()=>{
 for(const base of [TERRAIN_URL,TERRAIN_LOD_URL]){
  const files=await readdir(new URL('../public'+base,import.meta.url));
  assert.equal(files.length,17);
  for(const file of files){
   const {scene}=await parse(base+file),resource=file.match(/catan_terrain_([a-z]+)_/)[1],before=[];
   scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const {position,uv,color}=mesh.geometry.attributes;
    assert.equal(color,undefined);
    before.push({mesh,positions:position.array.slice(),indices:mesh.geometry.index.array.slice(),uvs:uv.array.slice(),map:mesh.material.map});
   });
   alignTerrainPalette(scene,resource);
   alignTerrainPalette(scene,resource);
   assert.equal(scene.userData.terrainPalette,mapping[resource]);
   const disposable=new Set();
   for(const {mesh,positions,indices,uvs,map} of before){
    assert.ok(map?.isTexture);
    assert.equal(mesh.material.map,map);
    assert.deepEqual(mesh.geometry.attributes.position.array,positions);
    assert.deepEqual(mesh.geometry.index.array,indices);
    assert.deepEqual(mesh.geometry.attributes.uv.array,uvs);
    disposable.add(mesh.geometry).add(mesh.material);
    for(const value of Object.values(mesh.material))if(value?.isTexture)disposable.add(value);
   }
   for(const resource of disposable)resource.dispose();
  }
 }
});

test('legacy palette alignment recolors the top and keeps earth rims and authored accents',()=>{
 const scene=new THREE.Group(),material=new THREE.MeshStandardMaterial({vertexColors:true});
 function mesh(name,heights,colors){
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(heights.flatMap(y=>[0,y,0]),3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors.flatMap(color=>color.toArray()),3));
  const object=new THREE.Mesh(geometry,material);
  object.name='catan_terrain_wheat_01_'+name;
  scene.add(object);
  return geometry.attributes.color;
 }
 const shade=new THREE.Color(0xbf9c43),rim=new THREE.Color(0x784a2d),plaster=new THREE.Color(0xfff0cb).multiplyScalar(.7);
 const ground=mesh('ground',[TERRAIN_SURFACE,TERRAIN_SURFACE,.1],[shade,shade.clone().multiplyScalar(.65),rim]);
 const decoration=mesh('decoration',[.3,.4],[shade,plaster]);
 const rgb=new THREE.Color(),hsl={};
 alignTerrainPalette(scene,'wheat');
 const color=attribute=>rgb.fromBufferAttribute(attribute,0).getHSL(hsl,THREE.SRGBColorSpace).h;
 const target=new THREE.Color(terrain.wheat).getHSL({},THREE.SRGBColorSpace);
 assert.ok(Math.abs(color(ground)-target.h)<1e-5);
 const shadeHue=shade.getHSL({},THREE.SRGBColorSpace).h;
 assert.ok(Math.abs(color(decoration)-(shadeHue+(target.h-shadeHue)*.32))<1e-5);
 assert.ok(ground.getX(0)>ground.getX(1));
 assert.equal(ground.getX(2),Math.fround(rim.r));
 assert.deepEqual(Array.from(decoration.array.slice(3)),plaster.toArray().map(Math.fround));
 const once=ground.array.slice();
 alignTerrainPalette(scene,'wheat');
 assert.deepEqual(ground.array,once);
 for(const mesh of scene.children)mesh.geometry.dispose();
 material.dispose();
});

test('normal GLB loading preserves baked maps and ORM factors on terrain instances',async()=>{
 const models=new BoardModels({Loader:class{loadAsync(url){return parse(url);}}}),url=TERRAIN_URL+'catan_terrain_forest_01.glb';
 await models.load(url);const scene=models.ready.get(url);assert.equal(scene.userData.terrainPalette,'wood');assert.equal(scene.userData.terrainReadability,'forest');
 const layer=new THREE.Group();assert.equal(models.add(layer,url,[{x:0,z:0}],{tileIds:[0]}),true);
 for(const {material} of layer.children){
  assert.equal(material.map.colorSpace,THREE.SRGBColorSpace);
  for(const slot of ['normalMap','roughnessMap','metalnessMap','aoMap']){
   assert.ok(material[slot]?.isTexture);
   assert.equal(material[slot].colorSpace,THREE.NoColorSpace);
  }
  assert.equal(material.roughness,1);
  assert.equal(material.metalness,1);
  assert.equal(material.aoMapIntensity,.85);
 }
 models.releaseLayer(layer);await models.dispose();
});

test('production, robber and port feedback resolve semantic colors instead of old inline hex colors',async()=>{
 const [commerce,overlays]=await Promise.all(['commerce','overlays'].map(layer=>read(`src/styles/${layer}.css`)));
 assert.match(overlays,/\.production-outline\s*\{[^}]*stroke:\s*var\(--feedback-gain\)/);
 assert.match(overlays,/\.robber-outline\s*\{[^}]*stroke:\s*var\(--feedback-robber\)/);
 assert.match(commerce,/\[data-port\]\[data-selected=true\]\s*\{[^}]*var\(--feedback-select\)/);
 assert.doesNotMatch(commerce+overlays,/#(?:f1c86e|92762e|493e57|d8ad58)\b/);
});
