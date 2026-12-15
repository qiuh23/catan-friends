import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { fixture } from '../scripts/map-first-fixture.js';
import { act, viewFor, COSTS } from '../shared/game.js';
import { emptyHand, RESOURCES } from '../shared/board.js';
import { Room } from '../shared/room.js';
import {
  buildAvailability,
  bankDraftFromShortage,
  bankDraftFromPort,
  normalizeTradeDraft,
} from '../src/commerce.js';
import {
  mergeFeedbackEvents,
  formatFeedbackNotice,
  rollGainItems,
} from '../src/action-feedback.js';

function rollSum(g, sum) {
  let i = 0;
  const a = Math.max(1, sum - 6);
  const b = sum - a;
  return act(g, g.players[g.turn].id, { type: 'roll' }, () => [(a - 1) / 6 + 0.01, (b - 1) / 6 + 0.01][i++]);
}

function setHand(g, id, hand) {
  const p = g.players.find(player => player.id === id);
  for (const r of RESOURCES) {
    g.bank[r] += p.hand[r];
    p.hand[r] = hand[r] || 0;
    g.bank[r] -= p.hand[r];
  }
}

test('buildAvailability exposes status, concise shortage/free badges and shortage-to-bank draft prefill', () => {
  const g = fixture(4);
  g.board.vertices.forEach(v => { v.owner = null; v.level = 0; });
  g.board.edges.forEach(e => { e.owner = null; });
  const v0 = g.board.vertices[0];
  v0.owner = 'p0';
  v0.level = 1;
  g.board.edges[v0.edges[0]].owner = 'p0';

  const s = viewFor(g, 'p0');
  s.room = { paused: false };
  const me = s.players.find(p => p.id === 'p0');

  // Ready road
  me.hand = { wood: 1, brick: 1, sheep: 0, wheat: 0, ore: 0 };
  const roadReady = buildAvailability(s, 'road');
  assert.equal(roadReady.status, 'ready');
  assert.equal(roadReady.badge, '可建');

  // Shortage 1 resource: 差1砖
  me.hand = { wood: 4, brick: 0, sheep: 0, wheat: 0, ore: 0 };
  const roadShort = buildAvailability(s, 'road');
  assert.equal(roadShort.status, 'shortage');
  assert.equal(roadShort.badge, '差1砖');
  assert.equal(roadShort.shortageText, '缺砖1');
  assert.deepEqual(bankDraftFromShortage(s, 'brick', COSTS.road), { give: 'wood', want: 'brick' });

  // Shortage 2 resources total 2: 差羊麦
  me.hand = { wood: 1, brick: 1, sheep: 0, wheat: 0, ore: 0 };
  s.legal.settlement = [10];
  const settleShort = buildAvailability(s, 'settlement');
  assert.equal(settleShort.status, 'shortage');
  assert.equal(settleShort.badge, '差羊麦');

  // Shortage > 2 total: 差5张
  me.hand = emptyHand();
  const cityShort = buildAvailability(s, 'city');
  assert.equal(cityShort.status, 'shortage');
  assert.equal(cityShort.badge, '差5张');

  // Free road-building badge
  s.phase = 'road-building';
  s.freeRoads = 2;
  const freeRoad = buildAvailability(s, 'road');
  assert.equal(freeRoad.status, 'free');
  assert.equal(freeRoad.badge, '免费×2');

  // Port draft prefers owned specific port resource and available bank target
  const portDraft = bankDraftFromPort(s, 'sheep');
  assert.equal(portDraft.give, 'sheep');
  assert.notEqual(portDraft.want, 'sheep');
});

