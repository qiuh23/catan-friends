import {GAME_DAY_MS, HOME_DAY_MS} from '../../shared/scene-clock.js';
export {GAME_DAY_MS, HOME_DAY_MS};
const smooth=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);};
const smoother=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return Math.min(1,Math.max(0,t*t*t*(t*(t*6-15)+10)));};
export const PHASE_WARMTH={day:0,dusk:.52,night:1};
const unit=v=>{const length=Math.hypot(...v);return v.map(c=>c/length);};
const horizonAltitude=.05;
const horizonLength=Math.hypot(Math.sqrt(1-horizonAltitude**2),horizonAltitude*.78,-.58);
const horizonY=(horizonAltitude*.78)/horizonLength;
// Exact d(sun.y)/d(altitude) at altitude = +horizonAltitude for C1-smooth handoff.
const horizonSlope=.78/horizonLength-(horizonAltitude*.78)*(horizonAltitude*(.78*.78-1))/(horizonLength**3);
const handoffMidY=.05;
const handoffS1=horizonAltitude*horizonSlope/2;
const handoffC=handoffS1-(horizonY-handoffMidY);
const handoffB=2*(horizonY-handoffMidY)-handoffS1;
// Initial morning, sunset, night, dawn. Adjacent segments share endpoints and
// zero slopes: both colour and orbit are continuous, including the wrap.
export function dayNightAt(elapsedMs, periodMs=GAME_DAY_MS) {
  const cycle=((elapsedMs/periodMs+.08)%1+1)%1;
  const stops=[[0,'dusk'],[.12,'day'],[.32,'day'],[.46,'dusk'],[.56,'night'],[.88,'night'],[1,'dusk']];
  const i=stops.findIndex((s,j)=>j<stops.length-1&&cycle>=s[0]&&cycle<stops[j+1][0]);
  const [a,from]=stops[i], [b,to]=stops[i+1],mix=smooth(a,b,cycle);
  const theta=cycle*Math.PI*2,altitude=Math.sin(theta),cosine=Math.cos(theta);
  const body=(horizontal,altitude)=>{
    const direction=unit([horizontal,altitude*.78,-.58]);
    const [x,y,z]=direction;
    return {x,y,z,opacity:smooth(horizonAltitude,.20,altitude),direction};
  };
  const sun=body(-cosine,altitude),moon=body(cosine,-altitude);
  const night=from==='night'?(to==='night'?1:1-mix):to==='night'?mix:0;
  const warmth=PHASE_WARMTH[from]+(PHASE_WARMTH[to]-PHASE_WARMTH[from])*mix;
  let direction;
  if(altitude>=horizonAltitude)direction=sun.direction;
  else if(altitude<=-horizonAltitude)direction=moon.direction;
  else {
    // C1-smooth sweep across the invisible horizon band: matches both endpoint
    // directions and first derivatives at altitude = ±horizonAltitude.
    const blend=smoother(-horizonAltitude,horizonAltitude,-altitude);
    const azimuth=Math.atan2(sun.x,-sun.z)*(1-2*blend);
    const u=altitude/horizonAltitude,v=u*u;
    const y=handoffMidY+handoffB*v+handoffC*v*v;
    const horizontal=Math.sqrt(1-y*y);
    direction=[Math.sin(azimuth)*horizontal,y,-Math.cos(azimuth)*horizontal];
  }
  return {cycle,from,to,mix,night,warmth,direction,sun,moon};
}
// Monotonic client interpolation between authoritative room samples. Repeated
// UI rerenders do not restart the anchor; performance.now avoids wall-clock jumps.
export class SceneClock {
  constructor(){this.key=null;this.sample=null;this.receivedAt=0;}
  receive(sample,now){
    const key=JSON.stringify(sample);
    if(key===this.key)return;
    this.key=key;this.sample=sample;this.receivedAt=now;
  }
  elapsed(now){return this.sample?this.sample.elapsedMs+(this.sample.running?Math.max(0,now-this.receivedAt):0):0;}
}
