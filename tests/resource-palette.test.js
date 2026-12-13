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

const craftedPaints={
 wheat:{plaster:0xfff0cb,terracotta:0x953e2b},
 ore:{oak:0x966037,crystal:0xffebb9},
 sheep:{wool:0xfff3d6},
 desert:{oasis:0x44d9c4},
};

// Authored paint is shaded by a scalar baked into linear RGB.
function matchesPaint(color,paint){
 const scale=color.r/paint.r;
 return scale>.2&&scale<=1.001&&Math.abs(color.g-scale*paint.g)<1e-6&&Math.abs(color.b-scale*paint.b)<1e-6;
}

test('all 34 V10 variants align biome surfaces and retain authored accent colors',async()=>{
 const color=new THREE.Color(),hsl={};
 for(const base of [TERRAIN_URL,TERRAIN_LOD_URL]){
  const files=await readdir(new URL('../public'+base,import.meta.url));
  assert.equal(files.length,17);
  for(const file of files){
   const {scene}=await parse(base+file),resource=file.match(/catan_terrain_([a-z]+)_/)[1],before=[];
   scene.traverse(m=>{if(m.isMesh)before.push({m,positions:m.geometry.attributes.position.array.slice(),indices:m.geometry.index.array.slice(),colors:m.geometry.attributes.color.array.slice()});});
   alignTerrainPalette(scene,resource);
   const target=new THREE.Color(terrain[mapping[resource]]).getHSL({},THREE.SRGBColorSpace);
   const paints=Object.entries(craftedPaints[resource]??{}).map(([name,hex])=>({name,color:new THREE.Color(hex),count:0}));
   let n=0,l=0,min=1,max=0,adjusted=0;
   for(const {m,positions,indices,colors:old}of before){
    const now=m.geometry.attributes.color,p=m.geometry.attributes.position,ground=m.name.endsWith('_ground');
    assert.deepEqual(p.array,positions,'palette preserves positions');
    assert.deepEqual(m.geometry.index.array,indices,'palette preserves indices');
    if(!ground&&(resource==='desert'||resource==='sheep'))assert.deepEqual(now.array,old);
    for(let i=0;i<now.count;i++){
     const original=color.fromArray(old,i*3),oldHue=original.getHSL({},THREE.SRGBColorSpace).h;
     const paint=ground?undefined:paints.find(entry=>matchesPaint(original,entry.color));
     const beforeColor=old.subarray(i*3,i*3+3),afterColor=now.array.subarray(i*3,i*3+3);
     if(paint||ground&&p.getY(i)<TERRAIN_SURFACE-1e-5||resource==='forest'&&!ground&&(oldHue<.20||oldHue>.48)){
      assert.deepEqual(afterColor,beforeColor,paint?.name??'earth rims and tree trunks');
      if(paint)paint.count++;
      continue;
     }
     color.fromBufferAttribute(now,i).getHSL(hsl,THREE.SRGBColorSpace);
     if(ground){
      assert.ok(Math.abs(hsl.h-target.h)<1e-5,file+' ground hue');
      l+=hsl.l;n++;min=Math.min(min,hsl.l);max=Math.max(max,hsl.l);
     }else if(afterColor.some((value,j)=>value!==beforeColor[j])){
      assert.ok(Math.abs(hsl.h-target.h)<=Math.abs(oldHue-target.h)+1e-6,file+' decoration hue');
      adjusted++;
     }
    }
   }
   assert.ok(n>0&&Math.abs(l/n-target.l)<1e-5,file+' ground lightness');
   assert.ok(max-min>.005,file+' retains facet shading');
   if(['forest','clay','wheat','ore'].includes(resource))assert.ok(adjusted>0,file+' aligns biome decoration');
   for(const paint of paints)assert.ok(paint.count>=3,file+' retains '+paint.name);
   const once=before.map(({m})=>m.geometry.attributes.color.array.slice());
   alignTerrainPalette(scene,resource);
   before.forEach(({m},i)=>{
    assert.deepEqual(m.geometry.attributes.color.array,once[i],'palette is idempotent');
    m.geometry.dispose();m.material.dispose();
   });
  }
 }
});

test('normal GLB loading applies the shared palette before creating terrain instances',async()=>{
 const models=new BoardModels({Loader:class{loadAsync(url){return parse(url);}}}),url=TERRAIN_URL+'catan_terrain_forest_01.glb';
 await models.load(url);const scene=models.ready.get(url);assert.equal(scene.userData.terrainPalette,'wood');assert.equal(scene.userData.terrainReadability,'forest');
 const layer=new THREE.Group();assert.equal(models.add(layer,url,[{x:0,z:0}],{tileIds:[0]}),true);
 for(const mesh of layer.children)assert.ok(mesh.geometry.attributes.color,'instances consume aligned vertex colors');
 models.releaseLayer(layer);await models.dispose();
});

test('production, robber and port feedback resolve semantic colors instead of old inline hex colors',async()=>{
 const [commerce,overlays]=await Promise.all(['commerce','overlays'].map(layer=>read(`src/styles/${layer}.css`)));
 assert.match(overlays,/\.production-outline\s*\{[^}]*stroke:\s*var\(--feedback-gain\)/);
 assert.match(overlays,/\.robber-outline\s*\{[^}]*stroke:\s*var\(--feedback-robber\)/);
 assert.match(commerce,/\[data-port\]\[data-selected=true\]\s*\{[^}]*var\(--feedback-select\)/);
 assert.doesNotMatch(commerce+overlays,/#(?:f1c86e|92762e|493e57|d8ad58)\b/);
});
