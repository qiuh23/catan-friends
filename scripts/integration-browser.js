import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {closeStagePanel, joinInvitedRoom, openCreateDialog, openStagePanel} from './browser-stage-helpers.js';
import {assertWaitingGuestReturnAndLeave} from './room-departure-browser-helpers.js';

const url = process.env.TEST_URL || 'http://127.0.0.1:5175';
const siteEdition = process.env.TEST_EDITION || 'global';
const backendId = siteEdition === 'cn' ? 'aliyun' : 'cloudflare';
const wrongPrefix = backendId === 'aliyun' ? 'C' : 'A';
const lobbyURL = backendId === 'aliyun' ? 'https://magical-athlete-online.cn/' : 'https://magical-athlete.qiuh23.workers.dev/lobby/';
const browser = await chromium.launch({headless:true});
const errors = [];
await mkdir('test-results', {recursive:true});

async function openClient() {
  const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  // Mock site metadata. Room creation, joins and departures use the configured test server.
  await context.route('**/api/deployment', route => route.fulfill({
    json:{ok:true, siteEdition, game:'catan-friends', backendId, publicOrigin:new URL(url).origin},
  }));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  return page;
}
const lobbyLink = page => page.locator('.lobby-return-button[data-lobby-link]');

try {
  const host = await openClient();
  await host.goto(new URL(`/?room=${wrongPrefix}-ABC234`, url).href);
  const dock = host.locator('#home-dock');
  await dock.getByRole('alert').filter({hasText:'此邀请不属于当前站点'}).waitFor();
  await host.locator('#join-dialog').waitFor({state:'hidden'});
  for (const name of ['创建房间','加入房间','单人练习']) {
    assert.ok(await dock.getByRole('button',{name,exact:true}).isDisabled());
  }
  assert.equal(new URL(host.url()).searchParams.get('room'), `${wrongPrefix}-ABC234`);
  await host.screenshot({path:`test-results/${backendId}-wrong-server-mobile.png`,fullPage:true});

  await host.goto(url);
  await openCreateDialog(host, `本地${backendId}`);
  await host.locator('#create-room').click();
  await host.locator('.waiting-banner').waitFor();
  const roomURL = host.url();
  const code = new URL(roomURL).searchParams.get('room');
  assert.match(code, backendId === 'aliyun' ? /^A-[A-HJ-NP-Z2-9]{6}$/ : /^C-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(await lobbyLink(host).count(), 1);
  assert.equal(await lobbyLink(host).getAttribute('href'), lobbyURL);
  assert.equal(await host.locator('#stage-tools .room-code-chip').innerText(), code);
  assert.ok(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'production header must fit mobile');
  await host.screenshot({path:`test-results/${backendId}-room-mobile.png`,fullPage:true});

  await openStagePanel(host, 'openSettings');
  assert.equal(await host.locator('#stage-dialog .lobby-return-button').count(), 0);
  await closeStagePanel(host);
  await lobbyLink(host).click();
  const confirmation = host.locator('#room-dialog[open]');
  await confirmation.getByRole('heading', {name:'返回游戏大厅？', exact:true}).waitFor();
  await confirmation.getByText('仅暂时返回游戏大厅，当前房间与座位保留，稍后可通过首页继续或原链接回来；若要放弃座位请使用「退出房间」。', {exact:true}).waitFor();
  assert.equal(host.url(), roomURL);
  await confirmation.getByRole('button', {name:'取消', exact:true}).click();
  await host.locator('#room-dialog').waitFor({state:'hidden'});
  assert.equal(host.url(), roomURL);

  const guest = await openClient();
  await guest.goto(roomURL);
  await joinInvitedRoom(guest, '联机验收朋友', code);
  await guest.locator('.waiting-banner').waitFor();
  assert.equal(await lobbyLink(guest).getAttribute('href'), lobbyURL);
  // Verify the same guest seat survives the lobby hop and is revoked only by explicit leave.
  await assertWaitingGuestReturnAndLeave(host, guest);

  assert.deepEqual(errors, []);
  console.log(`${backendId}: cross-site invitation blocked, prefixed room code and lobby route correct, guest seat retained on return and revoked on leave.`);
} finally {
  await browser.close();
}
