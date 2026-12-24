import * as THREE from 'three';
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js';
import {CATAN_PHASES} from './vendor/catan-daylight.mjs';

const domes={
  day:{zenith:0x478edf,horizon:0xffe9c8,bounce:0x43bbb5,power:7.4,intensity:.51},
  dusk:{zenith:0x33346b,horizon:0xff9969,bounce:0x79452d,power:5.6,intensity:.44},
  night:{zenith:0x071531,horizon:0x45638f,bounce:0x372219,power:4.2,intensity:.38},
};

function capture(generator,phase){
  const domeScene=new THREE.Scene(),preset=domes[phase],key=CATAN_PHASES[phase];
  const material=new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,toneMapped:false,
    uniforms:{
      zenith:{value:new THREE.Color(preset.zenith)},horizon:{value:new THREE.Color(preset.horizon)},
      bounce:{value:new THREE.Color(preset.bounce)},source:{value:new THREE.Color(key.sunColor).multiplyScalar(preset.power)},
      direction:{value:new THREE.Vector3(...key.direction).normalize()},focus:{value:phase==='night'?160:38},
    },
    vertexShader:`varying vec3 ray;
      void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 ray;
      uniform vec3 zenith,horizon,bounce,source,direction;
      uniform float focus;
      void main(){
        vec3 d=normalize(ray);
        vec3 sky=mix(horizon,zenith,smoothstep(0.,.87,d.y));
        sky=mix(sky,bounce,smoothstep(0.,.52,-d.y));
        float box=pow(max(0.,dot(d,direction)),focus);
        gl_FragColor=vec4(sky*(.68+.44*exp(-abs(d.y)*12.))+source*box,1.);
      }`,
  });
  const geometry=new THREE.SphereGeometry(8,32,16);
  domeScene.add(new THREE.Mesh(geometry,material));
  try{return generator.fromScene(domeScene,0.04);}
  finally{geometry.dispose();material.dispose();}
}

function canCapture(renderer){
  try{
    return typeof renderer?.getContext==='function'&&Boolean(renderer.getContext())&&
      renderer.isWebGLRenderer&&typeof renderer.getRenderTarget==='function'&&
      (renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float'));
  }catch{return false;}
}

// Pre-filter each phase only once. Linear interpolation of matching CubeUV
// atlases avoids a lighting jump and never re-renders the dome during a fade.
export function createSeaSkyPMREM({renderer,scene,Generator=THREE.PMREMGenerator}){
  if(!canCapture(renderer))return {setState(){},dispose(){}};
  const generator=new Generator(renderer),targets=new Map();
  const previous=scene.environment,intensity=scene.environmentIntensity;
  let blend=null,quad=null,lastKey='',disposed=false;
  function get(phase){
    if(!targets.has(phase))targets.set(phase,capture(generator,phase));
    return targets.get(phase);
  }
  function crossfade(a,b,t){
    if(!blend){
      blend=new THREE.WebGLRenderTarget(a.width,a.height,{type:THREE.HalfFloatType,depthBuffer:false,
        colorSpace:THREE.LinearSRGBColorSpace});
      blend.texture.mapping=THREE.CubeUVReflectionMapping;
      quad=new FullScreenQuad(new THREE.ShaderMaterial({
        uniforms:{a:{value:null},b:{value:null},amount:{value:0}},
        depthTest:false,depthWrite:false,toneMapped:false,
        vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:`varying vec2 vUv;uniform sampler2D a,b;uniform float amount;
          void main(){gl_FragColor=mix(texture2D(a,vUv),texture2D(b,vUv),amount);}`,
      }));
    }
    const uniforms=quad.material.uniforms;
    uniforms.a.value=a.texture;uniforms.b.value=b.texture;uniforms.amount.value=t;
    const saved=renderer.getRenderTarget();
    try{renderer.setRenderTarget(blend);quad.render(renderer);}
    finally{renderer.setRenderTarget(saved);}
    return blend;
  }
  return {
    setState({from,to,mix}){
      if(disposed)return;
      scene.environmentIntensity=THREE.MathUtils.lerp(domes[from].intensity,domes[to].intensity,mix);
      const t=from===to?0:Math.round(mix*128)/128;
      const key=t===0?from:t===1?to:from+to+t;
      if(key===lastKey)return;
      const target=t===0?get(from):t===1?get(to):crossfade(get(from),get(to),t);
      scene.environment=target.texture;
      lastKey=key;
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      scene.environment=previous;scene.environmentIntensity=intensity;
      for(const target of targets.values())target.dispose();
      targets.clear();blend?.dispose();quad?.material.dispose();quad?.dispose();generator.dispose();
    },
  };
}
