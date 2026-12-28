import {buildCoastSdfTexture,COAST_DISTANCE_RANGE} from '../coastline.js';

import {PHASE_WARMTH} from '../day-night.js';

const PRESETS={
  day:{deep:'#103e80',mid:'#087ca8',shallow:'#38cbbc',wetSand:'#dbb36a',foam:'#f2f7f4',spec:'#fff3da'},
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
uniform vec3 uDeep,uMid,uShallow,uWetSand,uFoam,uHorizon,uZenith;
#ifndef SEA_STATIC
  uniform float uTime,uWarmth;
  uniform vec3 uLightDirection,uSpec;
  uniform vec4 uNightLights[12];
  uniform int uNightLightCount;
  const mat2 turn=mat2(.8,.6,-.6,.8);

  float hashCell(vec2 p){
    vec3 h=fract(p.xyx*vec3(.1031,.1030,.0973));
    h+=dot(h,h.yzx+33.33);
    return fract((h.x+h.y)*h.z);
  }
  // Value noise plus its analytic gradient, so wave slopes need no extra taps.
  vec3 field(vec2 p){
    vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);
    float a=hashCell(i),b=hashCell(i+vec2(1.,0.)),c=hashCell(i+vec2(0.,1.));
    float k=hashCell(i+1.)-b-c+a;
    return vec3(a+dot(vec2(b-a,c-a),u)+k*u.x*u.y,6.*f*(1.-f)*(vec2(b-a,c-a)+k*u.yx));
  }
  vec3 fbm(vec2 p,float t){
    vec3 a=field(p+vec2(.18,-.24)*t);
    vec3 b=field(turn*p*2.07+vec2(.41,.15)*t);
    vec3 c=field(turn*turn*p*4.17-vec2(.32,.56)*t);
    return vec3(dot(vec3(a.x,b.x,c.x),vec3(.57,.29,.14)),
      .57*a.yz+.43*(b.yz*turn)+.31*(c.yz*turn*turn));
  }
  #ifdef SEA_STANDARD
    vec3 fbm2(vec2 p,float t){
      vec3 a=field(p+vec2(.18,-.24)*t);
      vec3 b=field(turn*p*2.07+vec2(.41,.15)*t);
      return vec3(.66*a.x+.34*b.x,.57*a.yz+.43*(b.yz*turn));
    }
  #endif
  // Parametric horizontal compression steepens crests without moving the
  // sea's collision plane, where ships, dice and piers meet the water.
  vec2 gerstner(vec2 p,vec2 dir,float k,float phase,float steepness){
    float a=dot(p,dir)*k-phase;
    return dir*(steepness*cos(a)/(1.-steepness*sin(a)));
  }
  float lanterns(vec3 view,vec2 slope,float chop){
    vec2 axis=view.xz/max(length(view.xz),.001);
    vec2 side=vec2(-axis.y,axis.x);
    float light=0.;
    #ifdef SEA_STANDARD
      for(int i=0;i<6;i++){
    #else
      for(int i=0;i<12;i++){
    #endif
      if(i>=uNightLightCount)break;
      vec4 lamp=uNightLights[i];
      vec2 d=vWorld.xz-lamp.xz;
      if(dot(d,d)>2.56)continue;
      float along=dot(d,axis);
      float reach=clamp((lamp.y-vWorld.y)*length(view.xz)/max(.25,view.y),.19,.84);
      float width=.046+.079*max(0.,along);
      float across=(dot(d,side)+dot(slope,side)*.46)/width;
      float offset=(along-reach+dot(slope,axis)*1.35)/(.26+.54*reach);
      float ribbon=exp(-across*across-offset*offset)*smoothstep(-.09,.06,along);
      light+=lamp.w*ribbon*(.23+1.65*smoothstep(.36,.78,chop));
    }
    return light*uWarmth;
  }
#endif
void main(){
  vec2 p=vWorld.xz-uCenter;
  float r=length(p);
  vec4 coast=texture2D(uCoast,p/(2.*uRadius)+.5);
  // The baked signed distance already subtracts the .22-unit beach shelf.
  float dist=uHasCoast>.5?(coast.r-.5)*${(2*COAST_DISTANCE_RANGE).toFixed(1)}:r-.68*uRadius;
  float nearDist=uHasCoast>.5?coast.g*.95:clamp(dist,0.,.95);
  #ifndef SEA_STATIC
    float aa=max(fwidth(dist)*.65,.009);
    float footprint=length(fwidth(p));
  #endif
  vec3 color=uDeep;
  if(vNormalY>=.5){
    color=mix(uWetSand,uShallow,smoothstep(.012,.225,dist));
    color=mix(color,uMid,smoothstep(.245,.95,nearDist));
    float depth=max(dist-.68,0.);
    vec3 transmission=exp(-depth*vec3(3.8,2.55,1.65));
    color=mix(color,uDeep,1.-transmission);
    #ifdef SEA_STATIC
      float foam=(1.-smoothstep(.006,.052,abs(dist-.105)))*.32;
      color=mix(color,uFoam,foam);
    #else
      float t=uTime;
      vec3 flow=fbm(p*2.6,t);
      #ifdef SEA_STANDARD
        vec3 micro=vec3(.5,0.,0.);
        if(dist<1.85 && footprint<.095){
          float detail=(1.-smoothstep(1.25,1.85,dist))*(1.-smoothstep(.025,.095,footprint));
          micro=mix(micro,fbm2(turn*p*12.4,t*1.65),detail);
        }
      #else
        vec3 micro=fbm(turn*p*12.4,t*1.65);
      #endif
      vec2 q=p+.072*flow.yz;
      vec2 slope=gerstner(q,vec2(.8,.6),4.1,t*1.21,.059)
                +gerstner(q,vec2(-.28,.96),7.3,t*1.56+1.9,.042);
      #ifdef SEA_STANDARD
        slope*=1.-.55*smoothstep(1.25,2.,dist);
        slope+=.052*(micro.yz*turn);
      #else
        slope+=gerstner(q,vec2(.6,-.8),12.7,t*2.14+flow.x*3.,.029)
              +gerstner(q,vec2(-.96,-.28),21.3,t*2.73+micro.x,.017);
        slope+=.052*(micro.yz*turn)*(1.-smoothstep(.025,.10,footprint));
      #endif
      vec3 n=normalize(vec3(-slope.x,1.,-slope.y));
      vec3 view=normalize(cameraPosition-vWorld);
      float fresnel=.0204+.9796*pow(1.-clamp(dot(view,n),0.,1.),5.);
      float daylight=1.-smoothstep(.05,.90,uWarmth);
      float seabed=smoothstep(.10,.29,dist)*(1.-smoothstep(.36,1.14,dist))*daylight;
      if(seabed>.001){
        vec2 uv=p*6.3+flow.yz*.49+micro.yz*.12;
        vec2 folds=vec2(field(uv+t*vec2(.27,-.33)).x,field(turn*uv*1.23-t*vec2(.31,.13)).x);
        vec2 lace=1.-smoothstep(vec2(.009),vec2(.045+min(.095,footprint*2.)),abs(folds-.5));
        float caustics=(.54*lace.x+.46*lace.y+.45*lace.x*lace.y)*(1.-smoothstep(.02,.073,footprint));
        color+=seabed*caustics*vec3(.19,.27,.20);
      }
      vec3 sky=mix(uHorizon,uZenith,smoothstep(.02,.93,reflect(-view,n).y));
      color=mix(color,sky,fresnel);
      float facing=clamp(dot(n,normalize(view+uLightDirection)),0.,1.);
      float glint=pow(facing,940.)*(.52+1.18*micro.x);
      color+=uSpec*(.105*pow(facing,68.)+glint*mix(.65,1.23,daylight));
      #ifdef SEA_STANDARD
        const float lampRange=1.8;
      #else
        const float lampRange=2.2;
      #endif
      // The coast SDF saturates at 2.0. Even the pier lamps reach only
      // .424 + 1.6 - .22 = 1.804 from the beach shelf.
      if(uWarmth>.001 && uNightLightCount>0 && dist<=lampRange && (uHasCoast<.5 || coast.r<1.))
        color+=vec3(1.,.45,.10)*lanterns(view,slope,micro.x);
      float shore=dist+.092*(flow.x-.5)+.041*(micro.x-.5);
      float crest1=abs(shore-.105-.038*sin(t*1.22+flow.x*5.));
      float crest2=abs(shore-.265-.062*sin(t*.86+flow.x*4.2));
      float gaps=smoothstep(.27,.72,.61*micro.x+.39*flow.x);
      float foam=(1.-smoothstep(.008,.020+aa,crest1))*(.21+.51*gaps)
                +(1.-smoothstep(.004,.014+aa,crest2))*.45*gaps;
      color=mix(color,uFoam,min(foam,.82));
    #endif
  }
  // Blend smoothly into the pitched sky behind the water; hide cylinder skirt.
  float opacity=vNormalY>=.5?(1.-smoothstep(.80,.99,r/uRadius)):0.;
  gl_FragColor=vec4(color,opacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createCatanSeaMaterial(THREE,{radius=5.8,center=[0,0],phase='day'}={}){
  if(!(radius>0)||!Number.isFinite(radius)||!Array.isArray(center)||center.length!==2||!center.every(Number.isFinite))throw new TypeError('positive radius and finite center[x,z] required');
  const uniforms={uRadius:{value:radius},uCenter:{value:new THREE.Vector2(...center)},
    uCoast:{value:null},uHasCoast:{value:0},uLightDirection:{value:new THREE.Vector3(-6,10,-7).normalize()},
    uHorizon:{value:new THREE.Color(0xd3eae9)},uZenith:{value:new THREE.Color(0x3c86c4)},
    uTime:{value:0},uMotion:{value:1},uWarmth:{value:0},
    uNightLights:{value:Array.from({length:12},()=>new THREE.Vector4(0,0,0,0))},uNightLightCount:{value:0}};
  const palette=Object.keys(PRESETS.day).map(key=>{
    const uniform={value:new THREE.Color()};
    uniforms['u'+key[0].toUpperCase()+key.slice(1)]=uniform;
    return [key,uniform];
  });
  const material=new THREE.ShaderMaterial({name:'CatanSea',uniforms,vertexShader,fragmentShader,toneMapped:true,
    blending:THREE.CustomBlending,blendSrc:THREE.SrcAlphaFactor,blendDst:THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha:THREE.ZeroFactor,blendDstAlpha:THREE.OneFactor});
  const target=new THREE.Color();
  let state,disposed=false,coastBoard=null,tier='cinematic',frozen=false;
  function syncVariant(){
    const standard=tier==='standard',still=frozen||tier==='smooth';
    if(disposed||Boolean(material.defines.SEA_STANDARD)===standard&&Boolean(material.defines.SEA_STATIC)===still)return;
    if(standard)material.defines.SEA_STANDARD=1;
    else delete material.defines.SEA_STANDARD;
    if(still)material.defines.SEA_STATIC=1;
    else delete material.defines.SEA_STATIC;
    uniforms.uMotion.value=still?0:1;
    material.needsUpdate=true;
  }
  function setState(next){
    if(disposed)return;
    const {from,to,mix}='phase' in next?{from:next.phase,to:next.phase,mix:1}:next;
    if(!Object.hasOwn(PRESETS,from)||!Object.hasOwn(PRESETS,to)||!Number.isFinite(mix)||mix<0||mix>1)throw new RangeError('valid phase or from/to/mix required');
    for(const [key,u] of palette)u.value.set(PRESETS[from][key]).lerp(target.set(PRESETS[to][key]),mix);
    uniforms.uWarmth.value=next.warmth??THREE.MathUtils.lerp(PHASE_WARMTH[from],PHASE_WARMTH[to],mix);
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
    setNightLights(points){
      if(disposed)return;
      const lamps=uniforms.uNightLights.value;
      let count=0;
      for(const {x,y,z,strength=1} of points){
        if(count===lamps.length)break;
        if([x,y,z,strength].every(Number.isFinite)&&strength>0)lamps[count++].set(x,y,z,strength);
      }
      uniforms.uNightLightCount.value=count;
    },
    setLightDirection(v){if(!disposed)uniforms.uLightDirection.value.copy(v).normalize();},
    setTime(seconds){if(!disposed&&uniforms.uMotion.value)uniforms.uTime.value=seconds;},
    setQuality(next){tier=next;syncVariant();},
    setFrozen(value){frozen=Boolean(value);syncVariant();},
    getState:()=>({...state,disposed}),
    dispose(){if(disposed)return;setCoastline(null);disposed=true;material.dispose();},
  };
}
