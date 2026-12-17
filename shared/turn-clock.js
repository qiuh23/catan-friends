import { UserError } from './errors.js';

export const TURN_PRESETS = [0, 60, 90, 120, 180];
export const DISCONNECT_GRACE_MS = 30_000;
export const RECONNECT_MIN_MS = 10_000;

export function turnSetting(value, practice) {
  if (value === undefined) return practice ? 0 : 120;
  if (!TURN_PRESETS.includes(value)) throw new UserError('请选择不限时、60、90、120 或 180 秒。');
  return value;
}

function duration(phase, seconds) {
  if (!seconds) return null;
  if (phase.startsWith('setup-')) return Math.min(60, seconds) * 1000;
  if (['discard', 'robber', 'steal'].includes(phase)) return Math.min(45, seconds) * 1000;
  return seconds * 1000;
}

// Absolute deadlines survive suspension/restart. If an alarm fires late, charge
// the elapsed time after grace to the turn, even on a simultaneous reconnect.
function sample(clock, now) {
  let { deadlineAt, remainingMs, graceDeadlineAt, graceRemainingMs } = clock;
  if (graceDeadlineAt !== null) {
    graceRemainingMs = Math.max(0, graceDeadlineAt - now);
    if (!graceRemainingMs) {
      if (remainingMs !== null) deadlineAt = graceDeadlineAt + remainingMs;
      graceDeadlineAt = null;
    }
  }
  if (deadlineAt !== null) remainingMs = Math.max(0, deadlineAt - now);
  return { deadlineAt, remainingMs, graceDeadlineAt, graceRemainingMs };
}

export function syncTurnClock(record, online, now) {
  const { game: g, paused, turnSeconds } = record;
  if (['lobby', 'finished'].includes(g.phase)) {
    record.turnTimer = null;
    return;
  }
  // No revision or pending-list component: trades, chat and another player's
  // discard must not restart a running clock. The snake can repeat a seat.
  const key = [g.turnNo, g.turn, g.setupIndex, g.phase].join('/');
  const previous = record.turnTimer?.key === key ? record.turnTimer.actors : [];
  // Roll and action have separate deadlines but share the seat's freeze
  // budget, including when a card or a seven temporarily interrupts play.
  const main = g.phase === 'roll' || g.phase === 'action';
  const turn = [g.turnNo, g.turn].join('/');
  let mainGrace = record.turnTimer?.turn === turn ? record.turnTimer.mainGrace : undefined;
  const players = g.phase === 'discard' ? g.players.filter(p => g.discards[p.id]) : [g.players[g.turn]];
  const actors = players.map(({ id, bot }) => {
    const old = previous.find(c => c.id === id);
    const clock = old ? { ...old, ...sample(old, now) } : {
      id, remainingMs: duration(g.phase, turnSeconds),
      graceRemainingMs: main ? (mainGrace ?? DISCONNECT_GRACE_MS) : DISCONNECT_GRACE_MS,
      floorUsed: false, offline: false,
    };
    const offline = !bot && (online === undefined ? clock.offline : !online.includes(id));
    if (main) mainGrace = clock.graceRemainingMs;
    if (clock.offline && !offline) clock.reconnected = true;
    if (!paused && !offline && clock.reconnected) {
      if (!clock.floorUsed && clock.remainingMs > 0 && clock.remainingMs < RECONNECT_MIN_MS) {
        clock.remainingMs = RECONNECT_MIN_MS;
        clock.floorUsed = true;
      }
      delete clock.reconnected;
    }
    clock.offline = offline;
    const protectedNow = offline && clock.graceRemainingMs > 0 && clock.remainingMs !== 0;
    clock.graceDeadlineAt = !paused && protectedNow ? now + clock.graceRemainingMs : null;
    clock.deadlineAt = !paused && !protectedNow && clock.remainingMs !== null ? now + clock.remainingMs : null;
    return clock;
  });
  record.turnTimer = { key, turn, mainGrace, actors };
}

export function turnWake(record) {
  const times = record.turnTimer?.actors.flatMap(c => [c.deadlineAt, c.graceDeadlineAt]).filter(Number.isFinite);
  return times?.length ? Math.min(...times) : null;
}

export function projectTurnClock(record, now) {
  const turnTimer = record.turnTimer ? {
    actors: record.turnTimer.actors.map(c => ({ id: c.id, offline: c.offline, ...sample(c, now) })),
  } : null;
  const pending = !record.paused && record.turnSeconds === 0 && turnTimer
    ? turnTimer.actors.filter(c => c.offline && !c.graceRemainingMs).map(c => c.id) : [];
  return { turnSeconds: record.turnSeconds, turnTimer, disconnectIntervention: pending.length ? pending : null };
}
