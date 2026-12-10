import assert from 'node:assert/strict';
import { PerspectiveCamera } from 'three';

export async function fillHomeNickname(page, name) {
  const dock = page.locator('#home-dock');
  await dock.locator('#nickname, #fixed-nickname').waitFor();
  const nickname = dock.locator('#nickname');
  if (await nickname.count()) await nickname.fill(name);
}

export async function openCreateDialog(page, name) {
  await fillHomeNickname(page, name);
  await page.locator('#home-dock [data-action="openCreate"]').click();
  await page.locator('#create-dialog[open]').waitFor();
}

export async function joinInvitedRoom(page, name, code) {
  const dialog = page.locator('#join-dialog');
  const input = dialog.locator('#join-code');
  await dialog.waitFor();
  assert.equal(await input.inputValue(), code, 'the invitation did not prefill the room code');
  const nickname = dialog.locator('#join-nickname');
  if (await nickname.count()) await nickname.fill(name);
  await dialog.locator('#join-form').getByRole('button', {name:'加入房间', exact:true}).click();
}

export async function expandPublicRooms(page) {
  const disclosure = page.locator('#home-rooms-details');
  await disclosure.waitFor();
  if (!await disclosure.evaluate(el => el.open)) await disclosure.locator('summary').click();
  await disclosure.locator('.home-rooms-panel').waitFor();
  return disclosure;
}

// Exercise the same visible controls as players, including the settings drawer.
export async function closeStagePanel(page) {
  if (await page.locator('#room-chat').count()) {
    await page.locator('#room-chat [data-action="closeChat"]').click();
    await page.locator('#room-chat').waitFor({state:'hidden'});
  }
  if (await page.locator('#stage-dialog[open]').count()) {
    await page.locator('#stage-dialog .dialog-heading [data-action="closeStagePanel"]').click();
    await page.locator('#stage-dialog[open]').waitFor({state:'hidden'});
  }
}

export async function clickStageMenuItem(page, action) {
  const item = page.locator(`#stage-menu [data-action="${action}"]`);
  if (!await page.locator('#stage-menu').isVisible()) await page.locator('#stage-menu-toggle').click();
  await item.click();
}

export async function openStagePanel(page, action) {
  await page.locator('#stage-menu-toggle').waitFor();
  await closeStagePanel(page);
  if(action==='openPlayers'&&!await page.locator('[data-action="openPlayers"]').count()){
    await page.locator('[data-player]').first().click();
    if(await page.locator('[data-action="allPlayers"]').isVisible())await page.locator('[data-action="allPlayers"]').click();
  }else {
    if (await page.locator(`#stage-menu [data-action="${action}"]`).count()) await clickStageMenuItem(page, action);
    else await page.locator(`[data-action="${action}"]:visible`).first().click();
  }
  await page.locator(action==='openChat'?'#room-chat':'#stage-dialog[open]').waitFor();
}

export async function chatPanelFits(page) {
  const panel=page.locator('#room-chat'),box=await panel.boundingBox();
  const viewport=await page.evaluate(()=>{
    const v=window.visualViewport;
    return {left:v.offsetLeft,top:v.offsetTop,right:v.offsetLeft+v.width,bottom:v.offsetTop+v.height};
  });
  const close=await panel.locator('[data-action="closeChat"]').boundingBox();
  assert.ok(box.x>=viewport.left-1&&box.y>=viewport.top-1&&box.x+box.width<=viewport.right+1&&box.y+box.height<=viewport.bottom+1,'chat panel clipped');
  assert.ok(close.width>=44&&close.height>=44,'chat close target too small');
  assert.equal(await page.locator('#stage-dialog[open]').count(),0);
}

export async function toggleBoard(page, label) {
  const direct=page.getByRole('button',{name:label,exact:true});
  if (!await direct.isVisible()) await openStagePanel(page,'openSettings');
  await page.getByRole('button',{name:label,exact:true}).click();
  await closeStagePanel(page);
}

export async function boardCamera(page,bounds,far=150) {
  // The WS frame can arrive before React commits and the scene's next frame.
  // Read one rendered camera atomically rather than mixing frame attributes.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const shot=await page.locator('#board canvas').evaluate(canvas=>({position:JSON.parse(canvas.dataset.camera),target:JSON.parse(canvas.dataset.cameraTarget||'[0,0,0]'),view:JSON.parse(canvas.dataset.cameraView||'null')}));
  const camera=new PerspectiveCamera(34,bounds.width/bounds.height,.1,far);
  camera.position.fromArray(shot.position);
  camera.lookAt(...shot.target);
  const view=shot.view;
  if(view?.enabled) camera.setViewOffset(view.fullWidth,view.fullHeight,view.offsetX,view.offsetY,view.width,view.height);
  camera.updateMatrixWorld();
  return camera;
}
