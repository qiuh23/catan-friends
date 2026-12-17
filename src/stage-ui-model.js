import { COSTS, DEV_NAMES } from '../shared/game.js';
import { buildAvailability, buildNames } from './commerce.js';
import { requiredTask } from './table-layout.js';

const idle = {kind: 'idle'};
const isMine = s => s?.players[s.turn]?.id === s?.me;
const me = s => s.players.find(p => p.id === s.me);

export function deriveConnectionState(status) {
  if (status === 'connected') return 'online';
  return ['connecting', 'reconnecting'].includes(status) ? 'reconnecting' : 'offline';
}

export function deriveCanSubmit({state, status, pendingSubmission, allowWhenPaused = false}) {
  return status === 'connected' && !pendingSubmission && (allowWhenPaused || !state?.room?.paused);
}

export function submissionHint({state, status, pendingSubmission}) {
  if (status !== 'connected') return '连接中断，恢复后可提交';
  if (state?.room?.paused) return '对局已暂停，继续后可提交';
  return pendingSubmission?.label || '';
}

export function submissionSettled(pending, revision) {
  return Boolean(pending?.acked && (['leave', 'close'].includes(pending.actionType) || revision > pending.sentRevision));
}

export function exchangeOutcome({done, total}, reason) {
  if (done === total) return total === 1 ? '兑换完成' : `已完成 ${done} 次兑换`;
  return `已完成 ${done} / ${total} 次兑换，剩余未完成：${reason || '对局状态已变化'}`;
}

export function newStageSession() {
  return {workspace: idle, dismissedTaskKey: '', stashedAfterDismiss: null, pausedWorkspace: null, notice: ''};
}

export function stageSheet(sheet, context = {}) {
  const defaults = {
    players: {focusPlayerId: ''},
    trade: {tab: 'players', composing: false, counterOfferId: '', pendingBuildIntent: '',
      confirmAcceptOfferId: '', confirmAcceptCounterId: '', bankProgress: null},
  };
  return {kind: 'sheet', sheet, context: {...defaults[sheet], ...context}};
}

export function dismissWorkspace(session) {
  const w = session.workspace;
  return {...session, workspace: idle, notice: '', ...(w.kind === 'mandatoryTask'
    ? {dismissedTaskKey: w.taskKey, stashedAfterDismiss: w.stashed} : {})};
}

export function playableDevelopment(s, card) {
  return Boolean(card && card.type !== 'victory' && card.bought < s.turnNo &&
    !s.playedDev && !s.room?.paused && isMine(s) && ['roll', 'action'].includes(s.phase));
}

// A task or pause cancels a serial exchange after its in-flight command.
// A restored trade must never inherit a progress lock from that command.
function suspend(w) {
  return w.sheet === 'trade' && w.context.bankProgress
    ? stageSheet('trade', {...w.context, bankProgress:null}) : w;
}

function validWorkspace(w, prev, s, domestic) {
  if (w.kind === 'placing') {
    return s.phase === 'action' && isMine(s) && (!prev || prev.turnNo === s.turnNo) &&
      buildAvailability(s, w.buildKind).can ? w : idle;
  }
  if (w.kind !== 'sheet') return idle;
  const c = w.context;
  switch (w.sheet) {
    case 'log': case 'settings': case 'players': return w;
    case 'result': return s.phase === 'finished' ? w : idle;
    case 'rename': return !domestic && s.phase !== 'lobby' && !me(s)?.bot && s.renameRemaining === 1 ? w : idle;
    case 'hand': return s.board && s.phase !== 'finished' ? w : idle;
    case 'port': return s.board?.ports?.some(p => p.id === c.portId) ? w : idle;
    case 'development':
      return playableDevelopment(s, me(s)?.dev?.find(card => card.id === c.cardId)) ? w : idle;
    case 'trade': {
      if (s.phase !== 'action' || (!isMine(s) && !s.offer)) return idle;
      const changed = Boolean(prev && prev.offer?.id !== s.offer?.id);
      const bankOnly = s.pairStep === 'secondary';
      const reset = changed || bankOnly || !s.offer;
      const confirm = !reset && c.confirmAcceptOfferId === s.offer.id;
      const counter = confirm && s.offer.counters?.some(x => x.id === c.confirmAcceptCounterId);
      return stageSheet('trade', {
        ...c,
        tab: bankOnly ? 'bank' : !isMine(s) ? 'players' : c.tab,
        pendingBuildIntent: isMine(s) ? c.pendingBuildIntent : '',
        composing: !changed && !bankOnly && isMine(s) && c.composing,
        counterOfferId: !reset && c.counterOfferId === s.offer.id ? c.counterOfferId : '',
        confirmAcceptOfferId: confirm && (!c.confirmAcceptCounterId || counter) ? c.confirmAcceptOfferId : '',
        confirmAcceptCounterId: counter ? c.confirmAcceptCounterId : '',
      });
    }
    default: return idle;
  }
}