test('produce() and roll ledger publish exact public payouts and robber blocks without leaking private hands or theft', () => {
  let g = fixture(4);
  g.phase = 'roll';
  g.board.vertices.forEach(v => { v.owner = null; v.level = 0; });
  for (const p of g.players) setHand(g, p.id, emptyHand());
  for (const t of g.board.tiles) if (t.number) t.number = 2;

  const woodTile = g.board.tiles.find(t => t.resource === 'wood');
  const wheatTile = g.board.tiles.find(t => t.resource === 'wheat');
  const oreTile = g.board.tiles.find(t => t.resource === 'ore');
  woodTile.number = 8;
  wheatTile.number = 8;
  oreTile.number = 8;
  const woodVertex = woodTile.vertices.find(id => !wheatTile.vertices.includes(id) && !oreTile.vertices.includes(id));
  const wheatVertex = wheatTile.vertices.find(id => !woodTile.vertices.includes(id) && !oreTile.vertices.includes(id));
  const oreVertex = oreTile.vertices.find(id => !woodTile.vertices.includes(id) && !wheatTile.vertices.includes(id));
  Object.assign(g.board.vertices[woodVertex], { owner: 'p0', level: 1 });
  Object.assign(g.board.vertices[wheatVertex], { owner: 'p0', level: 2 });
  Object.assign(g.board.vertices[oreVertex], { owner: 'p1', level: 1 });
  g.robber = oreTile.id;

  const beforeSeq = g.presentation.sequence;
  g = rollSum(g, 8);

  // Structured public lastRoll snapshot
  assert.equal(g.lastRoll.sum, 8);
  assert.deepEqual(g.lastRoll.dice, [2, 6]);
  assert.deepEqual(g.lastRoll.payouts, [{ playerId: 'p0', resources: { wood: 1, wheat: 2 } }]);
  assert.deepEqual(g.lastRoll.blocked, [{ tileId: oreTile.id, resource: 'ore', number: 8 }]);
  assert.deepEqual(g.lastRoll.shortages, []);

  // Log entry carries matching structured ledger
  const logEntry = g.log.at(-1);
  assert.ok(logEntry.ledger);
  assert.deepEqual(logEntry.ledger, g.lastRoll);
  assert.match(logEntry.text, /\+木1/);
  assert.match(logEntry.text, /\+麦2/);
  assert.match(logEntry.text, /强盗阻断/);

  // Projection privacy: identical across players, strips forged private fields
  g.lastRoll.secret = 'private-hand';
  const v0 = viewFor(g, 'p0');
  const v1 = viewFor(g, 'p1');
  assert.deepEqual(v0.lastRoll, v1.lastRoll);
  assert.equal(v0.lastRoll.secret, undefined);
  assert.ok(!JSON.stringify(v1.lastRoll).includes('hand'));
  assert.deepEqual(rollGainItems(v0.lastRoll, 'p0'), [
    { resource: 'wood', count: 1 },
    { resource: 'wheat', count: 2 },
  ]);
  assert.deepEqual(rollGainItems(v1.lastRoll, 'p1'), []);

  // Same-roll production + robber block burst preserves BOTH production and block text
  const burst = g.presentation.events.filter(e => e.id > beforeSeq);
  assert.equal(burst.length, 2);
  const merged = mergeFeedbackEvents(burst);
  const notice = formatFeedbackNotice(merged);
  assert.match(notice, /收获，2 处地块产出/);
  assert.match(notice, /强盗阻断 1 处地块/);
  assert.doesNotMatch(notice, /\+1 项（记录）/);

  // Cross-turn queued burst must NOT attach old robber block to a later roll
  const crossTurn = mergeFeedbackEvents([
    { id: 10, actorId: 'p0', kind: 'production', text: 'p0 掷出 8 · p0 收获，1 处地块产出。', targets: [{ kind: 'tile', id: woodTile.id }] },
    { id: 11, actorId: 'p0', kind: 'blocked', text: '强盗阻断 · 此处没有产出。', targets: [{ kind: 'tile', id: oreTile.id }] },
    { id: 12, actorId: 'p0', kind: 'roll', text: 'p0 掷出 7，等待弃牌与移动强盗。', targets: [] },
  ]);
  const crossNotice = formatFeedbackNotice(crossTurn);
  assert.doesNotMatch(crossNotice, /掷出 7.*强盗阻断/);
  assert.match(crossNotice, /掷出 7/);

  // Roll 7 + robber steal never leaks stolen card type in lastRoll or log
  g.phase = 'roll';
  setHand(g, 'p1', { ore: 3 });
  g = rollSum(g, 7);
  assert.equal(g.lastRoll.sum, 7);
  assert.deepEqual(g.lastRoll.payouts, []);
  g = act(g, 'p0', { type: 'moveRobber', tile: woodTile.id });
  g.board.vertices[woodTile.vertices[1]].owner = 'p1';
  g.board.vertices[woodTile.vertices[1]].level = 1;
  g.phase = 'steal';
  g = act(g, 'p0', { type: 'steal', victim: 'p1' }, () => 0);
  const v2 = viewFor(g, 'p2');
  assert.ok(!JSON.stringify(v2.lastRoll).includes('ore'));
  assert.ok(!JSON.stringify(v2.log.at(-1)).includes('ore'));
});

