import {portGeometry} from '../ports.js';
import {DECORATION_LAYOUT} from './terrain-decoration-layout.js';
import {Color,SRGBColorSpace} from 'three';
import {terrain} from '../terrain.js';
import {PORT_LANDMARK_BOUNDS,PORT_LANDMARK_Y} from './port-landmarks.js';

// The sculptor bakes ambient occlusion as a scalar on linear RGB. Comparing
// channel ratios keeps timber, plaster and fire out of overlapping hue bands.
const accents=[0x966037,0x613921,0xfff0cb,0xff6928,0xffda53,0xffac2e,0x424854,0x757884,0x953e2b]
  .map(hex=>new Color(hex));
function decorationWeight(resource,{h,s,l},color){
  if(resource==='forest')return h>=.20&&h<=.48?1:0;
  const slate=resource==='ore'&&h>.48&&h<.75&&s>=.08;
  const grain=resource==='wheat'&&h>=.08&&h<=.17&&s>.35;
  const strata=resource==='clay'&&h<.095&&s>.28&&l<.72;
  if(!grain&&!strata&&!slate)return 0;
  for(const paint of accents){
    if(Math.abs(color.g*paint.r-color.r*paint.g)<1e-6&&Math.abs(color.b*paint.r-color.r*paint.b)<1e-6)return 0;
  }
  return slate ? .55 : .32;
}

// V10 stores linear-space vertex colors: calibrate those actual rendered colors,
// not the shared material (which would also tint wool, trunks and earth rims).
// This is a display-only transform; source GLB bytes and geometry are untouched.
export function alignTerrainPalette(scene,resource){
  const key=({forest:'wood',clay:'brick',sheep:'sheep',wheat:'wheat',ore:'ore',desert:'desert'})[resource];
  if(!key||scene.userData.terrainPalette)return;
  const color=new Color(),target=new Color(terrain[key]).getHSL({},SRGBColorSpace),hsl={};
  let count=0,lightness=0,saturation=0;
  scene.traverse(mesh=>{
    if(!mesh.isMesh||!mesh.name.endsWith('_ground'))return;
    const {color:colors,position}=mesh.geometry.attributes;if(!colors)return;
    for(let i=0;i<colors.count;i++)if(position.getY(i)>=TERRAIN_SURFACE-1e-5){
      color.fromBufferAttribute(colors,i).getHSL(hsl,SRGBColorSpace);
      lightness+=hsl.l;saturation+=hsl.s;count++;
    }
  });
  if(!count)return;
  lightness/=count;saturation/=count;
  scene.traverse(mesh=>{
    if(!mesh.isMesh||!/_ground$|_decoration$/.test(mesh.name))return;
    const {color:colors,position}=mesh.geometry.attributes;if(!colors)return;
    const ground=mesh.name.endsWith('_ground');
    if(!ground&&(resource==='sheep'||resource==='desert'))return;
    for(let i=0;i<colors.count;i++){
      if(ground&&position.getY(i)<TERRAIN_SURFACE-1e-5)continue;
      color.fromBufferAttribute(colors,i).getHSL(hsl,SRGBColorSpace);
      if(!ground){
        const weight=decorationWeight(resource,hsl,color);
        if(!weight)continue;
        color.setHSL(hsl.h+(target.h-hsl.h)*weight,hsl.s,hsl.l,SRGBColorSpace);
      }else color.setHSL(target.h,Math.max(0,Math.min(1,target.s+(hsl.s-saturation)*.35)),
        Math.max(.05,Math.min(.95,target.l+hsl.l-lightness)),SRGBColorSpace);
      colors.setXYZ(i,color.r,color.g,color.b);
    }
    colors.needsUpdate=true;
  });
  scene.userData.terrainPalette=key;
}
// Lift each resource's recognizable silhouette without spreading into the number
// clearing, road lanes or building sites. Source GLB bytes and the hex footprint
// stay unchanged. Relief and decoration share the same vertical mapping; baked
// cluster widths are constrained separately to retain the protected lanes.
export const TERRAIN_SURFACE=.2675;
export const RESOURCE_HEIGHT=Object.freeze({forest:1.24,wheat:1.65,sheep:1.55,ore:1.30,clay:1.48,desert:1.25});
export function readableHeight(y,resource){return y<=TERRAIN_SURFACE?y:TERRAIN_SURFACE+(y-TERRAIN_SURFACE)*(RESOURCE_HEIGHT[resource]??1);}
export function enhanceTerrainReadability(scene,resource,tier='high'){
  if(!RESOURCE_HEIGHT[resource]||scene.userData.terrainReadability)return;
  scene.traverse(mesh=>{
    if(!mesh.isMesh||!/_ground$|_decoration$/.test(mesh.name))return;
    const geometry=mesh.geometry,position=geometry.attributes.position;
    for(let i=0;i<position.count;i++)position.setY(i,readableHeight(position.getY(i),resource));
    // Widen recognizable clusters about their own centres, rather than scaling
    // the whole hex. Offline bounds cap each cluster before the token/edge lanes.
    const layouts=DECORATION_LAYOUT[mesh.name];
    const layout=Array.isArray(layouts)
      ? layouts.find(entry=>entry.vertices===position.count&&entry.tier===tier)
        ?? layouts.find(entry=>entry.vertices===position.count)
      : layouts;
    if(layout?.vertices===position.count)for(const {center:[x,z],scale,ranges}of layout.groups)for(const [start,end]of ranges)for(let i=start;i<end;i++){
      position.setX(i,x+(position.getX(i)-x)*scale);position.setZ(i,z+(position.getZ(i)-z)*scale);
    }
    position.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
  });
  scene.userData.terrainReadability=resource;
}

// Bound the lifted silhouettes at hex corners as well as centres. A peak near a
// far edge must remain in frame in a short landscape viewport.
export function terrainFitPoints(board){
  const points=board.vertices.flatMap(v=>[0,1.2].map(y=>({x:v.x,y,z:v.z})));
  // Include the low pier feet too, not only their higher floating labels.
  for(const port of board.ports){const {normal,tangent,arms,landmark}=portGeometry(board,port);
    for(const arm of arms)for(const end of [arm.from,arm.to])for(const side of [-.09,.09])for(const y of [-.01,.25])points.push({x:end.x-normal.z*side,y,z:end.z+normal.x*side});
    const {x,z,height}=PORT_LANDMARK_BOUNDS;
    for(const length of [-x,x])for(const width of [-z,z])for(const y of [PORT_LANDMARK_Y,PORT_LANDMARK_Y+height]){
      points.push({x:landmark.x+normal.x*length+tangent.x*width,y,z:landmark.z+normal.z*length+tangent.z*width});
    }
  }
  return points;
}
