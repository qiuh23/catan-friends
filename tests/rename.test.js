import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../shared/room.js';
import { applyModeration, disposition, emptyModeration, securityConfig } from '../shared/moderation.js';

const now = 1_000_000;
const command = (room, action) => ({ type: 'action', id: crypto.randomUUID(), revision: room.record.revision, action });
const send = (room, player, action) => room.handle(player, command(room, action), now);
const snapshot = (room, id) => room.snapshot(id, [], now).state;

function fixture() {
  const room = new Room(undefined, now);
  const host = room.join('host', '房主', now);
  const guest = room.join('guest', '朋友', now);
  send(room, host, { type: 'addBot' });
  const bot = room.record.game.players.at(-1).id;
  function start() {
    send(room, guest, { type: 'ready', ready: true });
    send(room, host, { type: 'start' });
  }
  return { room, host, guest, bot, start };
}

test('a paused Global match accepts a stale-revision rename once and persists the result and receipt', () => {
  const { room, host, guest, start } = fixture();
  const rename = command(room, { type: 'rename', name: '  远航者  ' });
  start();
  send(room, host, { type: 'pause' });
  const { revision, random, receipts, game } = structuredClone(room.record);
  const ack = { type: 'ack', id: rename.id, ok: true };
  assert.deepEqual(room.handle(guest, rename, now + 1), ack);
  assert.equal(room.record.updatedAt, now + 1);
  assert.equal(room.record.revision, revision);
  assert.equal(room.record.paused, true);
  assert.deepEqual(room.record.random, random);
  assert.deepEqual(room.record.receipts, receipts);
  assert.equal(room.record.chatSequence, 0);
  assert.deepEqual(room.record.game.log.at(-1), { id: game.log.at(-1).id + 1, text: '朋友 已将昵称改为「远航者」' });

  const own = snapshot(room, guest), peer = snapshot(room, host);
  assert.equal(own.renameRemaining, 0);
  assert.equal(own.players.find(p => p.id === guest).renameUsed, true);
  assert.equal(peer.renameRemaining, 1);
  assert.equal(peer.players.find(p => p.id === guest).name, '远航者');
  assert.equal(Object.hasOwn(peer.players.find(p => p.id === guest), 'renameUsed'), false);
  assert.deepEqual(peer.log, own.log);

  const saved = JSON.parse(JSON.stringify(room.record));
  const restored = new Room(structuredClone(saved), now + 2);
  assert.equal(restored.join('guest', '旧昵称', now + 2), guest);
  assert.equal(snapshot(restored, guest).players.find(p => p.id === guest).name, '远航者');
  assert.equal(snapshot(restored, guest).renameRemaining, 0);
  assert.deepEqual(restored.handle(guest, rename, now + 2), ack);
  assert.throws(() => send(restored, guest, { type: 'rename', name: '又一个昵称' }), /本局已修改过昵称/);
  assert.deepEqual(restored.record, saved);
});

test('Global rename and a simultaneous turn command succeed in either order', () => {
  for (const renameFirst of [true, false]) {
    const { room, host, guest, start } = fixture();
    start();
    const { id: actor } = room.record.game.players[room.record.game.turn];
    const renamer = actor === guest ? host : guest;
    const [vertex] = snapshot(room, actor).legal.settlement;
    const turn = command(room, { type: 'buildSettlement', vertex });
    const rename = command(room, { type: 'rename', name: '领航员' });
    const commands = [[renamer, rename], [actor, turn]];
    if (!renameFirst) commands.reverse();
    for (const [id, envelope] of commands) assert.equal(room.handle(id, envelope, now).ok, true);
    assert.equal(room.record.revision, turn.revision + 1);
    assert.equal(room.record.game.board.vertices[vertex].owner, actor);
    assert.equal(snapshot(room, renamer).renameRemaining, 0);
  }
});

test('rename rejects lobby, bot, malformed and unchanged names without consuming the allowance', () => {
  const { room, guest, bot, start } = fixture();
  assert.throws(() => send(room, guest, { type: 'rename', name: '新昵称' }), /请在对局开始后修改昵称/);
  start();
  const saved = structuredClone(room.record);
  assert.equal(snapshot(room, bot).renameRemaining, 0);
  assert.throws(() => send(room, bot, { type: 'rename', name: '新昵称' }), /只有真人玩家可以修改昵称/);
  for (const name of [undefined, 42, '', '   ', '长'.repeat(17), '\t有效', '控制\u0000', '格式\u200b']) {
    assert.throws(() => send(room, guest, { type: 'rename', name }), /昵称需要 1–16 个字符，且不能包含控制字符/);
  }
  assert.throws(() => send(room, guest, { type: 'rename', name: ' 朋友 ' }), /新昵称与当前昵称相同/);
  assert.deepEqual(room.record, saved);
  assert.equal(snapshot(room, guest).renameRemaining, 1);
  assert.equal(send(room, guest, { type: 'rename', name: ` ${'长'.repeat(16)} ` }).ok, true);
});

test('legacy saves get one rename and a rematch renews it while keeping the current nickname', () => {
  const { room, host, guest, start } = fixture();
  delete room.record.game.players.find(p => p.id === guest).renameUsed;
  start();
  const restored = new Room(JSON.parse(JSON.stringify(room.record)), now);
  assert.equal(snapshot(restored, guest).renameRemaining, 1);
  assert.equal(snapshot(restored, guest).players.find(p => p.id === guest).renameUsed, false);
  const rename = command(restored, { type: 'rename', name: '海' });
  restored.handle(guest, rename, now);
  restored.record.game.phase = 'finished';
  send(restored, host, { type: 'rematch' });
  assert.equal(snapshot(restored, guest).players.find(p => p.id === guest).name, '海');
  assert.equal(snapshot(restored, guest).players.find(p => p.id === guest).renameUsed, false);
  assert.throws(() => send(restored, guest, { type: 'rename', name: '下一局' }), /请在对局开始后修改昵称/);
  send(restored, guest, { type: 'ready', ready: true });
  send(restored, host, { type: 'start' });
  assert.equal(restored.handle(guest, rename, now).ok, true);
  assert.equal(snapshot(restored, guest).renameRemaining, 1);
  assert.equal(send(restored, guest, { type: 'rename', name: '下一局' }).ok, true);
});

test('a stationmaster reset locks an unused rename across room reload and rematch', () => {
  const { room, host, guest, start } = fixture();
  start();
  const config = securityConfig({ SECURITY_ADMIN_TOKEN: 'a'.repeat(40) });
  const { state: moderation } = disposition(room, emptyModeration(), {
    id: 'reset', action: 'reset-name', memberId: guest, reason: '昵称处置',
  }, config, now);
  applyModeration(room, moderation);
  const restored = new Room(JSON.parse(JSON.stringify(room.record)), now);
  applyModeration(restored, moderation);
  restored.record.game.phase = 'finished';
  send(restored, host, { type: 'rematch' });
  send(restored, guest, { type: 'ready', ready: true });
  send(restored, host, { type: 'start' });
  const view = snapshot(restored, guest);
  assert.equal(view.players.find(p => p.id === guest).name, moderation.names[guest]);
  assert.equal(view.players.find(p => p.id === guest).renameUsed, false);
  assert.equal(view.renameRemaining, 0);
  assert.equal(snapshot(restored, host).renameRemaining, 1);
  assert.throws(() => send(restored, guest, { type: 'rename', name: '自由昵称' }), /你的昵称已由站长重置，当前不可修改/);
});
