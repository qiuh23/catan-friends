import {buildCoastSdfTexture,COAST_DISTANCE_RANGE} from '../coastline.js';

const PRESETS={
  day:{deep:'#1f5a87',mid:'#2d829e',shallow:'#5ab8b2',wetSand:'#b49f72',foam:'#f2f7f4',spec:'#fff3da'},
  dusk:{deep:'#21375c',mid:'#3c5d7e',shallow:'#5f8c96',wetSand:'#8c735a',foam:'#f6d7bd',spec:'#ffbe7d'},
  night:{deep:'#0b1f3b',mid:'#143459',shallow:'#1f546d',wetSand:'#304352',foam:'#8ab8d0',spec:'#cfe4ff'},
};
const vertexShader=`
varying vec3 vWorld;
varying float vNormalY;
void main(){
  vec4 world=modelMatrix*vec4(position,1.);
  vWorld=world.xyz;vNormalY=normal.y;
  gl_Position=projectionMatrix*viewMatrix*world;
}`;
const fragmentShader=`
varying vec3 vWorld;
varying float vNormalY;
uniform sampler2D uCoast;
uniform float uRadius,uHasCoast;
uniform vec2 uCenter;
uniform vec3 uDeep,uMid,uShallow,uWetSand,uFoam;
#ifndef SEA_STATIC
  uniform float uTime;
  uniform vec3 uLightDirection,uSpec;
#endif
void main(){
  vec2 p=vWorld.xz-uCenter;
  float dist,nearDist;
  #ifndef SEA_STATIC
    vec2 outward;
  #endif
  if(uHasCoast>.5){
    vec4 coast=texture2D(uCoast,p/(2.*uRadius)+.5);
    dist=(coast.r-.5)*${(2*COAST_DISTANCE_RANGE).toFixed(1)};
    nearDist=coast.g*.95;
    #ifndef SEA_STATIC
      outward=coast.ba*2.-1.;
    #endif
  }else{
    float r=length(p);
    dist=r-.68*uRadius;
    nearDist=clamp(dist,0.,.95);
    #ifndef SEA_STATIC
      outward=p/max(r,.001);
    #endif
  }
  #ifndef SEA_STATIC
    // Keep derivative evaluation uniform across the top and pedestal.
    float aa=max(fwidth(dist)*.65,.009);
  #endif
  vec3 color=uDeep*.72;
  if(vNormalY>=.5){
    color=mix(uWetSand,uShallow,smoothstep(-.045,.19,dist));
    color=mix(color,uMid,smoothstep(.20,.95,nearDist));
    float depth=smoothstep(.72,1.85,dist);
    color=mix(color,uDeep,depth);
    color*=mix(vec3(.86,1.08,1.02),vec3(.79,.86,1.09),depth);
    #ifdef SEA_STATIC
      float foam=(1.-smoothstep(.006,.030,abs(dist-.085)))*.24;
      color=mix(color,uFoam,foam);
    #else
      float t=uTime;
      vec2 swell=sin(vec2(dot(p,vec2(4.2,2.1)),dot(p,vec2(-2.8,6.4)))+t*vec2(.82,-.61));
      vec2 ripple=sin(vec2(dot(p,vec2(18.,-9.)),dot(p,vec2(7.,23.)))+swell.yx*1.6+t*vec2(-1.7,1.36));
      vec2 slope=.048*swell+.022*ripple;
      vec3 n=normalize(vec3(slope.x,1.,slope.y));
      vec3 view=normalize(cameraPosition-vWorld);
      float fresnel=pow(1.-clamp(dot(view, n), 0., 1.),3.);
      float facing=clamp(dot(n,normalize(view+uLightDirection)),0.,1.);
      float glint=pow(facing,110.);
      float sparkle=smoothstep(.86,1.,ripple.x*ripple.y)*smoothstep(.35,.95,swell.x*swell.y);
      float twilight=1.-smoothstep(.025,.09,uDeep.g);
      vec3 sheen=mix(uSpec,vec3(1.,.48,.15),twilight*.72);
      float along=dot(p,vec2(-outward.y,outward.x));
      float lace=sin(along*6.+t*.7+swell.y);
      float shore=dist+.015*lace+.009*ripple.x;
      float crest1=abs(shore-.088-.042*sin(t*1.15+along*.8));
      float crest2=abs(shore-.245-.066*sin(t*.89+along*.66+.45*swell.x));
      float gaps=smoothstep(-.76,.42,lace*.5+ripple.y*.32+swell.x*.55);
      float foam=(1.-smoothstep(.008,.017+aa,crest1))*(.32+.34*gaps)
                +(1.-smoothstep(.005,.013+aa,crest2))*.43*gaps;
      color*=1.+.022*swell.x*swell.y+.010*ripple.y;
      color+=sheen*(pow(facing,28.)*.045+fresnel*.046+glint*.19)+uSpec*sparkle*.11;
      color=mix(color,uFoam,min(foam,.84));
    #endif
  }
  gl_FragColor=vec4(color,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createCatanSeaMaterial(THREE,{radius=5.8,center=[0,0],phase='day'}={}){
  if(!(radius>0)||!Number.isFinite(radius)||!Array.isArray(center)||center.length!==2||!center.every(Number.isFinite))throw new TypeError('positive radius and finite center[x,z] required');
  const uniforms={uRadius:{value:radius},uCenter:{value:new THREE.Vector2(...center)},
    uCoast:{value:null},uHasCoast:{value:0},uLightDirection:{value:new THREE.Vector3(-6,10,-7).normalize()},
    uTime:{value:0},uMotion:{value:1}};
  const palette=Object.keys(PRESETS.day).map(key=>{
    const uniform={value:new THREE.Color()};
    uniforms['u'+key[0].toUpperCase()+key.slice(1)]=uniform;
    return [key,uniform];
  });
  const material=new THREE.ShaderMaterial({name:'CatanSea',uniforms,vertexShader,fragmentShader,toneMapped:true});
  const target=new THREE.Color();
  let state,disposed=false,coastBoard=null;
  function setState(next){
    if(disposed)return;
    const {from,to,mix}='phase' in next?{from:next.phase,to:next.phase,mix:1}:next;
    if(!Object.hasOwn(PRESETS,from)||!Object.hasOwn(PRESETS,to)||!Number.isFinite(mix)||mix<0||mix>1)throw new RangeError('valid phase or from/to/mix required');
    for(const [key,u] of palette)u.value.set(PRESETS[from][key]).lerp(target.set(PRESETS[to][key]),mix);
    state={from,to,mix};
  }
  function setCoastline(board,nextRadius=uniforms.uRadius.value){
    if(disposed)return;
    if(!(nextRadius>0)||!Number.isFinite(nextRadius))throw new RangeError('positive radius required');
    const texture=board?buildCoastSdfTexture(THREE,board,{radius:nextRadius,center}):null;
    uniforms.uRadius.value=nextRadius;
    uniforms.uCoast.value?.dispose();uniforms.uCoast.value=texture;
    uniforms.uHasCoast.value=texture?1:0;coastBoard=texture?board:null;
  }
  function setRadius(value){
    if(disposed)return;
    if(!(value>0)||!Number.isFinite(value))throw new RangeError('positive radius required');
    if(uniforms.uRadius.value===value)return;
    setCoastline(coastBoard,value);
  }
  setState({phase});
  return {material,setState,setRadius,setCoastline,
    setLightDirection(v){if(!disposed)uniforms.uLightDirection.value.copy(v).normalize();},
    setTime(seconds){if(!disposed&&uniforms.uMotion.value)uniforms.uTime.value=seconds;},
    setFrozen(frozen){
      const motion=frozen?0:1;
      if(disposed||uniforms.uMotion.value===motion)return;
      uniforms.uMotion.value=motion;
      if(frozen)material.defines.SEA_STATIC=1;
      else delete material.defines.SEA_STATIC;
      material.needsUpdate=true;
    },
    getState:()=>({...state,disposed}),
    dispose(){if(disposed)return;setCoastline(null);disposed=true;material.dispose();},
  };
}
