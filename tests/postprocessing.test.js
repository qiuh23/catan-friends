import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createPostprocessing,hdrSamples} from '../src/visuals/postprocessing.js';
import {createSeaSkyPMREM} from '../src/visuals/sea-sky-pmrem.js';
import {Board} from '../src/board3d.js';

function context(sizes=[2,4,8]){
  const gl={RENDERBUFFER:1,RGBA16F:2,SAMPLES:3,getExtension:()=>true,
    getInternalformatParameter(...args){
      assert.deepEqual(args,[1,2,3]);
      return new Int32Array(sizes);
    }};
  return {isWebGLRenderer:true,getContext:()=>gl,getPixelRatio:()=>2};
}
function expectDisposal(resources){
  const counts=new Map(resources.map(item=>[item,0]));
  for(const item of counts.keys())item.addEventListener('dispose',()=>counts.set(item,counts.get(item)+1));
  return ()=>{for(const [item,n] of counts)assert.equal(n,1,item.name||item.type);};
}

test('missing float targets, headless renderers and smooth bypass all passes',()=>{
  for(const renderer of [{},{getContext:()=>null},{getContext(){throw Error('lost');}},
    {getContext:()=>({})},{getContext:()=>({...context().getContext(),getExtension:()=>null})}]){
    assert.equal(hdrSamples(renderer),null);
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    let draws=0;renderer.render=(s,c)=>{assert.equal(s,scene);assert.equal(c,camera);draws++;};
    const fx=createPostprocessing({scene,camera,renderer});
    assert.equal(fx.composer,null);fx.render();fx.dispose();fx.dispose();fx.render();assert.equal(draws,1);
    const dome=createSeaSkyPMREM({scene,renderer});
    dome.setState({from:'day',to:'night',mix:.5});
    assert.equal(scene.environment,null);dome.dispose();
  }
  const fx=createPostprocessing({renderer:context(),quality:'smooth'});
  assert.equal(fx.composer,null);fx.dispose();
  assert.equal(hdrSamples(context()),4);
  assert.equal(hdrSamples(context([2])),2);
  assert.equal(hdrSamples(context([])),0);
  const renderer=context(),gl=renderer.getContext();
  gl.getInternalformatParameter=()=>{throw Error('MSAA unavailable');};
  assert.equal(hdrSamples(renderer),0);
});

for(const quality of ['standard','cinematic'])test(quality+' uses linear HDR, the correct pass order and releases GPU resources once',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const fx=createPostprocessing({renderer:context(),scene,camera,quality,width:811,height:517});
  const {composer}=fx,cinematic=quality==='cinematic';
  assert.deepEqual(composer.passes.map(p=>p.constructor.name),cinematic?
    ['RenderPass','GTAOPass','UnrealBloomPass','CinematicGradePass','OutputPass']:
    ['RenderPass','UnrealBloomPass','OutputPass']);
  assert.equal(composer.renderTarget1.texture.type,THREE.HalfFloatType);
  assert.equal(composer.renderTarget2.samples,4);
  assert.equal(composer.writeBuffer.samples,0);assert.equal(composer.writeBuffer.depthBuffer,false);
  const read=composer.readBuffer;
  assert.equal(composer.passes.filter(pass=>pass.needsSwap).length%2,0);
  assert.equal(read,composer.renderTarget2);
  const bloom=composer.passes[cinematic?2:1];
  assert.deepEqual([bloom.threshold,bloom.strength,bloom.radius],cinematic?[1.02,.22,.36]:[1.06,.16,.30]);
  const bloomSize=()=>[bloom.renderTargetBright.width,bloom.renderTargetBright.height];
  assert.deepEqual(bloomSize(),[203,129]);
  fx.setSize(1,1);assert.deepEqual(bloomSize(),[1,1]);
  fx.setSize(811,517);assert.deepEqual(bloomSize(),[203,129]);
  const resources=[composer.renderTarget1,composer.renderTarget2,composer.copyPass.material,
    bloom.materialHighPassFilter,bloom.renderTargetBright,bloom.blendMaterial,composer.passes.at(-1).material];
  if(cinematic){
    const ao=composer.passes[1];
    assert.deepEqual([ao.width,ao.height],[405,258]);
    fx.setSize(601,307);
    assert.deepEqual([ao.width,ao.height],[300,153]);
    for(const rt of [ao.normalRenderTarget,ao.gtaoRenderTarget,ao.pdRenderTarget])assert.deepEqual([rt.width,rt.height],[300,153]);
    assert.equal(ao.normalRenderTarget.depthTexture,ao.depthTexture);
    assert.deepEqual(['radius','distanceExponent','thickness','scale'].map(k=>ao.gtaoMaterial.uniforms[k].value),[.25,1.8,.72,.95]);
    assert.equal(ao.gtaoMaterial.defines.SAMPLES,9);assert.equal(ao.pdMaterial.defines.SAMPLES,8);assert.equal(ao.blendIntensity,.58);
    fx.setSize(1,1);assert.deepEqual([ao.width,ao.height],[1,1]);
    resources.push(fx.grade.material,ao.gtaoMaterial,ao.blendMaterial,ao.normalMaterial,ao.pdMaterial,ao.copyMaterial,
      ao.gtaoNoiseTexture,ao.pdNoiseTexture,ao.normalRenderTarget,ao.gtaoRenderTarget,ao.pdRenderTarget);
    const ignored=new THREE.Group(),absent=new THREE.Group(),solid=new THREE.Group();
    absent.visible=false;absent.userData.gtaoIgnore=ignored.userData.gtaoIgnore=true;
    const line=new THREE.Line();
    scene.add(ignored,absent,solid,line);
    const interrupted={getClearColor(){
      assert.ok(!ignored.visible&&!absent.visible&&solid.visible);
      throw Error('interrupted');
    }};
    assert.throws(()=>ao.render(interrupted),/interrupted/);
    assert.ok(ignored.visible&&!absent.visible&&solid.visible&&line.visible);
    line.geometry.dispose();line.material.dispose();
  }
  const verify=expectDisposal(resources);
  fx.dispose();fx.dispose();verify();
});