test('structured declineTrade, counterTrade and acceptCounterTrade enforce linkage, auth, privacy, validity and concurrency in CN & Global', async () => {
  for (const edition of ['cn', 'global']) {
    const room = new Room(undefined, Date.now(), edition);
    let g = fixture(4);
    setHand(g, 'p0', { wood: 3, brick: 1, sheep: 0, wheat: 0, ore: 0 });
    setHand(g, 'p1', { wood: 0, brick: 0, sheep: 0, wheat: 1, ore: 2 });
    setHand(g, 'p2', { wood: 0, brick: 0, sheep: 1, wheat: 0, ore: 1 });
    g = act(g, 'p0', { type: 'offerTrade', give: { wood: 1 }, want: { ore: 1 } });
    room.record.game = g;
    room.record.hostId = 'p0';
    const offerId = g.offer.id;

    // Proposer cannot decline own offer or counter own offer
    assert.throws(
      () => room.handle('p0', { id: 'self-dec', revision: room.record.revision, action: { type: 'declineTrade', offerId } }),
      /撤销报价/,
    );
    assert.throws(
      () => room.handle('p0', { id: 'self-cnt', revision: room.record.revision, action: { type: 'counterTrade', offerId, give: { wood: 1 }, want: { ore: 1 } } }),
      /交易已失效/,
    );

    // Recipient p1 declines offer; duplicate decline and direct accept after decline are rejected
    room.handle('p1', { id: 'dec-1', revision: room.record.revision, action: { type: 'declineTrade', offerId } });
    assert.deepEqual(room.record.game.offer.declinedBy, ['p1']);
    assert.throws(
      () => room.handle('p1', { id: 'dec-2', revision: room.record.revision, action: { type: 'declineTrade', offerId } }),
      /已拒绝/,
    );
    assert.throws(
      () => room.handle('p1', { id: 'acc-after-dec', revision: room.record.revision, action: { type: 'acceptTrade', offerId } }),
      /已拒绝/,
    );

    // Recipient p2 sends counter-offer asking for 2 wood (even if proposer might or might not have 4 brick:
    // counterTrade must NOT leak proposer's hidden hand on submission!)
    room.handle('p2', {
      id: 'cnt-probe',
      revision: room.record.revision,
      action: { type: 'counterTrade', offerId, give: { ore: 1 }, want: { brick: 4 } },
    });
    const probeCounterId = room.record.game.offer.counters[0].id;
    assert.throws(
      () => room.handle('p0', { id: 'acc-short', revision: room.record.revision, action: { type: 'acceptCounterTrade', offerId, counterId: probeCounterId } }),
      /资源不足/,
    );
    // Non-owner cannot accept or decline a counter-offer
    assert.throws(
      () => room.handle('p1', { id: 'unauth-acc', revision: room.record.revision, action: { type: 'acceptCounterTrade', offerId, counterId: probeCounterId } }),
      /交易已失效/,
    );
    assert.throws(
      () => room.handle('p1', { id: 'unauth-dec', revision: room.record.revision, action: { type: 'declineTrade', offerId, counterId: probeCounterId } }),
      /只有报价发起方/,
    );

    // Proposer declines p2's unaffordable counter-offer
    room.handle('p0', {
      id: 'dec-cnt',
      revision: room.record.revision,
      action: { type: 'declineTrade', offerId, counterId: probeCounterId },
    });
    assert.equal(room.record.game.offer.counters.length, 0);

    // Recipient p1 changes mind and submits counter-offer (clears p1 from declinedBy)
    room.handle('p1', {
      id: 'cnt-p1',
      revision: room.record.revision,
      action: { type: 'counterTrade', offerId, give: { ore: 1 }, want: { wood: 2 } },
    });
    assert.deepEqual(room.record.game.offer.declinedBy, []);
    const counterId = room.record.game.offer.counters[0].id;

    // Concurrent race at same revision: p0 accepts counter vs p2 accepts original offer -> strictly 1 succeeds
    const rev = room.record.revision;
    const race = await Promise.allSettled([
      Promise.resolve().then(() => room.handle('p0', { id: 'race-0', revision: rev, action: { type: 'acceptCounterTrade', offerId, counterId } })),
      Promise.resolve().then(() => room.handle('p2', { id: 'race-1', revision: rev, action: { type: 'acceptTrade', offerId } })),
    ]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(room.record.game.offer, null);
    assert.equal(room.record.game.players[0].hand.wood, 1);
    assert.equal(room.record.game.players[0].hand.ore, 1);
    assert.equal(room.record.game.players[1].hand.wood, 2);
    assert.equal(room.record.game.players[1].hand.ore, 1);

    // Stale counter/offer cannot be re-accepted; CN still rejects free text
    assert.throws(
      () => room.handle('p0', { id: 'stale-cnt', revision: room.record.revision, action: { type: 'acceptCounterTrade', offerId, counterId } }),
      /交易已失效/,
    );
    if (edition === 'cn') {
      assert.throws(
        () => room.handle('p1', { id: 'cn-text', revision: room.record.revision, action: { type: 'declineTrade', offerId, text: '不要' } }),
        /不提供玩家交流功能/,
      );
    }
  }
});

test('Stage 5 React components adapt the dock to placement, offer tactile discard and retain trade and roll details', async () => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: 'automatic' },
    define: { __SITE_EDITION__: '"global"' },
  });
  try {
    const { GameControls, Banner, Hand, StageContent } = await server.ssrLoadModule('/src/ui/table.tsx');
    const { TradePanel } = await server.ssrLoadModule('/src/ui/commerce.tsx');

    const g = fixture(4);
    g.board.vertices.forEach(v => { v.owner = null; v.level = 0; });
    const woodPort = g.board.ports.find(p => p.resource === 'wood');
    Object.assign(g.board.vertices[woodPort.vertices[0]], { owner: 'p0', level: 1 });
    const anyPort = g.board.ports.find(p => p.resource === 'any');
    Object.assign(g.board.vertices[anyPort.vertices[0]], { owner: 'p0', level: 1 });

    const state = viewFor(g, 'p0');
    state.room = { paused: false };
    const me = state.players.find(p => p.id === 'p0');
    me.hand = { wood: 2, brick: 0, sheep: 3, wheat: 1, ore: 0 };

    const draft = new Map();
    normalizeTradeDraft(state, draft);

    const model = {
      state,
      status: 'connected',
      statusText: '已连接',
      busy: false,
      connectionState: 'online',
      canSubmit: true,
      placingInfo: {mode:'road', cost:COSTS.road, label:'正在建道路', count:2},
      isHost: true,
      myTurn: true,
      task: null,
      selectedBuild: 'road',
      placingMode: 'road',
      buildMenuOpen: true,
      shortageBuild: '',
      panel: '',
      cardId: '',
      stagePanel: 'log',
      stageTitle: '岛屿记事',
      selectedPort: woodPort.id,
      tradeView: 'bank',
      draft,
      handGains: { id: 1, items: [{ resource: 'wood', count: 1 }, { resource: 'wheat', count: 2 }] },
    };

    const renderDock = () => renderToStaticMarkup(React.createElement(GameControls,{model}));
    const dockHtml = renderDock();
    assert.match(dockHtml, /正在建道路 · 取消/);
    assert.doesNotMatch(dockHtml, /data-build=|data-action="endTurn"/);

    assert.match(dockHtml, /可选 2 处/);
    const ref = renderToStaticMarkup(React.createElement(Hand,{model}));
    assert.match(ref,/is-placing-ref/);
    assert.equal((ref.match(/cost-delta">-1/g)||[]).length,2);
    assert.doesNotMatch(ref,/data-action/);
    model.placingInfo = null;
    model.selectedBuild = '';
    model.placingMode = '';
    model.shortageBuild = 'road';
    state.legal.road = [0];
    const shortDockHtml = renderDock();
    assert.equal([...shortDockHtml.matchAll(/data-build="([^"]+)"/g)].map(m=>m[1]).join(','),'road,settlement,city,development');
    assert.match(shortDockHtml, /recipe-dot brick is-missing/);
    assert.match(shortDockHtml, /data-resource="brick" data-build-kind="road"[^>]*data-action="tradeForShortage"/);

    state.phase = 'road-building';
    model.placingMode = 'road';
    model.placingInfo = {mode:'road',cost:{},label:'免费铺路 · 剩 2 条',count:1};
    assert.match(renderDock(),/免费铺路 · 剩 2 条.*可选 1 处/);
    assert.doesNotMatch(renderDock(),/closeCost/);
    model.placingInfo = null;
    state.phase = 'action';
    model.placingMode = '';
    model.shortageBuild = '';

    const handHtml = renderToStaticMarkup(React.createElement(Hand, { model }));
    assert.match(handHtml, /hand-gain-strip/);
    assert.match(handHtml, /\+木<b>1<\/b>/);
    assert.match(handHtml, /\+麦<b>2<\/b>/);

    // Required discard takes priority in the hub and uses tap controls.
    state.phase = 'discard';
    state.dice = [3, 4];
    state.discards = { p0: 4 };
    model.task = { key: 'discard:1:4', title: '请弃掉 4 张资源', description: '需要你处理' };
    const bannerHtml = renderToStaticMarkup(React.createElement(Banner, { model }));
    assert.doesNotMatch(bannerHtml, /class="dice-pair"/);
    assert.match(bannerHtml, /去弃牌/);
    model.stagePanel = 'decision';
    const discardHtml = renderToStaticMarkup(React.createElement(StageContent,{model}));
    assert.equal((discardHtml.match(/class="qty-card /g)||[]).length,5);
    assert.doesNotMatch(discardHtml,/type="number"/);
    assert.match(discardHtml,/type="submit" class="primary" disabled=""/);

    state.phase = 'action';
    model.task = null;
    me.dev = [{id:'plenty-1',type:'plenty',bought:0}];
    model.panel = 'development';
    model.cardId = 'plenty-1';
    const renderDecision = () => renderToStaticMarkup(React.createElement(StageContent,{model}));
    assert.doesNotMatch(renderDecision(),/type="number"/);
    assert.match(renderDecision(),/type="submit" class="primary" disabled=""/);
    model.draft.set('plenty-wood','2');
    assert.match(renderDecision(),/id="plenty-wood" data-qty-output="" data-value="2"/);
    assert.match(renderDecision(),/type="submit" class="primary">打出/);
    model.panel = '';
    model.cardId = '';

    // 4. Bank view shows holding count + optimal rates (2:1 wood, 3:1 others via generic port)
    state.phase = 'action';
    model.task = null;
    const bankHtml = renderToStaticMarkup(React.createElement(TradePanel, { model }));
    assert.match(bankHtml, /2:1/);
    assert.match(bankHtml, /3:1/);
    assert.match(bankHtml, /can-exchange/);

    // 5. PortDetail offers direct trade shortcut for owned port
    model.stagePanel = 'port';
    const portHtml = renderToStaticMarkup(React.createElement(StageContent, { model }));
    assert.match(portHtml, /data-action="openPortTrade"/);
    assert.match(portHtml, /使用此港口兑换/);

    // 6. Recipient trade offer shows decline + counter + accept buttons
    model.tradeView = 'players';
    state.offer = {
      id: 'o-1',
      from: 'p1',
      give: { ore: 1 },
      want: { wood: 1 },
      declinedBy: [],
      counters: [],
    };
    const recipientHtml = renderToStaticMarkup(React.createElement(TradePanel, { model }));
    assert.match(recipientHtml, /data-action="declineTrade"/);
    assert.match(recipientHtml, /data-action="startCounter"/);
    assert.match(recipientHtml, /data-action="acceptTrade"/);

    // Stale counterOfferId mismatch falls back to offers view instead of submitting against replaced offer
    model.counterOfferId = 'old-replaced-offer';
    const staleCounterHtml = renderToStaticMarkup(React.createElement(TradePanel, { model }));
    assert.doesNotMatch(staleCounterHtml, /data-action="submitCounter"/);
    assert.match(staleCounterHtml, /data-action="acceptTrade"/);
    model.counterOfferId = '';

    // 7. Proposer sees incoming counter-offer with acceptCounterTrade & declineCounter
    state.offer = {
      id: 'o-2',
      from: 'p0',
      give: { wood: 1 },
      want: { ore: 1 },
      declinedBy: ['p2'],
      counters: [{ id: 'c-1', offerId: 'o-2', from: 'p1', give: { ore: 1 }, want: { wood: 2 } }],
    };
    const proposerHtml = renderToStaticMarkup(React.createElement(TradePanel, { model }));
    assert.match(proposerHtml, /data-action="acceptCounterTrade"/);
    assert.match(proposerHtml, /data-action="declineCounter"/);
    assert.match(proposerHtml, /已拒绝/);

    // 8. Activity log renders structured roll ledger entry
    state.log = [{
      id: 1,
      text: 'p0 掷出 8',
      ledger: {
        id: 1,
        turnNo: 1,
        actorId: 'p0',
        dice: [3, 5],
        sum: 8,
        payouts: [{ playerId: 'p0', resources: { wood: 1, wheat: 2 } }],
        blocked: [{ tileId: 0, resource: 'ore', number: 8 }],
        shortages: [],
      },
    }];
    model.stagePanel = 'log';
    const logHtml = renderToStaticMarkup(React.createElement(StageContent, { model }));
    assert.match(logHtml, /roll-ledger-entry/);
    assert.match(logHtml, /\+木1/);
    assert.match(logHtml, /\+麦2/);
    assert.match(logHtml, /强盗阻断/);
  } finally {
    await server.close();
  }
});