// Reconcile only the server-filtered view. Draft quantities stay in the room-scoped
// input map, so hiding a sheet never serializes or destroys its form state.
export function reconcileWorkspace(session, prev, next, {domestic = false, reopenTask = false} = {}) {
  const initial = newStageSession();
  if (!next || (next.phase === 'lobby' && prev?.phase !== 'lobby')) return initial;
  const result = {...initial, ...session, notice: ''};
  let w = result.workspace;
  if (next.phase === 'finished' || next.phase === 'lobby') {
    return {...initial, workspace: validWorkspace(w, prev, next, domestic)};
  }
  if (next.room?.paused) {
    if (w.kind === 'placing' || w.kind === 'mandatoryTask' || ['trade', 'development'].includes(w.sheet)) {
      return {...result, workspace: idle, pausedWorkspace: suspend(w)};
    }
    return {...result, workspace: validWorkspace(w, prev, next, domestic)};
  }
  if (result.pausedWorkspace) {
    if (w.kind === 'idle' || result.pausedWorkspace.kind === 'mandatoryTask') w = result.pausedWorkspace;
    result.pausedWorkspace = null;
  }
  const task = requiredTask(next);
  if (task && !reopenTask && task.key === result.dismissedTaskKey) {
    return {...result, workspace: validWorkspace(w, prev, next, domestic)};
  }
  const stashed = w.kind === 'mandatoryTask' ? w.stashed : result.stashedAfterDismiss;
  if (task) {
    const victim = w.taskKey === task.key && next.legal?.victims?.includes(w.selectedVictimId)
      ? w.selectedVictimId : '';
    return {...initial, workspace: {
      kind: 'mandatoryTask', taskKey: task.key, taskKind: next.phase, selectedVictimId: victim,
      stashed: stashed || (w.kind === 'sheet' ? suspend(w) : null),
    }};
  }
  const workspace = validWorkspace(stashed || w, prev, next, domestic);
  return {...initial, workspace, notice: stashed && workspace.kind === 'idle'
    ? '局面已变化，之前的操作已失效，请重新选择。' : ''};
}

export function deriveStagePanelCompat(w) {
  if (w.kind === 'mandatoryTask') return 'decision';
  if (w.kind !== 'sheet') return '';
  return ['trade', 'development'].includes(w.sheet) ? 'decision' : w.sheet;
}

export function deriveStageTitle(s, w) {
  if (!s) return '';
  if (w.kind === 'mandatoryTask') return requiredTask(s)?.title || '';
  if (w.kind !== 'sheet') return '';
  if (w.sheet === 'development') return DEV_NAMES[me(s)?.dev?.find(c => c.id === w.context.cardId)?.type] || '';
  return ({players: s.phase === 'lobby' ? `本桌玩家 · ${s.players.length} 人` : '全桌玩家与奖项',
    log: '岛屿记事', settings: '对局设置', hand: '发展卡与库存', port: '海岸港口',
    result: '本局结算', rename: '修改昵称', trade: '交换资源'})[w.sheet] || '';
}

export function derivePlacingInfo(s, w) {
  if (!s?.board || !isMine(s) || s.room?.paused) return null;
  let mode, label;
  const owned = pieces => pieces.filter(p => p.owner === s.me).length;
  switch (s.phase) {
    case 'setup-settlement': mode = 'settlement'; label = `放第 ${owned(s.board.vertices) + 1} 座村庄`; break;
    case 'setup-road': mode = 'road'; label = `放第 ${owned(s.board.edges) + 1} 条道路`; break;
    case 'road-building': mode = 'road'; label = `免费铺路 · 剩 ${s.freeRoads} 条`; break;
    case 'robber': mode = 'robber'; label = '移动强盗'; break;
    case 'action':
      if (w.kind !== 'placing') return null;
      mode = w.buildKind; label = `正在建${buildNames[mode]}`; break;
    default: return null;
  }
  return {mode, label, count: s.legal[mode]?.length || 0, cost: s.phase === 'action' ? COSTS[mode] : {}};
}

export function projectStage({state, workspace, status, pendingSubmission}) {
  const w = workspace, context = w.context || {};
  const gate = {state, status, pendingSubmission};
  const placingInfo = derivePlacingInfo(state, w);
  return {
    workspace, pendingSubmission, connectionState: deriveConnectionState(status),
    canSubmit: deriveCanSubmit(gate), canSubmitWhilePaused: deriveCanSubmit({...gate, allowWhenPaused: true}),
    submissionHint: submissionHint(gate), task: requiredTask(state),
    stageTitle: deriveStageTitle(state, w), stagePanel: deriveStagePanelCompat(w),
    panel: ['trade', 'development'].includes(w.sheet) ? w.sheet : '',
    cardId: context.cardId || '', selectedPort: context.portId ?? null, focusPlayerId: context.focusPlayerId || '',
    tradeView: context.tab || 'players', tradeComposing: Boolean(context.composing),
    counterOfferId: context.counterOfferId || '', pendingBuildIntent: context.pendingBuildIntent || '',
    confirmAcceptOfferId: context.confirmAcceptOfferId || '', confirmAcceptCounterId: context.confirmAcceptCounterId || '',
    bankProgress: context.bankProgress || null, selectedVictimId: w.selectedVictimId || '',
    selectedBuild: w.buildKind || '', placingInfo, placingMode: placingInfo?.mode || '',
  };
}

// Measure from the server sample, independent of the client's wall-clock offset.
// During simultaneous discards, prioritize my own deadline, then the next due.
export function stageCountdown(state, receivedAt, now = Date.now()) {
  const room = state?.room, actors = room?.turnTimer?.actors;
  if (!actors?.length) return null;
  const at = room.serverNow + Math.max(0, now - receivedAt);
  const clocks = actors.map(c => {
    const grace = c.offline ? (c.graceDeadlineAt ?? at + c.graceRemainingMs) - at : 0;
    const remaining = c.deadlineAt != null ? c.deadlineAt - at
      : c.remainingMs == null ? null : c.remainingMs + Math.min(0, grace);
    return {
      id: c.id, name: state.players.find(p => p.id === c.id)?.name,
      grace: Math.ceil(Math.max(0, grace) / 1000),
      seconds: remaining == null ? null : Math.ceil(Math.max(0, remaining) / 1000),
    };
  });
  const primary = clocks.find(c => c.id === state.me) ||
    clocks.sort((a, b) => (a.seconds + a.grace) - (b.seconds + b.grace))[0];
  return {primary, protectedPlayers: clocks.filter(c => c.grace > 0)};
}
