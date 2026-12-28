// Keep automatic fallback local to this page. Only an explicit choice writes storage.
export const QUALITY_KEY='catan:graphics-quality';
export const QUALITY_HINT_KEY='catan:graphics-quality-hint-shown';
const validChoice=value=>['cinematic','standard','smooth','high','low'].includes(value);
export function normalizeQuality(value){
  if(value==='low'||value==='smooth')return 'smooth';
  return value==='standard'?'standard':'cinematic';
}
export function stepDownQuality(value){
  return normalizeQuality(value)==='cinematic'?'standard':'smooth';
}
export function createQualityPreference(storage){
  let current='cinematic',shown=false,locked=false,chosen=false;
  try{
    const stored=storage?.getItem(QUALITY_KEY);
    current=normalizeQuality(stored);
    locked=chosen=validChoice(stored);
    shown=storage?.getItem(QUALITY_HINT_KEY)==='1';
  }catch{}
  return {
    get value(){return current;},
    get locked(){
      if(!locked){
        try{locked=chosen=validChoice(storage?.getItem(QUALITY_KEY));}catch{}
      }
      return locked;
    },
    get canSuggest(){
      if(chosen||shown||current==='smooth')return false;
      try{return !validChoice(storage?.getItem(QUALITY_KEY))&&storage?.getItem(QUALITY_HINT_KEY)!=='1';}
      catch{return true;}
    },
    choose(value){
      chosen=locked=true;current=normalizeQuality(value);
      try{storage?.setItem(QUALITY_KEY,current);}catch{}
      return current;
    },
    keep(){this.choose(current);},
    stepDown(){
      if(this.locked||current==='smooth')return false;
      current=stepDownQuality(current);
      return true;
    },
    markShown(){shown=true;try{storage?.setItem(QUALITY_HINT_KEY,'1');}catch{}},
  };
}
// Compare actual animation frames to their intended cadence, not an assumed 60Hz.
// Both the median and upper quartile must stay slow for three 2s windows.
export class AnimationStutterMonitor {
  constructor(){this.intervals=[];this.suspend(0);}
  reset(){this.last=0;this.started=0;this.intervals.length=0;this.windows=0;this.target=0;}
  suspend(now){this.reset();this.readyAt=now+2500;}
  sample(now,{active=false,targetMs=1000/60,foreground=true,settled=true}={}){
    if(!foreground||!settled){this.suspend(now);return false;}
    if(!active||now<this.readyAt){this.reset();return false;}
    if(!this.last||this.target!==targetMs){this.reset();this.last=this.started=now;this.target=targetMs;return false;}
    const elapsed=now-this.last;this.last=now;
    // Long pauses are interruption/suspension, not sustained animation evidence.
    if(elapsed<=0||elapsed>500){this.suspend(now);return false;}
    this.intervals.push(elapsed);
    if(now-this.started<2000)return false;
    const times=this.intervals.sort((a,b)=>a-b);
    const p50=times[Math.ceil(times.length*.50)-1],p75=times[Math.ceil(times.length*.75)-1];
    const slow=times.length>=10&&p50>=Math.max(targetMs*1.65,34)&&p75>=Math.max(targetMs*2,38);
    this.windows=slow?this.windows+1:0;
    this.started=now;times.length=0;
    if(this.windows<3)return false;
    this.suspend(now);return true;
  }
}

export function boardPixelRatio(width,height,deviceRatio=1,{quality,lowPower=false,mobile=false}={}){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return 1;
  const native=Number.isFinite(deviceRatio)&&deviceRatio>0?deviceRatio:1;
  const tier=lowPower?'smooth':normalizeQuality(quality);
  const cap=tier==='smooth'?1.25:tier==='standard'?1.5:2;
  const pixels=tier==='smooth'?1_200_000:tier==='standard'||mobile?1_800_000:2_400_000;
  return Math.min(native,cap,Math.sqrt(pixels/(width*height)));
}
