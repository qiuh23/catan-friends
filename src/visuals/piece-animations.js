import {MathUtils,Matrix4} from 'three';

export const ROAD_STRETCH_DURATION=260;
export const buildingDropDuration=isCity=>isCity?380:340;
export const ROBBER_HOP_DURATION=420;
export const BLOCKED_SHAKE_DURATION=380;

const clamp=value=>MathUtils.clamp(value,0,1);
const lerp=MathUtils.lerp;
const smooth=t=>t*t*(3-2*t);

export function createPivotFrame(x,y,z,rotationY=0) {
  const frame=new Matrix4().makeRotationY(rotationY).setPosition(x,y,z);
  return {frame,inverse:frame.clone().invert()};
}

export function applyPivotTransform(baseMatrix,frame,inverse,localMatrix,outMatrix) {
  return outMatrix.multiplyMatrices(frame,localMatrix).multiply(inverse).multiply(baseMatrix);
}

export function roadStretchScale(progress) {
  return lerp(.08,1,1-(1-clamp(progress))**3);
}

export function buildingDropTransform(progress,{isCity=false},outMatrix) {
  const t=clamp(progress);
  let y,compression,tilt;
  if(t<.52){
    const fall=t/.52;
    y=(isCity?.54:.46)*(1-fall*fall);
    compression=lerp(-.8,0,fall**3);
    tilt=0;
  }else if(t<.74){
    const impact=(t-.52)/.22;
    compression=impact<.35?smooth(impact/.35):Math.cos((impact-.35)/.65*Math.PI)*Math.exp(-2*impact);
    y=(isCity?.028:.04)*Math.sin(Math.PI*MathUtils.clamp((impact-.30)/.82,0,1));
    tilt=.032*Math.sin(impact*Math.PI*3)*Math.exp(-2*impact);
  }else{
    const settle=(t-.74)/.26,decay=(1-settle)**2;
    compression=-Math.exp(-2)*Math.cos(settle*2*Math.PI)*decay;
    y=(isCity?.028:.04)*Math.sin(Math.PI*.70/.82)*decay;
    tilt=0;
  }
  const width=1+(compression<0?.075:.07)*compression,height=1-(compression<0?.10:.11)*compression;
  const c=Math.cos(tilt),s=Math.sin(tilt);
  return outMatrix.set(c*width,-s*height,0,0,s*width,c*height,0,y,0,0,width,0,0,0,0,1);
}

export function robberHopPose(fromTile,fromPose,toTile,toPose,progress) {
  const t=clamp(progress),u=clamp((t-.09)/.80),travel=u<.5?4*u**3:1-4*(1-u)**3;
  const fromX=fromTile.x+fromPose.x,fromZ=fromTile.z+fromPose.z;
  const toX=toTile.x+toPose.x,toZ=toTile.z+toPose.z,dx=toX-fromX,dz=toZ-fromZ;
  const distance=Math.hypot(dx,dz),arcHeight=Math.min(1.45,.65+distance*.14);
  const angle=toPose.rotationY-fromPose.rotationY,shortest=Math.atan2(Math.sin(angle),Math.cos(angle));
  const lean=u===1?0:Math.sin(Math.PI*u)*.15,landing=clamp((t-.89)/.11);
  const dip=t<.09?Math.sin(Math.PI*t/.09):0;
  const squash=dip*.065+Math.sin(landing*2*Math.PI)*(1-landing)*.14;
  const sway=lean*.42*Math.sin(2*Math.PI*u);
  return {
    x:lerp(fromX,toX,travel),y:lerp(fromPose.y,toPose.y,u)+arcHeight*4*u*(1-u)-.006*dip,z:lerp(fromZ,toZ,travel),
    rotationY:u===1?toPose.rotationY:fromPose.rotationY+shortest*travel+sway,
    tiltX:lean*dz/(distance||1),tiltZ:-lean*dx/(distance||1),
    scaleX:1+squash*.5,scaleY:1-squash,scaleZ:1+squash*.5,
    haloScale:1-.28*4*u*(1-u),
  };
}

export function blockedTileShakeOffset(progress) {
  const t=clamp(progress),decay=(1-t)**2,oscillation=Math.sin(t*Math.PI*5);
  return {dx:.034*decay*oscillation,dz:.012*decay*oscillation,pulse:Math.abs(oscillation)*decay};
}
