import {Vector3} from 'three';

export const numberHitShape=Object.freeze({kind:'circle',width:128,height:128,cx:64,cy:64,radius:60.5});
export const portHitShape=Object.freeze({kind:'roundRect',width:256,height:128,x:.5,y:.5,w:255,h:127,r:19.5});

export function spriteOpaqueAt(hit,camera) {
  const sprite=hit.object,shape=sprite.userData.hitShape;
  if(!shape)return true;
  let u=hit.uv?.x,v=hit.uv?.y;
  if(!hit.uv){
    const center=sprite.getWorldPosition(new Vector3()),offset=hit.point.clone().sub(center);
    const scale=sprite.getWorldScale(new Vector3()),axis=new Vector3();
    u=sprite.center.x+offset.dot(axis.setFromMatrixColumn(camera.matrixWorld,0))/scale.x;
    v=sprite.center.y+offset.dot(axis.setFromMatrixColumn(camera.matrixWorld,1))/scale.y;
  }
  const x=u*shape.width,y=(1-v)*shape.height;
  if(shape.kind==='circle')return (x-shape.cx)**2+(y-shape.cy)**2<=shape.radius**2;
  const dx=Math.abs(x-shape.x-shape.w/2)-(shape.w/2-shape.r);
  const dy=Math.abs(y-shape.y-shape.h/2)-(shape.h/2-shape.r);
  return Math.hypot(Math.max(dx,0),Math.max(dy,0))+Math.min(Math.max(dx,dy),0)<=shape.r;
}
