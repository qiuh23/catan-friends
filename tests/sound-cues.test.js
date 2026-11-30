import test from 'node:test';
import assert from 'node:assert/strict';
import {createSoundPlayer, evaluateAudioCues} from '../src/sound-cues.js';

const waiting = {
  me: 'me', turn: 1, turnNo: 0, phase: 'lobby', pairStep: 'primary',
  players: [{id: 'me', online: true}, {id: 'other', online: true}],
  board: null, dice: null, robber: null, room: {paused: false},
};
const roll = {
  ...waiting, turn: 0, turnNo: 1, phase: 'roll', robber: 0,
  board: {vertices: [{id: 1, owner: 'me', level: 1}], edges: [{id: 0, owner: null}]},
};
const flags = ({turn, dice, place, pulse}) => [turn, dice, place, pulse];

function session(options = {}) {
  const ctx = {roomKey: 'ABC234', connected: true, hidden: false, soundEnabled: true, ...options};
  let previous;
  return (next, live = {}) => {
    const result = evaluateAudioCues(previous, next, {...ctx, ...live});
    previous = next;
    const {lastTurnKey, lastDiceKey, lastBuildKey} = result;
    Object.assign(ctx, {lastTurnKey, lastDiceKey, lastBuildKey});
    return result;
  };
}

test('first and repeated snapshots are silent and muting leaves the turn pulse available', () => {
  const refresh = session();
  const first = refresh(roll);
  assert.deepEqual(flags(first), [false, false, false, false]);
  assert.ok(first.lastTurnKey && first.lastBuildKey);
  assert.deepEqual(flags(refresh(structuredClone(roll))), [false, false, false, false]);

  const enter = session();
  enter(waiting);
  assert.deepEqual(flags(enter(roll, {soundEnabled: false})), [false, false, false, true]);
  assert.deepEqual(flags(enter(roll)), [false, false, false, false]);
});

test('inactive sessions never announce turns', () => {
  for (const [next, live] of [
    [roll, {connected: false}],
    [roll, {hidden: true}],
    [{...roll, room: {paused: true}}, {}],
    [{...roll, phase: 'finished'}, {}],
    [{...roll, me: 'spectator'}, {}],
    [{...roll, players: [{id: 'me', online: false}, waiting.players[1]]}, {}],
  ]) {
    const update = session();
    update(waiting);
    assert.deepEqual(flags(update(next, live)), [false, false, false, false]);
  }
});

test('dice and placement track newly changed public dice, pieces and robber state', () => {
  const update = session();
  update(waiting);
  assert.deepEqual(flags(update(roll)), [true, false, false, true]);
  const action = {...roll, phase: 'action', dice: [2, 5]};
  assert.deepEqual(flags(update(action)), [false, true, false, false]);
  const paired = {...action, turnNo: 2, turn: 1, pairStep: 'secondary'};
  assert.deepEqual(flags(update(paired)), [false, false, false, false]);
  const secondRoll = {...roll, turnNo: 3};
  assert.deepEqual(flags(update(secondRoll)), [true, false, false, true]);
  const secondAction = {...action, turnNo: 3};
  assert.deepEqual(flags(update(secondAction)), [false, true, false, false]);
  const road = {...secondAction, board: {...roll.board, edges: [{id: 0, owner: 'me'}]}};
  assert.equal(update(road).place, true);
  const city = {...road, board: {...road.board, vertices: [{id: 1, owner: 'me', level: 2}]}};
  assert.equal(update(city).place, true);
  const robber = {...city, robber: 1};
  assert.equal(update(robber).place, true);
  assert.equal(update(structuredClone(robber)).place, false);
});

test('sound player degrades gracefully without Web Audio', () => {
  const player = createSoundPlayer();
  for (const action of ['playTurn', 'playDice', 'playPlace']) assert.doesNotThrow(player[action]);
});
