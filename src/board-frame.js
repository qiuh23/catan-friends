// HUD space is reserved inside the scene, never by shrinking its canvas.
// Dialogs intentionally do not participate in this frame.
export function boardFrame(width,height,padding={}) {
  const clean=value=>Number.isFinite(value)?Math.max(0,value):0;
  let left=clean(padding.left),right=clean(padding.right),top=clean(padding.top),bottom=clean(padding.bottom);
  const xScale=Math.min(1,width*.8/(left+right||1)),yScale=Math.min(1,height*.8/(top+bottom||1));
  left*=xScale;right*=xScale;top*=yScale;bottom*=yScale;
  return {left,right,top,bottom,width:width-left-right,height:height-top-bottom,
    centerX:(left-right)/width,centerY:(bottom-top)/height,
    halfWidth:(width-left-right)/width*.96,halfHeight:(height-top-bottom)/height*.96};
}

export function computeHudPadding(width, height, boxes, {
  shortLandscape = false,
  safe = {top: 0, right: 0, bottom: 0, left: 0},
  floor = {top: 0, right: 12, bottom: 0, left: 12},
  margin = 10,
} = {}) {
  let top = (floor.top ?? 0) + (safe.top ?? 0);
  let right = (floor.right ?? 0) + (safe.right ?? 0);
  let bottom = (floor.bottom ?? 0) + (safe.bottom ?? 0);
  let left = (floor.left ?? 0) + (safe.left ?? 0);
  for (const {zone, rect} of boxes) {
    const inSideBand = rect.top < height * 0.75 && rect.bottom <= height * 0.82;
    if (zone === 'left' || (shortLandscape && zone === 'auto' && inSideBand && rect.right <= width * 0.44)) {
      left = Math.max(left, rect.right + margin);
    }
    if (zone === 'right' || (shortLandscape && zone === 'auto' && inSideBand && rect.left >= width * 0.56)) {
      right = Math.max(right, width - rect.left + margin);
    }
    if (zone === 'bottom' || ((shortLandscape || zone === 'auto') && rect.top >= height * 0.65)) {
      bottom = Math.max(bottom, height - rect.top + margin);
    }
    const crossesCenterTop = rect.left < width * 0.56 && rect.right > width * 0.44 && rect.top < height * 0.45;
    if (shortLandscape ? crossesCenterTop : zone === 'top' || (zone === 'auto' && rect.top < height * 0.65)) {
      top = Math.max(top, rect.bottom + margin);
    }
  }
  return {top, right, bottom, left};
}
