// Device hints control layout and scheduling only. Appearance is a player choice.
export const QUALITY_KEY='catan:graphics-quality';
export const QUALITY_HINT_KEY='catan:graphics-quality-hint-shown';
export const normalizeQuality=value=>value==='low'?'low':'high';
export function createQualityPreference(storage){
  let chosen=null,shown=false;
  try{const value=storage?.getItem(QUALITY_KEY);if(value==='high'||value==='low')chosen=value;shown=storage?.getItem(QUALITY_HINT_KEY)==='1';}catch{}
  return {
    get value(){return normalizeQuality(chosen);},
    get canSuggest(){try{const saved=storage?.getItem(QUALITY_KEY);if(saved==='high'||saved==='low'||storage?.getItem(QUALITY_HINT_KEY)==='1')return false;}catch{}return chosen===null&&!shown;},
    choose(value){chosen=normalizeQuality(value);try{storage?.setItem(QUALITY_KEY,chosen);}catch{}return chosen;},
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

// High quality uses the same sampling budget on phones and desktops. This is
// a bounded drawing-buffer budget, not an automatic appearance downgrade.
// Keep the player's explicit low setting's existing economical limits.
export function boardPixelRatio(width,height,deviceRatio=1,{lowPower=false,mobile=false}={}){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return 1;
  const native=Number.isFinite(deviceRatio)&&deviceRatio>0?deviceRatio:1;
  const cap=lowPower?(mobile?1.35:1.75):2;
  const pixels=lowPower&&mobile?1200000:2000000;
  return Math.min(native,cap,Math.sqrt(pixels/(width*height)));
}
