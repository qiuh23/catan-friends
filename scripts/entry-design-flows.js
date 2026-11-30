import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

const base = process.env.TEST_URL || 'http://127.0.0.1:5175';
const output = 'test-results/entry-phase2';
const browser = await chromium.launch({headless: true});
const action = (page, name) => page.locator(`[data-action="${name}"]`);
const confirm = page => action(page, 'confirmRoomDialog').click();
const screenshot = (page, name) => page.screenshot({path: `${output}/${name}.png`});
await mkdir(output, {recursive: true});

try {
  const host = await browser.newPage({viewport: {width: 1440, height: 900}});
  await host.goto(base);
  await host.locator('#home-dock').waitFor();
  await host.locator('canvas').waitFor();
  assert.equal(await host.locator('.board-controls button').count(), 1);
  assert.equal(await host.locator('.lobby-return-button').count(), 1);
  assert.equal(await host.locator('#home-rooms-details').evaluate(el => el.open), false);
  await screenshot(host, 'home-desktop');
  await host.setViewportSize({width: 667, height: 320});
  assert.equal(await host.evaluate(() => document.documentElement.scrollHeight > innerHeight), false);
  await screenshot(host, 'home-short-landscape');
  await host.setViewportSize({width: 390, height: 844});
  await screenshot(host, 'home-portrait');

  await action(host, 'openCreate').click();
  assert.equal(await host.locator('#create-dialog').isVisible(), false);
  assert.equal(await host.evaluate(() => document.activeElement.id), 'nickname');
  await host.locator('#nickname').fill('入口验收房主');
  await action(host, 'openCreate').click();
  await screenshot(host, 'create');
  await host.keyboard.press('Escape');
  await host.waitForFunction(() => document.activeElement?.dataset.action === 'openCreate');
  await action(host, 'openCreate').click();
  await host.locator('#create-room').click();
  await host.locator('.waiting-banner').waitFor();
  const invitation = host.url();
  const roomCode = new URL(invitation).searchParams.get('room');
  assert.equal(await host.locator('.room-code-chip span').first().innerText(), roomCode);

  const guest = await browser.newPage({viewport: {width: 390, height: 844}});
  const frames = [];
  guest.on('websocket', socket => socket.on('framesent', ({payload}) => frames.push(JSON.parse(payload))));
  await guest.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      get: () => ({writeText: async value => {
        if (!window.testClipboardEnabled) throw new Error('Clipboard unavailable');
        window.testClipboardValue = value;
      }}),
    });
  });
  await guest.goto(invitation);
  await guest.locator('#join-dialog[open]').waitFor();
  assert.equal(await guest.evaluate(() => document.activeElement.id), 'join-code');
  assert.equal(await guest.locator('#join-code').inputValue(), roomCode);
  await screenshot(guest, 'join-invite');
  await guest.keyboard.press('Escape');
  await guest.locator('#nickname').fill('入口验收朋友');
  await action(guest, 'openJoin').click();
  await guest.locator('#join-code').fill(' c- abcd ef ');
  assert.equal(await guest.locator('#join-code').inputValue(), 'C-ABCDEF');
  await guest.locator('#join-form button[type="submit"]').click();
  assert.ok(await guest.locator('#join-feedback').innerText());
  await guest.locator('#join-code').fill(roomCode);
  await guest.locator('#join-form button[type="submit"]').click();
  await guest.locator('.waiting-banner').waitFor();
  await host.waitForFunction(() => document.querySelectorAll('#player-orbit button').length === 2);
  assert.equal(await guest.locator('.lobby-return-button').count(), 1);
  await screenshot(guest, 'waiting-guest');

  const getIdentity = () => guest.evaluate(() => JSON.parse(localStorage.getItem('catan:last')));
  const before = await getIdentity();
  const seat = guest.locator('#player-orbit .self');
  const seatId = await seat.getAttribute('data-player');
  const chip = action(guest, 'copyRoomCode');
  await chip.click();
  const fallback = guest.locator('#copy-manual-value');
  assert.equal(await fallback.inputValue(), roomCode);
  assert.deepEqual(await fallback.evaluate(el => [el.readOnly, el.selectionStart, el.selectionEnd]), [true, 0, roomCode.length]);
  await screenshot(guest, 'manual-copy');
  await guest.keyboard.press('Escape');
  await guest.waitForFunction(() => document.activeElement?.dataset.action === 'copyRoomCode');
  await guest.locator('#play-dock').getByRole('button', {name:'邀请朋友', exact:true}).click();
  assert.equal(await fallback.inputValue(), invitation);
  await guest.locator('#copy-dialog [data-action="closeCopy"]').last().click();
  await guest.evaluate(() => { window.testClipboardEnabled = true; });
  await chip.click();
  await guest.locator('.room-code-chip[data-copied]').waitFor();
  assert.equal(await chip.isEnabled(), true);
  assert.equal(await guest.evaluate(() => window.testClipboardValue), roomCode);

  await guest.locator('.lobby-return-button').click();
  assert.match(await guest.locator('#room-dialog-copy').innerText(), /房间与座位保留/);
  await confirm(guest);
  await guest.locator('#home-dock').waitFor();
  assert.deepEqual(await getIdentity(), before);
  assert.equal(frames.some(frame => frame.action?.type === 'leave'), false);
  const sameSeat = host.locator(`[data-player="${seatId}"]`);
  await host.waitForFunction(id => document.querySelector(`[data-player="${id}"]`)?.classList.contains('offline'), seatId);
  await action(guest, 'resume').click();
  await guest.locator('.waiting-banner').waitFor();
  assert.equal(await seat.getAttribute('data-player'), seatId);

  await action(guest, 'openSettings').first().click();
  await action(guest, 'leaveRoom').click();
  assert.match(await guest.locator('#room-dialog-copy').innerText(), /释放席位/);
  await confirm(guest);
  await guest.locator('#home-dock').waitFor();
  await sameSeat.waitFor({state: 'detached'});
  assert.equal(await getIdentity(), null);
  assert.equal(frames.filter(frame => frame.action?.type === 'leave').length, 1);

  await action(guest, 'homePractice').click();
  await guest.locator('#practice-count-3').check();
  await guest.locator('#practice-start').click();
  await guest.locator('.playing:not(.waiting) .turn-banner').waitFor();
  assert.equal(await guest.locator('.room-code-chip').count(), 0);
  assert.equal(await guest.locator('#player-orbit button').count(), 3);
  await action(guest, 'toggleSound').click();
  await action(guest, 'openSettings').first().click();
  const sound = guest.locator('#sound-enabled');
  assert.equal(await sound.isChecked(), false);
  await sound.check();
  assert.equal(await guest.evaluate(() => JSON.parse(localStorage.getItem('catan:sound'))), true);
  console.log('Home layouts, invite, copy, safe return, seat release and practice verified.');
} finally {
  await browser.close();
}
