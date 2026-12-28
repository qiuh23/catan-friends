import * as THREE from 'three';
import {normalizeQuality} from '../graphics-quality.js';
import {createSeaSkyPMREM} from './sea-sky-pmrem.js';
import {dayNightAt,PHASE_WARMTH} from './day-night.js';
import {installCatanDaylight} from './vendor/catan-daylight.mjs';
import {createCatanSeaMaterial} from './vendor/catan-sea.mjs';
import {createSkyEnvironment} from './vendor/sky-environment.mjs';

// One explicit, deterministic appearance state owns sky, sea and lighting.
// The caller advances finite transitions from its existing render scheduler.
export function createBoardEnvironment({scene,camera,renderer,seaMesh,invalidate=()=>{}}) {
  const lighting=installCatanDaylight(THREE,{scene,renderer,invalidate});
  const sky=createSkyEnvironment({THREE,scene,camera,profile:'catan',style:'artistic',horizonPitchOffset:34,starMode:'physical'});
  const sea=createCatanSeaMaterial(THREE,{radius:5.8,phase:'day'});
  sea.material.uniforms.uHorizon=sky.uniforms.uHorizon;
  sea.material.uniforms.uZenith=sky.uniforms.uZenith;
  const previousSea=seaMesh.material;seaMesh.material=sea.material;
  let phase='day',weather='clear',transition=null,disposed=false,cycle=null,night=0,warmth=0,frozen=false;
  let dome=createSeaSkyPMREM({renderer,scene}),appearance;
  let tier='cinematic';
  function apply(state) {
    appearance=state;
    night=state.night??((state.from==='night'?1:0)*(1-state.mix)+(state.to==='night'?1:0)*state.mix);
    warmth=state.warmth??THREE.MathUtils.lerp(PHASE_WARMTH[state.from],PHASE_WARMTH[state.to],state.mix);
    lighting.setState({...state,weather});sky.setState(state);sea.setState(state);dome.setState(state);
    const direction=lighting.getLightingState().direction;
    sky.setSourceDirection(direction);sea.setLightDirection(direction);
  }
  function settle(){if(transition){phase=transition.to;transition=null;apply({from:phase,to:phase,mix:1});}}
  apply({from:phase,to:phase,mix:1});
  return {
    lighting,sky,sea,
    setCycle(elapsedMs,periodMs) {
      if(disposed)return;
      const state=dayNightAt(elapsedMs,periodMs);cycle=state.cycle;transition=null;
      phase=state.mix<.5?state.from:state.to;
      apply(state);
      sky.uniforms.uOrbit.value=1;
      sky.uniforms.uOrbitSun.value.fromArray(state.sun.direction);
      sky.uniforms.uOrbitMoon.value.fromArray(state.moon.direction);
      sky.uniforms.uOrbitSunOpacity.value=state.sun.opacity;
      sky.uniforms.uOrbitMoonOpacity.value=state.moon.opacity;
      if(!frozen)sea.setTime(elapsedMs/1000);
      return state;
    },
    setEnvironment(next={},stable=false) {
      if(disposed)return;
      cycle=null;sky.uniforms.uOrbit.value=0;
      const to=next.phase??phase,w=next.weather??weather,duration=next.transitionSeconds??0;
      if(!['day','dusk','night'].includes(to)||!['clear','overcast'].includes(w)||!Number.isFinite(duration)||duration<0)throw new RangeError('Expected day/dusk/night, clear/overcast and nonnegative duration');
      // Complete an interrupted finite transition before selecting a new one.
      settle();weather=w;
      if(duration>0&&!stable&&to!==phase)transition={from:phase,to,elapsed:0,duration};
      else {phase=to;transition=null;apply({from:phase,to:phase,mix:1});}
      invalidate();
    },
    update(seconds,stable=false) {
      if(disposed)return false;
      if(!Number.isFinite(seconds)||seconds<0)throw new RangeError('Expected nonnegative deltaSeconds');
      if(stable)settle();
      if(!transition)return false;
      transition.elapsed+=seconds;const t=Math.min(1,transition.elapsed/transition.duration),mix=t*t*(3-2*t);
      apply({from:transition.from,to:transition.to,mix});
      if(t===1){phase=transition.to;transition=null;}return Boolean(transition);
    },
    setNightLights(points){if(!disposed)sea.setNightLights(points);},
    setQuality({quality,lowPower=false,reducedMotion=false,paused=false}={}){
      if(disposed)return;
      const next=lowPower?'smooth':normalizeQuality(quality);
      frozen=Boolean(next==='smooth'||reducedMotion||paused);
      sea.setFrozen(frozen);sea.setQuality?.(next);
      if(tier!==next){tier=next;lighting.setQuality({quality:tier});sky.setQuality(tier==='smooth');}
    },
    setBoard(board,scale=1){
      if(disposed)return;
      lighting.setBoardRadius(6.6*scale);sea.setCoastline(board,5.8*scale);
    },
    setRadius(scale){if(disposed)return;lighting.setBoardRadius(6.6*scale);sea.setRadius(5.8*scale);},
    restoreContext(){
      if(disposed)return;
      // The old CubeUV targets (and their cached blend key) belonged to the lost context.
      dome.dispose();
      dome=createSeaSkyPMREM({renderer,scene});
      apply(appearance);
      const coast=sea.material.uniforms.uCoast.value;
      if(coast)coast.needsUpdate=true;
      lighting.markDirty();
    },
    getState(){return {phase,weather,cycle,night,warmth,transitionActive:Boolean(transition),target:transition?.to??phase};},
    dispose(){if(disposed)return;disposed=true;transition=null;seaMesh.material=previousSea;sea.dispose();dome.dispose();sky.dispose();lighting.dispose();},
  };
}