test('orthographic AO uses parallel rays, and zoom or placement protects the board from edge blur',()=>{
  const camera=new THREE.OrthographicCamera(-4,4,4,-4,.1,60),scene=new THREE.Scene();
  const fx=createPostprocessing({renderer:context(),scene,camera});
  assert.doesNotMatch(fx.composer.passes[1].gtaoMaterial.fragmentShader,/viewDir = normalize\(-viewPos/);
  const b=Object.assign(Object.create(Board.prototype),{postprocessing:fx,board:{vertices:[{x:0,z:0}]},
    camera,controls:{target:new THREE.Vector3()},fitDistance:10,pointers:new Set()});
  camera.position.z=10;assert.equal(b.tiltShift(true),1);
  camera.position.z=9;assert.ok(b.tiltShift(true)>0&&b.tiltShift(false)<1);
  camera.position.z=7;assert.equal(b.tiltShift(true),0);
  camera.position.z=10;b.mode='road';assert.equal(b.tiltShift(true),0);
  fx.dispose();
});

test('phase domes cache three captures, crossfade in linear CubeUV and restore the original environment',()=>{
  const scene=new THREE.Scene(),original=scene.environment=new THREE.Texture();
  scene.environmentIntensity=.91;
  const targets=[],domeParts=[],renders=[];
  let released=0,bound=null;
  class Generator{
    fromScene(dome,sigma){
      assert.equal(sigma,.04);
      const mesh=dome.children[0];
      assert.equal(mesh.material.side,THREE.BackSide);
      const verify=expectDisposal([mesh.geometry,mesh.material]);domeParts.push(verify);
      const target=new THREE.WebGLRenderTarget(32,32);
      targets.push(target);return target;
    }
    dispose(){released++;}
  }
  const renderer={...context(),extensions:{has:()=>true},getRenderTarget:()=>bound,
    setRenderTarget:target=>{bound=target;},render(mesh){renders.push([bound,mesh.material]);}};
  const env=createSeaSkyPMREM({renderer,scene,Generator});
  const phase=(from,to=from,mix=1)=>env.setState({from,to,mix});
  phase('day');assert.equal(scene.environment,targets[0].texture);
  const day=scene.environmentIntensity;
  phase('day','dusk',.5);phase('day','dusk',.5);
  assert.equal(renders.length,1);assert.equal(scene.environment.mapping,THREE.CubeUVReflectionMapping);
  assert.equal(bound,null);assert.ok(scene.environmentIntensity<day);
  phase('dusk');assert.equal(scene.environment,targets[1].texture);
  phase('night');assert.equal(scene.environment,targets[2].texture);
  phase('day');assert.equal(targets.length,3);
  const verify=expectDisposal([...targets,...renders[0]]);
  env.dispose();env.dispose();verify();domeParts.forEach(check=>check());
  assert.equal(released,1);assert.equal(scene.environment,original);assert.equal(scene.environmentIntensity,.91);
  original.dispose();
});

test('consecutive frames keep MSAA on the scene draw and hide overlays only during normal capture',()=>{
  for(const quality of ['cinematic','standard']){
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
    const overlay=new THREE.Group();overlay.userData.gtaoIgnore=true;scene.add(overlay);
    const draws=[];
    let bound=null,resets=0;
    const renderer={
      ...context(),outputColorSpace:THREE.SRGBColorSpace,toneMapping:THREE.AgXToneMapping,toneMappingExposure:1.04,
      info:{autoReset:true,reset(){resets++;}},
      getRenderTarget:()=>bound,setRenderTarget(target){bound=target;},
      getClearColor:c=>c.set(0),getClearAlpha:()=>1,setClearAlpha(){},setClearColor(){},clear(){},
      render(subject){
        if(subject===scene)draws.push([bound.samples,bound.depthBuffer,overlay.visible]);
        else if(!scene.overrideMaterial)assert.equal(overlay.visible,true);
      },
    };
    const fx=createPostprocessing({renderer,scene,camera,quality,width:1280,height:720});
    try{
      const frame=quality==='cinematic'?[[4,true,true],[0,true,false]]:[[4,true,true]];
      fx.render(.8);fx.render(0);
      assert.deepEqual(draws,[...frame,...frame]);
      assert.equal(bound,null);assert.equal(resets,2);assert.equal(renderer.info.autoReset,true);
      const output=fx.composer.passes.at(-1);
      assert.ok(output.renderToScreen);
      assert.ok('AGX_TONE_MAPPING' in output.material.defines);
      assert.ok('SRGB_TRANSFER' in output.material.defines);
      assert.equal(output.uniforms.toneMappingExposure.value,1.04);
      if(fx.grade)assert.equal(fx.grade.uniforms.uTiltShift.value,0);
    }finally{fx.dispose();}
  }
});
