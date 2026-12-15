import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { viewFor } from '../shared/game.js';
import { fixture } from '../scripts/map-first-fixture.js';
import {
  deriveCanSubmit, deriveConnectionState, derivePlacingInfo, dismissWorkspace, exchangeOutcome,
  newStageSession, projectStage, reconcileWorkspace, stageSheet, submissionSettled,
} from '../src/stage-ui-model.js';

const bundle = buildSync({
  stdin: {contents: `
    export {PlayerOrbit, StageTools, GameControls, Hand, Banner, StageContent} from './src/ui/table.tsx';
    export {GamePanel, ResultPanel} from './src/ui/entry.tsx';
  `, resolveDir: process.cwd()},
  bundle:true, platform:'node', format:'cjs', packages:'external', write:false, jsx:'automatic',
});
const ui = {exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(createRequire(import.meta.url),ui,ui.exports);
const game = fixture(6);
function state(overrides = {}) {
  const s = viewFor(structuredClone(game),'p0');
  s.players[0].bot = false;
  s.players.forEach(p => p.online = true);
  return {...s, room:{paused:false}, renameRemaining:1, ...overrides};
}
const idle = {kind:'idle'};
const session = workspace => ({...newStageSession(),workspace});
function render(name,s,w = idle,status = 'connected',extra = {}) {
  const model = {state:s, draft:new Map(), isHost:true, myTurn:s.players[s.turn]?.id===s.me, status,
    ...projectStage({state:s,status,workspace:w,pendingSubmission:null}), ...extra};
  return renderToStaticMarkup(createElement(ui.exports[name],{model}));
}
function button(html,selector) {
  const found = html.match(new RegExp(`<button[^>]*${selector}[^>]*>`));
  assert.ok(found,selector);
  return found[0];
}

test('connection gate requires a connected transport and no pending mutation, including during resume',()=>{
  const s = state();
  for(const status of ['reconnecting','connecting','failed','replaced','idle','offline','connected']){
    assert.equal(deriveConnectionState(status),status==='connected'?'online':
      ['connecting','reconnecting'].includes(status)?'reconnecting':'offline');
    for(const paused of [true,false])for(const allowWhenPaused of [true,false])for(const pendingSubmission of [{acked:true},null]){
      const result = deriveCanSubmit({state:{...s,room:{paused}},status,pendingSubmission,allowWhenPaused});
      assert.equal(result,status==='connected' && (!paused||allowWhenPaused) && !pendingSubmission);
    }
  }
});

test('ACK and a strictly newer revision are both required, except for leaving or closing',()=>{
  for(const actionType of ['buildRoad','buildCity','buildSettlement','buyDevelopment','playDevelopment',
    'steal','discard','moveRobber','roll','endTurn','offerTrade','acceptTrade','declineTrade','cancelTrade',
    'counterTrade','acceptCounterTrade','bankTrade','rematch','ready','start','addBot','removeBot','kick',
    'configure','pause','resume','transferHost','leave','close']){
    const submission={actionType,acked:false,sentRevision:5};
    assert.equal(submissionSettled(submission,6),false);
    submission.acked=true;
    for(const revision of [4,5,6])assert.equal(submissionSettled(submission,revision),
      revision>5 || ['leave','close'].includes(actionType),actionType);
  }
  assert.equal(submissionSettled(null,99),false);
});

test('discard stashes sheets, survives repeated snapshots and dismissal, and restores the original draft',()=>{
  const s = state(), discard = {...s,phase:'discard',discards:{p0:4}};
  for(const sheet of [stageSheet('trade',{composing:true,pendingBuildIntent:'road'}),stageSheet('port',{portId:0}),
    stageSheet('rename'),stageSheet('players',{focusPlayerId:'p1'}),stageSheet('log'),stageSheet('settings')]){
    const original=structuredClone(sheet);
    const pushed=reconcileWorkspace(session(sheet),s,discard);
    assert.equal(pushed.workspace.taskKind,'discard');
    assert.deepEqual(pushed.workspace.stashed,original);
    assert.deepEqual(reconcileWorkspace(pushed,discard,discard),pushed);
    assert.deepEqual(reconcileWorkspace(pushed,discard,s).workspace,original);
    const hidden=dismissWorkspace(pushed);
    assert.equal(hidden.dismissedTaskKey,pushed.workspace.taskKey);
    assert.deepEqual(hidden.stashedAfterDismiss,original);
    assert.deepEqual(reconcileWorkspace(hidden,discard,discard).workspace,idle);
    assert.deepEqual(reconcileWorkspace(hidden,discard,discard,{reopenTask:true}),pushed);
    assert.deepEqual(reconcileWorkspace(hidden,discard,s),session(original));
    assert.deepEqual(sheet,original);
  }
});

test('expired stash falls back with notice, task transitions keep valid context, paused tasks resume',()=>{
  const s=state(), discard={...s,phase:'discard',discards:{p0:3}};
  const task=reconcileWorkspace(session(stageSheet('trade')),s,discard);
  const steal={...s,phase:'steal',legal:{victims:['p1']}};
  const switched=reconcileWorkspace(dismissWorkspace(task),discard,steal);
  assert.equal(switched.workspace.taskKind,'steal');
  assert.equal(switched.workspace.stashed.sheet,'trade');
  const paused={...steal,room:{paused:true}};
  const suspended=reconcileWorkspace(switched,steal,paused);
  assert.deepEqual(suspended.workspace,idle);
  assert.deepEqual(reconcileWorkspace(suspended,paused,steal),switched);
  const expired=reconcileWorkspace(switched,steal,{...s,turn:1});
  assert.deepEqual(expired.workspace,idle);
  assert.match(expired.notice,/失效/);
  assert.equal(reconcileWorkspace(expired,s,s).notice,'');
});

test('frozen, finished and rematch snapshots preserve only applicable workspaces',()=>{
  const s=state(), paused={...s,room:{paused:true}}, finished={...s,phase:'finished',winner:'p0'};
  for(const sheet of ['players','log','settings','rename']){
    const open=session(stageSheet(sheet));
    for(const next of [paused,finished])assert.deepEqual(reconcileWorkspace(open,s,next),open);
  }
  for(const w of [{kind:'placing',buildKind:'road'},stageSheet('trade'),stageSheet('development',{cardId:'gone'}),
    {kind:'mandatoryTask',taskKind:'steal',taskKey:'steal:1',stashed:stageSheet('log')}]){
    assert.deepEqual(reconcileWorkspace(session(w),s,paused).workspace,idle);
    assert.deepEqual(reconcileWorkspace(session(w),s,finished),newStageSession());
  }
  const result=session(stageSheet('result'));
  assert.deepEqual(reconcileWorkspace(result,finished,{...s,phase:'lobby',board:null}),newStageSession());
  assert.equal(render('Hand',finished),'');
  assert.doesNotMatch(render('GamePanel',finished),/行动中|player active/);
  assert.doesNotMatch(render('PlayerOrbit',finished),/is-active|aria-current/);
  for(const component of ['GameControls','ResultPanel']){
    const markup=render(component,finished,idle,'reconnecting');
    for(const action of ['rematch','leaveRoom'])assert.match(button(markup,`data-action="${action}"`),/disabled/);
    if(component==='GameControls')assert.doesNotMatch(button(markup,'data-action="openResult"'),/disabled/);
  }
});

test('stale, bought, victory and already played development cards cannot produce an empty dialog',()=>{
  const s=state(), card={id:'knight',type:'knight',bought:0};
  s.players[0].dev=[card];
  const open=session(stageSheet('development',{cardId:card.id}));
  assert.deepEqual(reconcileWorkspace(open,s,s),open);
  for(const next of [{...s,playedDev:true},{...s,turn:1},{...s,phase:'robber'},
    ...[[],[{...card,bought:s.turnNo}],[{...card,type:'victory'}]].map(dev=>({...s,players:[{...s.players[0],dev}]}))]){
    assert.deepEqual(reconcileWorkspace(open,s,next).workspace,idle);
  }
});

test('placing is legal-site driven and automatic placement is free',()=>{
  const s=state(), w={kind:'placing',buildKind:'road'};
  s.legal.road=[1,2];
  assert.deepEqual(reconcileWorkspace(session(w),s,s).workspace,w);
  assert.deepEqual(derivePlacingInfo(s,w),{mode:'road',label:'正在建道路',count:2,cost:{wood:1,brick:1}});
  for(const next of [{...s,turn:1},{...s,legal:{road:[]}},{...s,phase:'roll'},{...s,turnNo:2}]){
    assert.deepEqual(reconcileWorkspace(session(w),s,next).workspace,idle);
  }
  for(const phase of ['setup-road','setup-settlement','robber','road-building']){
    const next={...s,phase};
    assert.deepEqual(derivePlacingInfo(next,idle).cost,{});
    assert.match(render('GameControls',next),/placing-bar.*免费.*可选/);
    assert.match(render('Hand',next),/is-placing-ref/);
    assert.doesNotMatch(render('GameControls',next),/closeCost/);
  }
});

test('paired turn defaults to the bank, locks player exchange and shows public turn indicators',()=>{
  const s=state({pairStep:'secondary'});
  const {workspace}=reconcileWorkspace(session(stageSheet('trade')),s,s);
  assert.equal(workspace.context.tab,'bank');
  const html=render('GameControls',s);
  assert.match(html,/data-action="trade".*银行／港口.*结束阶段/);
  assert.doesNotMatch(html,/openBank|>交易</);
  const panel=render('StageContent',s,workspace);
  assert.match(button(panel,'data-trade-view="players"'),/disabled/);
  assert.match(panel,/配对建设仅支持银行／港口兑换/);
  for(const turn of [0,1]){
    assert.match(render('Banner',{...s,turn}),/配对建设/);
    assert.match(render('Banner',{...s,turn,pairStep:'primary'}),/主回合/);
  }
  s.players[2].online=false;
  Object.assign(s,{longest:'p0',army:'p1',harbormaster:'p1'});
  const rail=render('PlayerOrbit',s);
  assert.equal(rail.match(/data-player=/g).length,6);
  assert.equal(rail.match(/is-active/g).length,1);
  assert.match(rail,/最长道路.*最大军队.*卡坦港口.*offline-dot/);
  assert.doesNotMatch(rail,/hand=|dev=/);
});

test('offer replacement invalidates confirmations and a spectator cannot keep an empty exchange open',()=>{
  const offer={id:'a',from:'p1',give:{ore:1},want:{wood:2}};
  const s=state({turn:1,offer});
  const open=session(stageSheet('trade',{counterOfferId:'a',confirmAcceptOfferId:'a',confirmAcceptCounterId:'b'}));
  const changed=reconcileWorkspace(open,s,{...s,offer:{...offer,id:'other'}});
  assert.deepEqual(changed.workspace,stageSheet('trade'));
  assert.deepEqual(reconcileWorkspace(open,s,{...s,offer:null}).workspace,idle);
  assert.equal((render('GameControls',s).match(/<button/g)||[]).length,1);
  const markup=render('StageContent',s,stageSheet('trade',{confirmAcceptOfferId:'a'}));
  assert.match(markup,/成交后手牌预览.*木 4→2.*矿 4→5/);
  assert.match(markup,/确认按此成交？.*confirmAcceptTrade.*cancelAcceptTrade/);
  assert.doesNotMatch(markup,/data-action="acceptTrade"/);
});

test('disconnected task submission and recovery are disabled even after selecting a victim',()=>{
  for(const phase of ['discard','steal']){
    const s=state({phase,discards:{p0:2},legal:{victims:['p1']}});
    const {workspace}=reconcileWorkspace(newStageSession(),null,s);
    workspace.selectedVictimId='p1';
    for(const status of ['reconnecting','failed']){
      const content=render('StageContent',s,workspace,status);
      assert.match(content,/连接中断，恢复后可提交/);
      assert.match(button(render('Banner',s,idle,status),'data-action="focusTask"'),/disabled/);
      if(phase==='discard')assert.match(button(content,'type="submit"'),/disabled/);
      else {
        assert.match(content,/张手牌/);
        assert.match(button(content,'data-victim="p1"'),/aria-pressed="true"/);
        assert.match(button(content,'data-victim="p1"'),/disabled/);
        assert.match(button(content,'data-action="confirmSteal"'),/disabled/);
      }
    }
    if(phase==='steal')assert.equal(reconcileWorkspace(session(workspace),s,{...s,legal:{victims:['p2']}}).workspace.selectedVictimId,'');
  }
});

test('bank batches announce serial submission, confirmed progress and exact interruption counts',()=>{
  const s=state();
  s.players[0].hand.wood=12;
  s.bank.ore=4;
  const w=stageSheet('trade',{tab:'bank',pendingBuildIntent:'city'});
  const draft=new Map([['bank-count','3']]);
  const ready=render('StageContent',s,w,'connected',{draft});
  assert.match(ready,/正在为「建造城市」补齐缺口.*将分 3 笔依次提交/);
  const progress={give:'wood',want:'ore',done:1,total:3};
  const busy=render('StageContent',s,w,'connected',{draft,bankProgress:progress,canSubmit:false});
  assert.match(busy,/正在兑换 1\/3…/);
  assert.match(button(busy,'data-action="exchangeBank"'),/disabled/);
  assert.equal(exchangeOutcome(progress,'连接中断'),'已完成 1 / 3 次兑换，剩余未完成：连接中断');
  assert.equal(exchangeOutcome({...progress,done:3}),'已完成 3 次兑换');
});
