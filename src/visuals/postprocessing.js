import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {normalizeQuality} from '../graphics-quality.js';

// null means there is no usable HDR target. Zero samples still supports HDR.
export function hdrSamples(renderer){
  let gl;
  try{
    gl=renderer?.getContext?.();
    if(!gl||gl.RGBA16F==null||!gl.getInternalformatParameter||
      !(gl.getExtension('EXT_color_buffer_float')||gl.getExtension('EXT_color_buffer_half_float')))return null;
  }catch{return null;}
  try{
    const sizes=gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES);
    const maxSamples=Math.max(0,...sizes);
    return Number.isInteger(maxSamples)?Math.min(4,maxSamples):0;
  }catch{return 0;}
}

export class CinematicGradePass extends ShaderPass {
  constructor(){
    super({
      name:'CinematicGradePass',
      uniforms:{tDiffuse:{value:null},uTexel:{value:new THREE.Vector2()},uTiltShift:{value:0},
        uSharpBand:{value:new THREE.Vector2(.12,.88)}},
      vertexShader:`
        varying vec2 vUv;
        void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader:`
        varying vec2 vUv;
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel,uSharpBand;
        uniform float uTiltShift;
        void main(){
          vec4 base=texture2D(tDiffuse,vUv);
          float edge=abs(vUv.y-.5);
          float outside=max(uSharpBand.x-vUv.y,vUv.y-uSharpBand.y);
          float tilt=uTiltShift*smoothstep(.36,.50,edge)*smoothstep(0.,.025,outside);
          vec3 c=base.rgb;
          if(tilt>0.){
            vec2 d=uTexel*1.65*tilt;
            vec3 soft=texture2D(tDiffuse,vUv+d).rgb+texture2D(tDiffuse,vUv-d).rgb
                     +texture2D(tDiffuse,vUv+vec2(d.x,-d.y)).rgb+texture2D(tDiffuse,vUv-vec2(d.x,-d.y)).rgb;
            c=mix(c,soft*.25,.64*tilt);
          }
          vec2 p=vUv*2.-1.;
          float vignette=1.-.09*smoothstep(.45,2.,dot(p,p));
          float luma=dot(c,vec3(.2126,.7152,.0722));
          c=mix(vec3(luma),c,1.045);
          c*=1.+.038*(luma-.18)/(luma+.18);
          gl_FragColor=vec4(c*vec3(1.012,1.,.986)*vignette,1.);
        }`,
    });
  }
  setSize(w,h){this.uniforms.uTexel.value.set(1/w,1/h);}
}

function halfSize(n){return Math.max(1,Math.floor(n*.5));}

function createOcclusion(scene,camera,w,h){
  const ao=new GTAOPass(scene,camera,halfSize(w),halfSize(h));
  ao.updateGtaoMaterial({radius:.25,distanceExponent:1.8,thickness:.72,scale:.95,samples:9});
  ao.updatePdMaterial({samples:8});
  ao.blendIntensity=.58;
  if(camera.isOrthographicCamera){
    ao.gtaoMaterial.fragmentShader=ao.gtaoMaterial.fragmentShader.replace('vec3 viewDir = normalize(-viewPos.xyz);',
      'vec3 viewDir = vec3(0.0, 0.0, 1.0);');
  }
  // Both addPass and every resize forward full physical dimensions.
  const resize=ao.setSize.bind(ao);
  ao.setSize=(width,height)=>resize(halfSize(width),halfSize(height));
  // Scope visibility changes to r186's G-buffer draw. Its fullscreen
  // denoise/composite stages and the following bloom see the normal scene.
  const renderNormals=ao._renderOverride.bind(ao),hidden=[];
  const hide=object=>{
    if(object.userData.gtaoIgnore){hidden.push(object);object.visible=false;}
  };
  ao._renderOverride=(...args)=>{
    const previous=scene.overrideMaterial;
    try{
      scene.traverseVisible(hide);
      renderNormals(...args);
    }catch(error){
      ao._restoreVisibility();
      throw error;
    }finally{
      scene.overrideMaterial=previous;
      for(const object of hidden)object.visible=true;
      hidden.length=0;
    }
  };
  return ao;
}

// Use physical drawing-buffer dimensions throughout, including fractional DPR.
export function createPostprocessing({renderer,scene,camera,quality,width=1,height=1}){
  const tier=normalizeQuality(quality),cinematic=tier==='cinematic';
  const samples=tier==='smooth'?null:hdrSamples(renderer);
  let composer=null,grade=null,disposed=false;
  if(samples!==null&&renderer.isWebGLRenderer&&typeof renderer.getPixelRatio==='function'){
    const target=new THREE.WebGLRenderTarget(width,height,{type:THREE.HalfFloatType,samples});
    composer=new EffectComposer(renderer,target);
    // RenderPass always starts in readBuffer. Only that scene draw needs
    // MSAA and depth. GTAO + grade swap twice, standard never swaps.
    composer.writeBuffer.samples=0;
    composer.writeBuffer.depthBuffer=false;
    composer.setPixelRatio(1);
    composer.addPass(new RenderPass(scene,camera));
    if(cinematic)composer.addPass(createOcclusion(scene,camera,width,height));
    // Bloom halves its input again for the first bright and blur targets.
    const bloom=new UnrealBloomPass(new THREE.Vector2(halfSize(width),halfSize(height)),
      cinematic?.22:.16,cinematic?.36:.30,cinematic?1.02:1.06);
    const resizeBloom=bloom.setSize.bind(bloom);
    bloom.setSize=(w,h)=>resizeBloom(halfSize(w),halfSize(h));
    composer.addPass(bloom);
    if(cinematic){
      grade=new CinematicGradePass();
      composer.addPass(grade);
    }
    const output=new OutputPass();
    output.needsSwap=false; // screen output cannot become next frame's input
    composer.addPass(output);
  }
  return {
    composer,grade,
    setSize(w,h){if(!disposed)composer?.setSize(w,h);},
    render(tilt=0){
      if(disposed)return;
      if(!composer)return renderer.render(scene,camera);
      if(grade)grade.uniforms.uTiltShift.value=tilt;
      // Preserve full-frame diagnostics instead of reporting one output triangle.
      const info=renderer.info,reset=info?.autoReset;
      if(reset){info.reset();info.autoReset=false;}
      try{composer.render();}
      finally{if(reset)info.autoReset=true;}
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      if(!composer)return;
      for(const pass of composer.passes){
        // r186 GTAO.dispose owns normal/gtao/pd targets (including depth),
        // pdMaterial and copyMaterial. Release the omitted resources once.
        pass.dispose();
        if(pass instanceof GTAOPass){
          pass.gtaoMaterial.dispose();
          pass.blendMaterial.dispose();
          pass.depthRenderTarget?.dispose();
        }
        if(pass instanceof UnrealBloomPass)pass.materialHighPassFilter.dispose();
      }
      // Includes renderTarget1, renderTarget2 and the internal copy pass.
      composer.dispose();
    },
  };
}
