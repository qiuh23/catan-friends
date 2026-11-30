import assert from 'node:assert/strict';
import {openStagePanel} from './browser-stage-helpers.js';

function savedRoom(page, code) {
  return page.evaluate(code => ({
    last: JSON.parse(localStorage.getItem('catan:last')),
    token: JSON.parse(localStorage.getItem(`catan:token:${code}`)),
  }), code);
}

export async function returnFromRoom(page) {
  const link = page.locator('#stage-tools .lobby-return-button');
  const confirm = page.locator('#room-dialog[open]');
  const origin = page.url();
  const goesToLobby = await link.getAttribute('data-lobby-link') !== null;
  const destination = new URL(await link.getAttribute('href'), origin);
  if (goesToLobby) {
    assert.equal(destination.search + destination.hash, '', 'lobby link contains room data');
    // Stub the external lobby. Room actions and reconnects use the tested server.
    await page.route(destination.href, route => route.fulfill({
      contentType:'text/html', body:'<h1>对应服务器游戏大厅</h1>',
    }));
  }
  await link.click();
  await confirm.getByRole('heading', {name:goesToLobby ? '返回游戏大厅？' : '返回首页', exact:true}).waitFor();
  if (goesToLobby) {
    await confirm.getByText('仅暂时返回游戏大厅，当前房间与座位保留，稍后可通过首页继续或原链接回来；若要放弃座位请使用「退出房间」。', {exact:true}).waitFor();
  } else {
    await confirm.getByText(/房间与座位保留/).waitFor();
  }
  await confirm.getByRole('button', {name:'暂离并返回', exact:true}).click();
  await page.waitForURL(destination.href);
  if (goesToLobby) await page.goto(new URL('/', origin).href);
  await page.locator('#home-dock').waitFor();
}

export async function assertWaitingGuestReturnAndLeave(host, guest) {
  const invitation = guest.url();
  const home = new URL('/', invitation).href;
  const publicCode = new URL(invitation).searchParams.get('room');
  const code = publicCode.replace(/^[AC]-/, '');
  const seat = guest.locator('#player-orbit .self');
  await seat.waitFor();
  const id = await seat.getAttribute('data-player');
  const seatSelector = `#player-orbit [data-player="${id}"]`;
  const hostSeat = host.locator(seatSelector);
  await hostSeat.waitFor();
  const playerCount = await host.locator('#player-orbit [data-player]').count();
  const identity = await savedRoom(guest, code);
  assert.equal(identity.last?.code, code);
  assert.ok(identity.token && identity.token === identity.last.token, 'guest recovery credentials were not saved');

  await returnFromRoom(guest);
  await host.locator(`${seatSelector}.offline`).waitFor();
  assert.equal(await host.locator('#player-orbit [data-player]').count(), playerCount, 'safe return changed lobby occupancy');

  const resume = guest.locator('#home-dock').getByRole('button', {name:`继续 ${publicCode}`, exact:true});
  await resume.waitFor();
  const retained = await savedRoom(guest, code);
  assert.ok(retained.token === identity.token && JSON.stringify(retained.last) === JSON.stringify(identity.last),
    'safe return changed the saved identity');
  await resume.click();
  await guest.locator(`${seatSelector}.self`).waitFor();
  await host.locator(`${seatSelector}:not(.offline)`).waitFor();
  assert.equal(await host.locator('#player-orbit [data-player]').count(), playerCount, 'recovery created a second seat');

  await openStagePanel(guest, 'openSettings');
  const confirm = guest.locator('#room-dialog[open]');
  await guest.locator('#stage-dialog').getByRole('button', {name:'退出房间', exact:true}).click();
  await confirm.getByRole('heading', {name:'退出房间', exact:true}).waitFor();
  await confirm.getByText(/释放席位.*原身份将失效/).waitFor();
  await confirm.getByRole('button', {name:'确认退出', exact:true}).click();
  await guest.waitForURL(home);
  await guest.locator('#home-dock').waitFor();
  await hostSeat.waitFor({state:'detached'});
  assert.equal(await host.locator('#player-orbit [data-player]').count(), playerCount - 1);
  assert.deepEqual(await savedRoom(guest, code), {last:null, token:null});
  assert.equal(await resume.count(), 0);

  // Replaying the old local credentials exercises the server's revocation.
  await guest.evaluate(({last, token}) => {
    localStorage.setItem('catan:last', JSON.stringify(last));
    localStorage.setItem(`catan:token:${last.code}`, JSON.stringify(token));
  }, identity);
  await guest.goto(invitation);
  await guest.locator('#home-dock .room-outcome').filter({hasText:'原身份已失效'}).waitFor();
  assert.deepEqual(await savedRoom(guest, code), {last:null, token:null});
  assert.equal(await hostSeat.count(), 0);
  return id;
}
