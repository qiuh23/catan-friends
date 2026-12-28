import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInThisContext } from 'node:vm';
import { build, buildSync } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fixture } from '../scripts/map-first-fixture.js';
import { tradeRatio, viewFor } from '../shared/game.js';
import { boardFrame, computeHudPadding } from '../src/board-frame.js';
import { resolveChatTrigger } from '../src/chat-preview.js';
import { icon } from '../src/icons.js';
import { placeMapBubble, resolveBubbleFallback } from '../src/map-bubble.js';
import { installDOM, mockGlobal } from './fixtures/dom.js';

const compiled = buildSync({
  stdin: {
    contents: `
      export { Banner, Hand, StageTools, lobbyBlockerSummary } from './src/ui/table.tsx';
      export { AwardPanel, awardGapText } from './src/ui/commerce.tsx';
      export { EntryDialogs, GamePanel, ResultPanel, victoryBreakdown, OptionsFields } from './src/ui/entry.tsx';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false, jsx: 'automatic',
});
const ui = {exports: {}};
runInThisContext(`(function(require,module,exports){${compiled.outputFiles[0].text}\n})`)(createRequire(import.meta.url), ui, ui.exports);
const {
  AwardPanel, Banner, EntryDialogs, GamePanel, Hand, ResultPanel, StageTools,
  awardGapText, lobbyBlockerSummary, victoryBreakdown,
} = ui.exports;
const render = (component, model) => renderToStaticMarkup(createElement(component, {model}));
const box = (zone, left, top, right, bottom) => ({zone, rect:{left, top, right, bottom}});
const roomModel = (overrides = {}) => ({
  state: {...viewFor(fixture(6), 'p0'), room: {hostId:'p0', paused:false}},
  domestic:false, publicCode:'C-ABC234', soundEnabled:true, unreadChat:0, stageMenuOpen:false,
  isHost:true, status:'connected', connectionState:'online', canSubmit:true, canSubmitWhilePaused:true, flat:false, autoFollow:true, ...overrides,
});

test('desktop reserves the right rail separately and portrait measures the top stack', () => {
  const desktop = computeHudPadding(1280, 800, [
    box('top',12,12,338,60),
    box('top',525,12,755,62),
    box('right',1160,72,1268,480),
    box('bottom',410,678,870,722),
    box('bottom',390,728,890,788),
  ]);
  assert.deepEqual(desktop,{top:72,right:130,bottom:132,left:12});
  const portrait = computeHudPadding(320, 568, [
    box('top',6,6,268,44), box('top',278,6,314,44), box('top',6,48,314,86),
    box('top',4,92,316,144), box('bottom',6,464,314,504), box('bottom',6,510,314,562),
  ]);
  assert.deepEqual(portrait,{top:154,right:12,bottom:114,left:12});
  assert.equal(boardFrame(320,568,portrait).height,300);
});

test('short landscape measures independent sides, the center band and bottom thresholds', () => {
  const sides = [
    box('left',8,6,130,44),
    box('left',8,48,156,93),
    box('right',505,6,659,44),
    box('right',548,48,659,212),
    box('bottom',8,273,247,314),
    box('auto',371,268,659,314),
  ];
  const options = {shortLandscape:true, floor:{top:10,left:12,right:12,bottom:0}};
  assert.deepEqual(computeHudPadding(667,320,sides,options),{top:10,right:172,bottom:62,left:166});
  assert.deepEqual(computeHudPadding(667,320,[
    box('auto',10,200,140,260),
    box('auto',528,155,650,250),
    box('auto',10,235,240,290), // Bottom control, outside the side band.
    box('top',280,20,387,50),
    box('top',280,150,387,180), // Crosses the middle, below the top band.
    box('auto',230,60,290,99), // Left of the center band.
  ],options),{top:60,right:149,bottom:95,left:300});
  assert.deepEqual(computeHudPadding(667,320,[
    box('auto',10,100,140,263), // Ends below 82% of the viewport.
    box('auto',528,225,650,260), // Bottom clearance is independent of side classification.
  ],options),{top:10,right:149,bottom:105,left:12});
  assert.deepEqual(computeHudPadding(667,320,[
    box('auto',10,240,140,260), // Starts at 75% of the viewport.
  ],options),{top:10,right:12,bottom:90,left:12});
});

test('safe insets add to floors while measured extents only add the requested margin', () => {
  const options = {safe:{top:20,right:9,bottom:6,left:2},floor:{top:8,right:12,bottom:2,left:12},margin:4};
  assert.deepEqual(computeHudPadding(500,700,[],options),{top:28,right:21,bottom:8,left:14});
  assert.deepEqual(computeHudPadding(500,700,[
    box('left',5,60,40,150), box('right',440,60,495,150),
    box('top',20,0,480,45), box('bottom',20,630,480,690),
  ],options),{top:49,right:64,bottom:74,left:44});
});

test('map notice fallback covers offscreen targets, absent placements and blocked HUD or map slots', () => {
  const viewport = {width:320,height:320}, anchor = {x:160,y:160}, size = {width:160,height:50};
  const clear = placeMapBubble(anchor,size,viewport,[]);
  const blocked = placeMapBubble(anchor,size,viewport,[{x:0,y:0,...viewport}]);
  assert.deepEqual(resolveBubbleFallback(clear,true),{mode:'bubble'});
  assert.deepEqual(resolveBubbleFallback(clear,false),{mode:'summary'});
  assert.deepEqual(resolveBubbleFallback(null,true),{mode:'summary'});
  assert.deepEqual(resolveBubbleFallback(blocked,true),{mode:'summary'});
});

test('chat preview uses only the visible chat trigger, never the overflow button', () => {
  const menu = {};
  const visible = {getClientRects: () => [{width:100}]};
  const hidden = {getClientRects: () => []};
  assert.equal(resolveChatTrigger(visible,menu),visible);
  assert.equal(resolveChatTrigger(hidden,menu),null);
  assert.equal(resolveChatTrigger(null,menu),null);
});

test('overflow is closed by default and separates host controls, badges and edition content', () => {
  const model = roomModel({unreadChat:3});
  assert.match(icon('menu'),/stroke-width="1\.65"[\s\S]*M4\.5 7h15 M4\.5 12h15 M4\.5 17h15/);
  let html = render(StageTools,model);
  assert.match(html,/aria-haspopup="menu" aria-expanded="false" aria-controls="stage-menu"/);
  assert.match(html,/<div id="stage-menu"[^>]* hidden=""/);
  assert.match(html,/aria-label="围桌聊聊，3 条未读消息"/);
  assert.match(html,/<span class="chat-unread" aria-hidden="true">3<\/span>/);
  const utilities = html.slice(html.indexOf('class="stage-utilities"'),html.indexOf('id="stage-menu"'));
  assert.deepEqual([...utilities.matchAll(/data-action="([^"]+)"/g)].map(m=>m[1]),['toggleStageMenu','openChat']);
  const menu = html.slice(html.indexOf('id="stage-menu"'));
  assert.deepEqual([...menu.matchAll(/data-action="([^"]+)"/g)].map(m=>m[1]),[
    'copyRoomCode','openLog','pauseGame','toggleSound','toggleFlat','openSettings','rules',
  ]);
  assert.match(utilities,/id="stage-chat-toggle"/);
  assert.doesNotMatch(menu,/openChat|围桌聊聊/);
  assert.match(menu,/音效：开/);
  model.stageMenuOpen = true;
  model.state.room.paused = true;
  model.busy = true;
  model.canSubmit = model.canSubmitWhilePaused = false;
  html = render(StageTools,model);
  assert.match(html,/aria-expanded="true"/);
  assert.match(html,/class="paused-dot"/);
  assert.match(html,/<button[^>]*disabled=""[^>]*data-action="resumeGame"/);
  html = render(StageTools,{...model,domestic:true,isHost:false,soundEnabled:false});
  assert.doesNotMatch(html,/openChat|menu-badge|chat-unread|条未读消息|data-action="resumeGame"/);
  assert.match(html,/音效：关/);
  model.state.room.practice = true;
  assert.doesNotMatch(render(StageTools,model),/copyRoomCode/);
  assert.match(render(StageTools,{...model,flat:true}),/aria-label="当前 2D，视角：切至 3D"/);
  assert.match(render(StageTools,model),/aria-label="当前 3D，视角：切至 2D"/);
});

test('turn presets, paused time, offline protection and intervention render for the right seats', () => {
  for (const [prefix,turnSeconds] of [['create',120],['room',90],['practice',0]]) {
    const fields = renderToStaticMarkup(createElement(ui.exports.OptionsFields,{prefix,turnSeconds}));
    assert.ok(fields.includes('id="'+prefix+'-turn-seconds"'));
    assert.deepEqual([...fields.matchAll(/<option value="(\d+)"/g)].map(m=>Number(m[1])),[0,60,90,120,180]);
    assert.ok(fields.includes('value="'+turnSeconds+'" selected=""'));
  }
  const model = roomModel({receivedAt: Date.now()});
  const actor = {id:'p1',offline:true,remainingMs:61400,deadlineAt:null,graceRemainingMs:12400,graceDeadlineAt:null};
  Object.assign(model.state.room,{paused:true,serverNow:5000,turnSeconds:120,turnTimer:{actors:[actor]}});
  const frozen = render(Banner,model);
  assert.match(frozen,/1:02/);
  assert.match(frozen,/断线保护已暂停.*13秒/);
  Object.assign(actor,{remainingMs:null,graceRemainingMs:0});
  Object.assign(model.state.room,{paused:false,turnSeconds:0,disconnectIntervention:['p1']});
  assert.match(render(Banner,model),/不限时.*代为执行默认动作.*暂停等待/);
  assert.doesNotMatch(render(Banner,{...model,isHost:false}),/代为执行默认动作|暂停等待/);
});

test('the player panel presents public counters and all enabled awards together', () => {
  const model = roomModel();
  Object.assign(model.state,{longest:'p0',army:'p0',harbormaster:'p1'});
  model.state.options.harbormaster = true;
  Object.assign(model.state.players[0],{cards:12,developmentCount:3,knights:4,online:true});
  model.state.players[1].online = false;
  const html = render(GamePanel,model);
  assert.match(html,/aria-label="12 张资源"/);
  assert.match(html,/aria-label="3 张发展卡"/);
  assert.match(html,/aria-label="骑士 4"/);
  assert.match(html,/class="player-offline"/);
  for (const title of ['最长道路','最大军队','卡坦港口']) assert.ok(html.includes(title));
});

test('the micro hand shows the discard warning from eight resources', () => {
  const model = roomModel(), player = model.state.players[0];
  for (const wood of [0,7,8]) {
    player.hand = {wood,brick:0,sheep:0,wheat:0,ore:0};
    player.dev = [{id:'one',type:'knight'}];
    const html = render(Hand,model);
    assert.match(html,/class="micro-hand-bar"/);
    assert.equal((html.match(/class="resource-card /g)||[]).length,5);
    assert.match(html,/class="hand-entry"/);
    assert.equal(html.includes('data-action="handLimitInfo"'),wood>7);
    if (wood>7) assert.match(html,/当前手牌 8 张，超过 7 张掷出 7 须弃半/);
  }
});

test('award gaps handle incumbents, ties, thresholds and strict overtakes for each award', () => {
  for (const [key,stat,minimum,unit,verb] of [
    ['longest','roadLength',5,'段','再接'], ['army','knights',3,'张','再出'], ['harbormaster','harborPoints',3,'分','再得'],
  ]) {
    const model = roomModel(), state = model.state, award = {key,stat,minimum,unit,verb};
    const [me,rival] = state.players;
    state.players.forEach(p=>{p[stat]=0;});
    state[key] = null; me[stat] = 1;
    assert.equal(awardGapText(state,award),`待获得 · 门槛 ${minimum} ${unit}，你 1 ${unit}，还差 ${minimum-1} ${unit}`);
    rival[stat] = minimum+1;
    assert.equal(awardGapText(state,award),`待获得 · 门槛 ${minimum} ${unit}，你 1 ${unit}，还差 ${minimum+1} ${unit}`);
    me[stat] = minimum+1;
    assert.equal(awardGapText(state,award),`当前平手（${minimum+1} ${unit}），${verb} 1 ${unit}超越独享`);
    state[key] = rival.id;
    assert.equal(awardGapText(state,award),`持有人 ${rival.name} ${minimum+1} ${unit}，你 ${minimum+1} ${unit}，${verb} 1 ${unit}超越`);
    state[key] = me.id; me[stat] += 2;
    assert.equal(awardGapText(state,award),`你正持有（${minimum+3} ${unit}）· 领先最近对手 2 ${unit}`);
    state.options.harbormaster = key === 'harbormaster';
    const panel = renderToStaticMarkup(createElement(AwardPanel,{state}));
    assert.match(panel,/<p class="award-gap">你正持有/);
    assert.equal(panel.includes('卡坦港口'),key === 'harbormaster');
  }
});

test('lobby reports missing seats and every offline or unready human', () => {
  const model = roomModel(), s = model.state;
  s.phase = 'lobby';
  const host = {id:'host',name:'房主',online:false,ready:false};
  s.room.hostId = host.id;
  const player = (name,online,ready=false) => ({id:name,name,online,ready});
  s.players = [host,player('甲',true)];
  assert.equal(lobbyBlockerSummary(s,true),'还差 1 人 · 离线：房主 · 未准备：甲');
  s.players.push(player('乙',false),player('丙',false),player('丁',true),player('戊',true));
  const summary = '离线：房主、乙、丙 · 未准备：甲、丁、戊';
  assert.equal(lobbyBlockerSummary(s,false),summary);
  assert.ok(render(Banner,model).includes(`<small title="${summary}">${summary}</small>`));
  s.players = [{...host,online:true},player('甲',true,true),{...player('乙',false),bot:true}];
  assert.equal(lobbyBlockerSummary(s,true),'全部就绪 · 可开始游戏');
  assert.equal(lobbyBlockerSummary(s,false),'全部就绪 · 等待房主开始');
});

test('only overseas join dialogs include a persisted inline nickname field', () => {
  const model = roomModel({name:'海风',deploymentStatus:'ready',practiceOptions:{},practiceCount:4});
  const html = render(EntryDialogs,model);
  const dialog = html.slice(html.indexOf('id="join-form"'));
  assert.match(dialog,/<label for="join-nickname">你的昵称<\/label>/);
  for (const attr of ['data-persist=""','maxLength="16"','autoComplete="nickname"','aria-describedby="join-feedback"','value="海风"']) {
    assert.ok(dialog.includes(attr),attr);
  }
  assert.doesNotMatch(render(EntryDialogs,{...model,domestic:true}),/id="join-nickname"/);
});

test('settlement, city and award points explain the final public total', () => {
  const model = roomModel(), s = model.state;
  const [me,rival] = s.players;
  s.board.vertices = [
    {owner:me.id,level:1},{owner:me.id,level:1},{owner:me.id,level:2},
    {owner:rival.id,level:2},{owner:me.id,level:0},
  ];
  Object.assign(s,{phase:'finished',winner:me.id,longest:me.id,army:rival.id,harbormaster:me.id});
  me.points = 11; rival.points = 4;
  assert.deepEqual(victoryBreakdown(s,me),{buildings:4,settlements:2,cities:1,awards:4,victoryCards:3,total:11});
  assert.deepEqual(victoryBreakdown(s,rival),{buildings:2,settlements:0,cities:1,awards:2,victoryCards:0,total:4});
  assert.equal(victoryBreakdown(s,{...me,points:3}).victoryCards,0);
  assert.equal(victoryBreakdown({...s,board:null},me).buildings,0);
  const html = render(ResultPanel,model);
  assert.match(html,/class="result-breakdown">建筑 4 · 奖项 4 · 胜利卡 3/);
  assert.match(html,/class="result-breakdown">建筑 2 · 奖项 2 · 胜利卡 0/);
});

test('invite shares the nickname draft with home, and overflow and notice fallback use client events', async t => {
  const document = installDOM(t);
  const app = document.createElement('div');
  app.id = 'app';
  document.body.append(app);
  mockGlobal(t,'location',new URL('http://localhost/?room=ABC234'));
  mockGlobal(t,'history',{replaceState() {},pushState() {},back() {}});
  mockGlobal(t,'CSS',{escape: String});
  const storage = () => {
    const items = new Map();
    return {getItem: key => items.get(key) ?? null,setItem: (key,value) => items.set(key,value)};
  };
  mockGlobal(t,'localStorage',storage());
  mockGlobal(t,'sessionStorage',storage());
  const syncTimers=[];
  mockGlobal(t,'setTimeout',(fn,ms)=>{if(ms===2500)syncTimers.push(fn);return 1;});
  mockGlobal(t,'setInterval',()=>1);
  let now = 0;
  mockGlobal(t,'performance',{now:()=>now});
  mockGlobal(t,'fetch',async url => ({
    ok:true, json:async()=>url==='/api/deployment'
      ? {backendId:'local',game:'catan-friends',siteEdition:'global'}
      : {rooms:[]},
  }));
  const sockets = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    constructor() { sockets.push(this); }
    send(message) { this.sent.push(JSON.parse(message)); }
    close() { this.onclose?.(); }
    receive(message) { this.onmessage({data:JSON.stringify(message)}); }
  }
  mockGlobal(t,'WebSocket',Socket);

  const result = await build({
    entryPoints:['src/main.js'],bundle:true,platform:'node',format:'cjs',packages:'external',
    write:false,jsx:'automatic',loader:{'.css':'empty'},
    plugins:[{name:'projected-hud-fixture',setup(builder) {
      builder.onLoad({filter:/\/src\/main\.js$/},({path})=>({
        contents:readFileSync(path,'utf8')+'\nexport {board, board3dPromise, showActionFeedback, positionActionFeedback, toastQueue}; export {getUICommitCount} from "./ui/root";',
      }));
      builder.onLoad({filter:/\/src\/flat-board\.js$/},()=>({contents:`
        export class FlatBoard {
          set() {}
          setViewportPadding(padding) {this.padding = padding;}
          projectFeedbackTarget() {return this.point;}
          projectNumberObstacles() {return this.numbers || [];}
          projectPortObstacles() {return this.ports || [];}
          projectLegalObstacles() {return this.sites || [];}
        }
      `}));
    }}],
  });
  const module = {exports:{}};
  runInThisContext(`(function(require,module,exports){${result.outputFiles[0].text}\n})`)(createRequire(import.meta.url),module,module.exports);
  const {board,showActionFeedback,positionActionFeedback} = module.exports;
  assert.ok(board);
  assert.equal(module.exports.board3dPromise,undefined,'no WebGL means no 3D chunk request');
  const $ = selector => document.querySelector(selector);
  const dispatch = (type,target,properties={}) => {
    const event = new Event(type,{cancelable:true});
    Object.defineProperty(event,'target',{value:target});
    Object.assign(event,properties);
    document.dispatchEvent(event);
  };
  const click = target => dispatch('click',target,{detail:1});
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const joinDialog = $('#join-dialog'), joinCode = $('#join-code'), nickname = $('#join-nickname');
  assert.equal(joinDialog.open,true);
  assert.equal(joinCode.value,'ABC234');
  assert.equal(document.activeElement,nickname);
  const submit = () => $('#join-form').onsubmit({preventDefault() {}});
  joinCode.value = 'BAD';
  submit();
  assert.match($('#join-feedback').textContent,/请输入 6 位房间码/);
  assert.equal(document.activeElement,joinCode);
  joinCode.value = 'ABC234';
  submit();
  assert.equal($('#join-feedback').textContent,'请先填写你的昵称。');
  assert.equal(document.activeElement,nickname);
  assert.equal(joinDialog.open,true);
  nickname.value = '旧名';
  dispatch('input',nickname);
  const homeNickname = $('#nickname');
  assert.equal(homeNickname.value,'旧名');
  joinDialog.close();
  homeNickname.value = ' 海风 ';
  dispatch('input',homeNickname);
  assert.equal(nickname.value,' 海风 ');
  nickname.value = '旧名';
  click($('#home-dock [data-action="openJoin"]'));
  assert.equal(joinDialog.open,true);
  assert.equal(nickname.value,' 海风 ');
  const drafts = () => new Map(JSON.parse(sessionStorage.getItem('catan:drafts:home')));
  assert.equal(drafts().get('nickname'),drafts().get('join-nickname'));
  submit();
  sockets[0].onopen();
  assert.equal(sockets[0].sent[0].name,'海风');
  assert.equal($('#nickname').value,'海风');
  assert.equal(drafts().get('join-nickname'),'海风');
  assert.equal(localStorage.getItem('catan:name'),'"海风"');
  assert.equal(joinDialog.open,false);

  const state = roomModel().state;
  state.chat = [];
  sockets[0].receive({type:'state',revision:1,state});
  const menu = $('#stage-menu'), trigger = $('#stage-menu-toggle');
  assert.equal(menu.hidden,true);
  click(trigger);
  assert.equal(menu.hidden,false);
  dispatch('keydown',trigger,{key:'Escape'});
  assert.equal(menu.hidden,true);
  assert.equal(document.activeElement,trigger);
  click(trigger);
  click($('#board'));
  assert.equal(menu.hidden,true);
  click(trigger);
  click($('#stage-menu [data-action="toggleSound"]'));
  assert.equal(menu.hidden,true);
  assert.equal(localStorage.getItem('catan:sound'),'false');
  click(trigger);
  $('#rules-dialog').showModal();
  assert.equal(menu.hidden,true);
  $('#rules-dialog').close();

  const rect = (left,top,width,height) => ({left,top,width,height,right:left+width,bottom:top+height});
  const chatTrigger = $('#stage-chat-toggle');
  chatTrigger.getClientRects = () => [rect(650,12,38,38)];
  chatTrigger.getBoundingClientRect = () => rect(650,12,38,38);
  click(chatTrigger);
  assert.equal(menu.hidden,true);
  assert.equal($('#room-chat').style.top,'58px');
  dispatch('keydown',$('#chat-input'),{key:'Escape'});
  assert.equal($('#room-chat'),null);
  assert.equal(document.activeElement,chatTrigger);

  for(const [selector,bounds] of [
    ['#board',rect(0,0,800,600)],['#play-dock',rect(240,546,400,48)],['.hand-tray',rect(240,500,400,40)],
  ]) $(selector).getBoundingClientRect = () => bounds;
  window.dispatchEvent(new Event('resize'));
  const padding = board.padding;
  click($('[data-action="toggleBuildMenu"]'));
  const recipe = $('.build-recipe-bar');
  recipe.getBoundingClientRect = () => rect(240,440,400,54);
  window.dispatchEvent(new Event('resize'));
  assert.equal(board.padding.bottom,168);
  click($('[data-action="toggleBuildMenu"]'));
  assert.deepEqual(board.padding,padding);

  dispatch('keydown',trigger,{key:'p'});
  assert.equal($('#stage-dialog').open,true);
  assert.ok($('.award-progress'));
  dispatch('keydown',$('#stage-dialog [data-action="closeStagePanel"]'),{key:'p'});
  assert.equal($('#stage-dialog').open,false);

  for (const el of [$('.stage-primary'),$('.stage-utilities'),
    $('#player-orbit'),$('#play-dock'),$('.hand-tray'),$('#turn-banner > .turn-hub'),$('.hand-limit-alert')]) {
    if (el) el.getClientRects = () => [];
  }
  const feedback = $('#action-feedback'), summary = $('#action-summary'), leader = $('#action-feedback-leader');
  feedback.offsetWidth = 170;
  const event = {id:1,kind:'road',actorId:'p0',bubbleTarget:{kind:'edge',id:2},targets:[],text:'海风铺设道路',count:1};
  board.point = {x:400,y:300,visible:false};
  showActionFeedback(event);
  assert.equal(feedback.hidden,true);
  assert.equal(leader.hidden,true);
  assert.equal(summary.hidden,false);
  assert.equal($('#action-summary-text').textContent,event.text);
  assert.equal($('#action-summary-text').getAttribute('aria-live'),'polite');
  board.point.visible = true;
  const fullBoard = [{x:0,y:0,width:800,height:600}];
  for (const obstacles of ['numbers','ports','sites']) {
    board[obstacles] = fullBoard;
    now += 130;
    positionActionFeedback();
    assert.equal(summary.hidden,false,obstacles);
    assert.equal(feedback.hidden,true,obstacles);
    board[obstacles] = [];
  }
  const cost = document.createElement('section');
  cost.className = 'build-recipe-bar';
  cost.getBoundingClientRect = () => rect(0,0,800,600);
  $('#play-dock').append(cost);
  positionActionFeedback();
  assert.equal(summary.hidden,false);
  assert.equal(feedback.hidden,true);
  cost.remove();
  positionActionFeedback();
  now += 130;
  positionActionFeedback();
  assert.equal(summary.hidden,true);
  assert.equal(feedback.hidden,false);
  assert.equal(leader.hidden,false);
  $('#rules-dialog').showModal();
  positionActionFeedback();
  assert.equal(summary.hidden,true);
  assert.equal(feedback.hidden,true);
  assert.equal(leader.hidden,true);
  $('#rules-dialog').close();
  showActionFeedback(null);
  assert.equal($('#action-summary-text').textContent,'');
  const socket = sockets[0];
  const bankState = structuredClone(state);
  const me = bankState.players.find(p => p.id === bankState.me);
  me.hand = {wood:1,brick:0,sheep:12,wheat:0,ore:0};
  bankState.legal.road = [0];
  bankState.bank.brick = 8;
  socket.receive({type:'state',revision:2,state:bankState});
  click($('[data-action="toggleBuildMenu"]'));
  click($('[data-build="road"]'));
  click($('[data-action="tradeForShortage"]'));
  assert.equal($('[data-trade-view="bank"]').getAttribute('aria-pressed'),'true');
  click($('[data-bank-count="2"]'));
  click($('[data-action="exchangeBank"]'));
  const bankActions = () => socket.sent.filter(m => m.action?.type === 'bankTrade');
  assert.equal(bankActions().length,1);
  assert.deepEqual(bankActions()[0].action,{type:'bankTrade',give:'sheep',want:'brick'});
  const ratio = tradeRatio(bankState,bankState.me,'sheep');
  for (const i of [0,1]) {
    const envelope = bankActions()[i];
    socket.receive({type:'ack',id:envelope.id});
    await new Promise(setImmediate);
    assert.equal(bankActions().length,i+1,'waits for the committed state after each ack');
    me.hand.sheep -= ratio;
    me.hand.brick++;
    bankState.bank.brick--;
    socket.receive({type:'state',revision:3+i,state:bankState});
    await new Promise(setImmediate);
  }
  assert.equal(bankActions()[1].revision,3);
  assert.equal($('#stage-dialog').open,false);
  assert.ok($('#table').classList.contains('is-placing'));
  assert.match($('.placing-cancel-pill').textContent,/正在建道路/);
  click($('.placing-cancel-pill'));

  const {getUICommitCount, toastQueue} = module.exports;
  const snapshot = (revision, state) => {
    const count=getUICommitCount();
    socket.receive({type:'state',revision,state});
    assert.equal(getUICommitCount()-count,1,`expected one commit for revision ${revision}`);
  };
  const lastAction=()=>socket.sent.filter(m=>m.type==='action').at(-1);
  const ack=async()=>{
    const count=getUICommitCount();
    socket.receive({type:'ack',id:lastAction().id});
    await new Promise(setImmediate);
    assert.equal(getUICommitCount(),count,'ACK alone must not rerender a stale projection');
  };
  click($('#player-orbit [data-player="p1"]'));
  assert.ok($('.is-focused'));
  assert.equal(toastQueue.paused,true);
  click($('#stage-dialog [data-action="closeStagePanel"]'));
  assert.equal(toastQueue.paused,false);

  // A different modal must not be displaced when the server assigns a task.
  const quality=$('#quality-dialog');
  quality.showModal();
  const steal={...bankState,phase:'steal',legal:{victims:['p1','p2']}};
  snapshot(5,steal);
  assert.equal($('#stage-dialog').open,false);
  quality.close();
  quality.dispatchEvent(new Event('close'));
  assert.equal($('#stage-dialog').open,true);
  const prior=lastAction();
  click($('[data-victim="p1"]'));
  assert.equal(lastAction(),prior);
  assert.equal($('[data-victim="p1"]').getAttribute('aria-pressed'),'true');
  click($('[data-action="confirmSteal"]'));
  assert.deepEqual(lastAction().action,{type:'steal',victim:'p1'});
  await ack();
  assert.equal($('[data-action="confirmSteal"]').disabled,true);
  snapshot(5,steal);
  assert.equal($('[data-victim="p2"]').disabled,true);
  syncTimers.at(-1)();
  assert.equal(socket.sent.at(-1).type,'sync');
  snapshot(6,bankState);
  assert.equal($('#stage-dialog').open,false);
  assert.equal($('[data-action="trade"]').disabled,false);

  const offer={id:'new',from:'p1',want:{wood:1},give:{ore:1}};
  const incoming={...bankState,turn:1,offer};
  snapshot(7,incoming);
  assert.equal(toastQueue.pending.some(text=>text.includes('收到新报价')),false);
  click($('.offer-alert-pill'));
  click($('[data-action="acceptTrade"]'));
  assert.equal(lastAction().action.type,'steal');
  click($('[data-action="cancelAcceptTrade"]'));
  click($('[data-action="acceptTrade"]'));
  click($('[data-action="confirmAcceptTrade"]'));
  assert.deepEqual(lastAction().action,{type:'acceptTrade',offerId:'new'});
  await ack();
  snapshot(8,{...incoming,offer:null});
  assert.equal($('#stage-dialog').open,false);

  const counter={id:'counter',from:'p1',want:{wood:1},give:{ore:1}};
  const outgoing={...bankState,offer:{...offer,from:'p0',counters:[counter]}};
  snapshot(9,outgoing);
  click($('[data-action="endTurn"]'));
  assert.equal(lastAction().action.type,'acceptTrade');
  assert.match($('.end-confirm').textContent,/结束将撤销/);
  click($('[data-action="cancelEndTurn"]'));
  click($('[data-action="trade"]'));
  click($('[data-action="acceptCounterTrade"]'));
  assert.equal(lastAction().action.type,'acceptTrade');
  click($('[data-action="confirmAcceptTrade"]'));
  assert.deepEqual(lastAction().action,{type:'acceptCounterTrade',offerId:'new',counterId:'counter'});
  await ack();
  snapshot(10,bankState);
  click($('#stage-dialog [data-action="closeStagePanel"]'));

  me.hand.sheep=12;
  snapshot(11,bankState);
  click($('[data-action="openBank"]'));
  click($('[data-bank-side="give"][data-resource="sheep"]'));
  click($('[data-bank-side="want"][data-resource="brick"]'));
  click($('[data-bank-count="3"]'));
  click($('[data-action="exchangeBank"]'));
  await ack();
  me.hand.sheep-=ratio;
  me.hand.brick++;
  snapshot(12,bankState);
  assert.match($('.exchange').textContent,/正在兑换 1\/3/);
  socket.receive({type:'error',id:lastAction().id,message:'银行缺货'});
  await new Promise(setImmediate);
  assert.equal($('#stage-feedback').textContent,'已完成 1 / 3 次兑换，剩余未完成：银行缺货');
  assert.equal($('#toast').classList.contains('show'),false);
  assert.equal(bankActions().length,4,'no further exchanges after a failed command');
  click($('#stage-dialog [data-action="closeStagePanel"]'));

  click(trigger);
  sockets[0].receive({type:'removed',message:'座位已移除'});
  assert.equal($('#stage-menu'),null);
  await new Promise(setImmediate);
});
