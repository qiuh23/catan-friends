import './styles/index.css';
import { ChatPreview } from './chat-preview.js';
import { anchorChatPanel, resolveChatTrigger } from './chat-anchor.js';
import { DOMESTIC, SITE_EDITION } from './site-config.js';
import { NICKNAMES, randomNickname } from '../shared/site-policy.js';
import {buildAvailability,buildNames,normalizeTradeDraft,bankDraftFromShortage,bankDraftFromPort,tradeRestriction} from './commerce.js';
import {installOutsideCostDismissal} from './cost-dismissal.js';
import {renderUI} from './ui/root';
import { FlatBoard } from './flat-board.js';
import { Connection } from './connection.js';
import { newId } from './id.js';
import { readRoom, readInvitation, invitationURL } from './invitation.js';
import { createBoard, RESOURCES, total } from '../shared/board.js';
import { newStageSession, stageSheet, dismissWorkspace, reconcileWorkspace, deriveStagePanelCompat,
  projectStage, derivePlacingInfo, deriveCanSubmit, submissionSettled, exchangeOutcome } from './stage-ui-model.js';
import { COSTS, tradeRatio } from '../shared/game.js';
import { variantOptions, remainingTime, gameLobbyURL, safeReturnDescription, leaveDescription, mergeRoomPages, expansionForCount } from './room-ui.js';
import { requiredTask } from './table-layout.js';
import { NoticeQueue } from './notice-queue.js';
import { ActionFeedbackCursor, mergeFeedbackEvents, formatFeedbackNotice, rollGainItems, planHarvestFlights } from './action-feedback.js';
import { createHarvestFx } from './ui/harvest-fx.js';
import { installDialogDismissal } from './dialogs.js';
import { placeMapBubble, BubbleVisibility, resolveBubbleFallback } from './map-bubble.js';
import { computeHudPadding } from './board-frame.js';
import { createHomeExample, homePadding } from './home-showcase.js';
import {createQualityPreference} from './graphics-quality.js';
import {createSoundPlayer, evaluateAudioCues, isPlayableTurn} from './sound-cues.js';

const $=s=>document.querySelector(s);
let qualityStorage;try{qualityStorage=localStorage;}catch{}
const graphicsQuality=createQualityPreference(qualityStorage);
let qualityHint=false,qualityHintTimer=0;
const storage={get(key){try{return JSON.parse(localStorage.getItem(`catan:${key}`));}catch{return null;}},set(key,value){try{localStorage.setItem(`catan:${key}`,JSON.stringify(value));}catch{}}};
const rendererQuery=new URLSearchParams(location.search);
const webglUnavailable=typeof WebGL2RenderingContext==='undefined'&&typeof WebGLRenderingContext==='undefined';
const startFlat=webglUnavailable||rendererQuery.get('flat')==='1'||rendererQuery.get('renderer')==='2d';
let state=null,connection=null,code='',status='idle',creating=false,flat=startFlat,board=null;
let BoardClass,board3dPromise,boardMountGeneration=0;
function loadBoard3D(){
  return board3dPromise??=import('./board3d.js').then(m=>(BoardClass=m.Board));
}
let soundEnabled = storage.get('sound') !== false;
const soundPlayer = createSoundPlayer();
let audioKeys = {}, audioSnapshot = null, turnPulse = false, turnPulseTimer = 0;
let codeCopied = false, copiedTimer = 0, manualCopy = null, copyAttempt = 0;
let seenChatIds=new Set(),chatOpen=false,chatBusy=false,chatAttempt=null,reportInfo=null,reportContext='';
let renameBusy=false,renameError='';
let roomList={status:'loading',rooms:[],error:'',nextCursor:null,moreStatus:'idle',moreError:''},listRequest=0,terminalMessage='',receivedAt=Date.now(),confirmation=null;
let previewSeed=17;const preview={board:createBoard(()=>{previewSeed=(previewSeed*1664525+1013904223)>>>0;return previewSeed/4294967296;}),players:[],robber:null,legal:{}};
const largePreview={...preview,board:createBoard(undefined,{playerExpansion:'five-six-2025'})};
const homeExample=createHomeExample(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || undefined);
const sceneState=()=>state?.board?state:state?state.players.length>4?largePreview:preview:code?preview:homeExample;
let showcaseInterrupted=false,pageAway=false;
let session = newStageSession(), stageMenuOpen = false;
let pendingSubmission = null, submissionTimer = 0;
let buildMenuOpen=false,confirmingDev=false,shortageBuild='',endOfferId='';
const stagePanel = () => deriveStagePanelCompat(session.workspace);
const canSubmit = (allowWhenPaused = false) =>
  deriveCanSubmit({state, status, pendingSubmission, allowWhenPaused});
function updateTrade(patch) {
  const w = session.workspace;
  if (w.sheet === 'trade') session.workspace = stageSheet('trade', {...w.context, ...patch});
}
let cameraMoved=false,isPanning=false,modelStatus=null;
let handGains=null,handGainsTimer=0,seenRollKey='';
let diceMotion=null,diceMotionTimer=0,diceSettleTimer=0;
const harvestFx=createHarvestFx();
const savedBoardViews=new Map();
const feedbackCursor=new ActionFeedbackCursor(), motionQuery=matchMedia('(prefers-reduced-motion:reduce)');
const shortLandscapeQuery = matchMedia('(orientation: landscape) and (max-height: 600px)');
const portraitQuery = matchMedia('(max-width: 640px)');
let autoFollow=storage.get('auto-follow')!==false, followPaused=false, motionPreference=storage.get('reduce-motion');
let feedbackVisibility=new BubbleVisibility(),feedbackRevealTimer=0,feedbackLayoutFrame=0;
let actionFeedback=null, feedbackPlacement=null, lastCameraAt=0, feedbackEpoch='', feedbackCanFollow=false;
const feedbackQueue=new NoticeQueue({show:showActionFeedback,delay:180,key:event=>event.id,pendingLimit:80,merge:(events,omitted)=>{const event=mergeFeedbackEvents(events);event.count+=omitted;return event;},duration:event=>Math.min(5200,Math.max(2800,event.text.length*65))});
const toastQueue=new NoticeQueue({show:paintToast,duration:text=>Math.min(6500,Math.max(3200,text.length*80))});
const reducedMotion=()=>motionQuery.matches||motionPreference===true;
const chatPreview=DOMESTIC?null:new ChatPreview(openChat,chatObstacleRects,reducedMotion);
const inputDrafts=new Map(), panelScroll=new Map();
let draftScope='home';
let viewSaveTimer=0;
let practiceOptions={},practiceCount=4,confirmationCopy=null;
let selectedNickname=DOMESTIC?(NICKNAMES.find(n=>n.id===storage.get('nicknameId'))||randomNickname()):null;
if(DOMESTIC){storage.set('name',null);const last=storage.get('last');if(last)storage.set('last',{...last,name:undefined});for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);if(key?.startsWith('catan:drafts:')){try{const safe=JSON.parse(sessionStorage.getItem(key)||'[]').filter(([id,value])=>/^(counter-)?(give|want)-(wood|brick|sheep|wheat|ore)$/.test(id)&&/^\d+$/.test(value)||/^bank-(give|want)$/.test(id)&&RESOURCES.includes(value));sessionStorage.setItem(key,JSON.stringify(safe));}catch{sessionStorage.removeItem(key);}}}}
const entryNickname=()=>DOMESTIC?selectedNickname.id:$('#nickname')?.value.trim();
let backendId='local',invite='',entryError='',deploymentStatus='checking';
let replaceViewURL=url=>history.replaceState(null,'',url);
let syncOverlayHistory=()=>{};
async function bootstrapDeployment(){
  try {
    const response=await fetch('/api/deployment',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error('暂时无法确认当前服务器，请刷新后重试。');
    const deployment=await response.json();
    if(deployment.siteEdition!==SITE_EDITION||deployment.game!=='catan-friends'||!['local','aliyun','cloudflare'].includes(deployment.backendId)||deployment.publicOrigin&&deployment.publicOrigin!==location.origin)throw new Error('服务器配置与当前入口不一致，请联系维护者。');
    backendId=deployment.backendId;invite=readInvitation(location.search,backendId);
    deploymentStatus='ready';
  }catch(error){
    deploymentStatus='error';entryError=error.message;
    roomList={...roomList,status:'error',error:'入口校验未通过，无法读取当前服务器房间列表。'};
    render();
    return;
  }
  render();
  refreshRooms();
  const last=storage.get('last');
  if(invite&&last?.code===invite)connect(last.code,last.token,DOMESTIC?(last.nicknameId||selectedNickname.id):last.name);
  else if(invite)openJoin(invite,$('#nickname')||$('[data-action=openJoin]'));
}
function canEnterRoom(){
  if(deploymentStatus==='ready')return true;
  if(entryError)toast(entryError);
  return false;
}
const displayCode=value=>!value?'':backendId==='aliyun'?`A-${value}`:backendId==='cloudflare'?`C-${value}`:value;
const mine=()=>state?.players.find(p=>p.id===state.me);
const myTurn=()=>state && state.players[state.turn]?.id===state.me;

function paintToast(text){
  const el=$('#toast');if(!el)return;
  if(text===null){el.classList.remove('show');el.hidePopover?.();return;}
  el.textContent=text;el.showPopover?.();el.classList.add('show');
}
function toast(text){if(typeof text==='string'&&text.trim())toastQueue.push(text.trim());}
async function sendChat(event){
  event.preventDefault();
  if(DOMESTIC||!chatOpen||status!=='connected')return;
  const raw=$('#chat-input').value,text=raw.trim(),owner=connection;
  if(!text||chatBusy)return;
  const attempt=chatAttempt?.owner===owner && chatAttempt.text===text?chatAttempt:{owner,text,id:newId()};chatAttempt=attempt;
  chatBusy=true;render();
  try{
    await owner.action({type:'chat',text},{id:attempt.id});
    if(connection!==owner)return;
    if(chatAttempt===attempt)chatAttempt=null;
    const current=$('#chat-input');
    // Acknowledge the submitted draft without erasing edits typed while waiting.
    if(current?.value===raw)current.value='';
    if(inputDrafts.get('chat-input')===raw)inputDrafts.set('chat-input','');
  }catch(error){if(connection===owner){if(error.definitive&&chatAttempt===attempt)chatAttempt=null;toast(error.message);}}
  finally{if(connection===owner){chatBusy=false;render();}}
}
async function submitRename(event){
  event.preventDefault();
  if(DOMESTIC||stagePanel()!=='rename'||status!=='connected'||renameBusy||state?.renameRemaining!==1)return;
  const owner=connection,name=event.currentTarget.elements.namedItem('name').value,trimmed=name.trim();
  renameBusy=true;renameError='';render();
  try{
    await owner.action({type:'rename',name});
    if(connection!==owner)return;
    owner.name=trimmed;
    storage.set('name',trimmed);
    const last=storage.get('last');
    if(last?.code===owner.code)storage.set('last',{...last,name:trimmed});
    if(stagePanel()==='rename')session=dismissWorkspace(session);
    toast(`昵称已修改为「${trimmed}」`);
  }catch(error){if(connection===owner)renameError=error.message;}
  finally{if(connection===owner){renameBusy=false;render();}}
}
function renderReport(){render();}
async function openReport(message){if(DOMESTIC)return;
  reportContext=message?`${message.name} · ${new Date(message.sentAt).toLocaleString('zh-CN',{hour12:false})} · ${message.text}`:'';
  reportInfo=null;renderReport();if(!$('#report-dialog').open)$('#report-dialog').showModal();
  try{const response=await fetch('/api/security/contact',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!response.ok)throw Error();reportInfo=await response.json();}
  catch{reportInfo={failed:true};}
  renderReport();
}
function mode(){return derivePlacingInfo(state, session.workspace)?.mode || '';}
function clearBuildPrompt(){confirmingDev=false;shortageBuild='';}
function dismissCost(){
  if(pendingSubmission || (session.workspace.kind !== 'placing' && !confirmingDev && !shortageBuild))return;
  if(session.workspace.kind === 'placing')session=dismissWorkspace(session);
  clearBuildPrompt();
  render();
}
function clearHandGains(){clearTimeout(handGainsTimer);handGainsTimer=0;handGains=null;}
function clearDiceMotion(){clearTimeout(diceMotionTimer);clearTimeout(diceSettleTimer);diceMotionTimer=0;diceSettleTimer=0;diceMotion=null;}
function canRunGameFeel(){return Boolean(state?.board&&status==='connected'&&!document.hidden&&!flat&&!reducedMotion()&&graphicsQuality.value!=='smooth'&&!state.room?.paused&&state.phase!=='lobby');}
function clearGameFeel({rerender=false}={}){
  const hadDice=Boolean(diceMotion);
  clearDiceMotion();
  harvestFx.clear();
  board?.clearTransientAnimations?.();
  if(rerender&&hadDice)renderUI(uiModel());
}
function prepareLiveGameFeel(prev,next,events){
  if(!prev?.board||!next?.board)return;
  if(prev.presentation?.epoch!==next.presentation?.epoch){clearGameFeel();return;}
  if(!events?.length||!canRunGameFeel())return;
  const roll=next.lastRoll;
  const newRoll=roll&&roll.id!==prev.lastRoll?.id&&Array.isArray(roll.dice)&&roll.dice.length===2;
  if(newRoll){
    clearDiceMotion();
    diceMotion={id:roll.id,phase:'rolling'};
  }
  return ()=>triggerLiveGameFeel(prev,next,events,newRoll?roll:null);
}
function triggerLiveGameFeel(prev,next,events,roll){
  if(roll){
    board?.playDiceRoll?.(roll.dice,{rollId:roll.id});
    diceMotionTimer=setTimeout(()=>{
      diceMotionTimer=0;
      if(!canRunGameFeel()||state?.lastRoll?.id!==roll.id){clearDiceMotion();renderUI(uiModel());return;}
      diceMotion={id:roll.id,phase:'settled'};
      renderUI(uiModel());
      diceSettleTimer=setTimeout(()=>{diceSettleTimer=0;clearDiceMotion();renderUI(uiModel());},520);
    },700);
    const flights=planHarvestFlights(next,roll);
    const harvestTileIds=[...new Set(flights.map(flight=>flight.tileId))];
    const blockedTileIds=(roll.blocked||[]).map(item=>item.tileId);
    if(flights.length||blockedTileIds.length){
      harvestFx.scheduleRoll({
        flights,
        highlightDelayMs:380,
        launchDelayMs:540,
        canRun:()=>canRunGameFeel()&&state?.lastRoll?.id===roll.id,
        onHighlight:()=>{
          if(harvestTileIds.length)board?.animateHarvestTiles?.(harvestTileIds);
          if(blockedTileIds.length)board?.animateBlockedTiles?.(blockedTileIds);
        },
        projectTile:tileId=>board?.projectFeedbackTarget?.({kind:'tile',id:tileId}),
        meId:next.me,
      });
    }
  }
  for(const edge of next.board.edges){
    if(edge.owner&&!prev.board.edges[edge.id]?.owner)board?.animateNewRoad?.(edge.id);
  }
  for(const vertex of next.board.vertices){
    const prevLevel=prev.board.vertices[vertex.id]?.level||0;
    if(vertex.owner&&(vertex.level||0)>prevLevel){
      board?.animateNewBuilding?.(vertex.id,{isCity:vertex.level===2});
    }
  }
  if(prev.robber!=null&&next.robber!=null&&prev.robber!==next.robber){
    board?.animateRobberHop?.(prev.robber,next.robber);
  }
  for(const event of events){
    if(event.kind==='award')harvestFx.pulseAwardPlayer(event.actorId);
  }
}
function receiveHandGains(prev,next){
  const epoch=next.presentation?.epoch||'';
  const roll=next.lastRoll;
  if(!roll||!next.board){if(!prev)seenRollKey='';return;}
  const key=JSON.stringify([code,epoch,roll.id]);
  if(!prev||status!=='connected'){seenRollKey=key;return;}
  if(key===seenRollKey)return;
  seenRollKey=key;
  const items=rollGainItems(roll,next.me);
  if(!items.length)return;
  clearHandGains();
  handGains={id:roll.id,items};
  handGainsTimer=setTimeout(()=>{clearHandGains();renderUI(uiModel());syncViewport();},4200);
}
function switchRenderer(useFlat){
  saveBoardView();clearGameFeel();
  flat=useFlat;
  void makeBoard();
  render();saveBoardView();
}
async function makeBoard({initialize=true}={}){
  const generation=++boardMountGeneration;
  if(pageAway)return;
  if(initialize&&board&&state?.board)savedBoardViews.set(board instanceof FlatBoard,board.exportView?.());
  board?.dispose();board=null;
  cameraMoved=false;modelStatus=null;setPanning(false);
  const container=$('#board');
  container.innerHTML='';
  const deferred=!flat&&!BoardClass;
  let failed=false;
  if(!flat){
    try{
      if(webglUnavailable)throw new Error('WebGL unavailable');
      if(deferred)await loadBoard3D();
      if(generation!==boardMountGeneration||pageAway)return;
      board=new BoardClass(container,select,hover,{quality:graphicsQuality.value});
    }catch{
      if(generation!==boardMountGeneration||pageAway)return;
      flat=true;failed=true;
      container.innerHTML='';
    }
  }
  if(flat)board=new FlatBoard(container,select,hover);
  board.onBlankTap=dismissCost;
  board.onQualitySuggestion=showQualitySuggestion;
  const mounted=board;
  if(!flat)board.onContextLostFallback=()=>{
    if(board!==mounted||pageAway)return;
    switchRenderer(true);
    toast('3D 画面暂时中断，已切换到二维棋盘。');
  };
  board.onModelStatus=next=>{
    if(modelStatus?.text===next.text&&modelStatus.canRetry===next.canRetry&&modelStatus.hidden===next.hidden)return;
    const wasVisible=modelStatus&&!modelStatus.hidden;
    modelStatus=next;
    if(!state?.board||(!wasVisible&&next.hidden))return;
    queueMicrotask(()=>{
      if(board!==mounted||modelStatus!==next||!state?.board)return;
      renderUI(uiModel());
      syncViewport();
    });
  };
  board.onInteractStart=()=>setPanning(true);
  board.onInteractEnd=()=>setPanning(false);
  board.onReset=()=>{
    if(!state&&!code){showcaseInterrupted=true;updateAmbient({skipRender:true});return;}
    cameraMoved=false;
    pauseFollowing(true);
  };
  board.onManual=()=>{
    if(!state&&!code){showcaseInterrupted=true;updateAmbient({skipRender:true});}
    else if(!cameraMoved||!followPaused){
      const changed=Boolean(state)&&!cameraMoved;
      if(state)cameraMoved=true;
      pauseFollowing(changed);
    }
  };
  board.onProjectionChange=()=>{
    positionActionFeedback();
    chatPreview?.position();
    if(state?.board&&!viewSaveTimer)viewSaveTimer=setTimeout(saveBoardView,120);
  };
  if(failed){
    render();
    toast('当前设备无法开启 3D，已切换到二维棋盘。');
  }
  // A synchronous restore is initialized by the snapshot handler's render.
  // After an import that render has already run, possibly for a newer room.
  if(!initialize&&!deferred)return;
  syncViewport();
  board.set(sceneState(),mode());
  if(state?.board){
    const view=storedBoardView();
    if(!board.importView?.(view))board.importView?.(savedBoardViews.get(flat));
    else if(deferred)followPaused=Boolean(view.followPaused??view.viewMode==='manual');
  }
  board.setFeedback?.(actionFeedback,{reducedMotion:reducedMotion()});
  updateAmbient({skipRender:true});
  positionActionFeedback();
  if(deferred)saveBoardView();
}
function setPanning(active){
  isPanning=active;
  $('#table')?.classList.toggle('is-panning',isPanning);
}
function dismissQualitySuggestion(){qualityHint=false;clearTimeout(qualityHintTimer);qualityHintTimer=0;render();}
function applyGraphicsQuality(){
  if(graphicsQuality.value==='smooth')clearGameFeel();
  board?.setQuality?.({quality:graphicsQuality.value});
  dismissQualitySuggestion();
}
function chooseGraphicsQuality(value){graphicsQuality.choose(value);applyGraphicsQuality();}
function lowerGraphicsQuality(){
  if(graphicsQuality.stepDown())applyGraphicsQuality();
}
function showQualitySuggestion(){
  if(graphicsQuality.locked)return;
  if(qualityHint||flat||document.hidden||!document.hasFocus()||document.querySelector('dialog[open]')||requiredTask(state)||pendingSubmission)return;
  // Give the player the first decision. Subsequent sustained windows can
  // reduce the session tier without changing the saved device preference.
  if(!graphicsQuality.canSuggest||!layoutQualityHint())return lowerGraphicsQuality();
  qualityHint=true;render();graphicsQuality.markShown();
  qualityHintTimer=setTimeout(dismissQualitySuggestion,15000);
}
function layoutQualityHint(){
  const top = state
    ? Math.max(visibleRect($('#turn-banner'))?.bottom || 0, visibleRect($('#action-summary'))?.bottom || 0,
      visibleRect($('.stage-primary'))?.bottom || 0, visibleRect($('.stage-utilities'))?.bottom || 0,
      portraitQuery.matches && !shortLandscapeQuery.matches ? visibleRect($('#player-orbit'))?.bottom || 0 : 0)
    : Math.max(visibleRect($('.topbar'))?.bottom || 0, visibleRect($('#home-welcome'))?.bottom || 0);
  const bottom = state ? visibleRect($('.stage-bottom'))?.top ?? innerHeight : $('#home-dock').getBoundingClientRect().top;
  $('#quality-hint').style.top=`${top+8}px`;
  return bottom-top>=300;
}
function storedBoardView(){if(!state?.board||!code)return null;try{return JSON.parse(sessionStorage.getItem(`catan:view:${backendId}:${code}:${state.me}:${flat}`)||'null');}catch{return null;}}
function saveBoardView(){
  clearTimeout(viewSaveTimer);viewSaveTimer=0;
  if(!board||!state?.board||!code)return;
  try{
    sessionStorage.setItem(`catan:view:${backendId}:${code}:${state.me}:${flat}`,JSON.stringify({...board.exportView?.(),followPaused}));
    sessionStorage.setItem(`catan:renderer:${backendId}:${code}:${state.me}`,JSON.stringify(flat));
  }catch{}
}
function restoreBoardView(){
  if(!state?.board)return;
  try{
    const preference=JSON.parse(sessionStorage.getItem(`catan:renderer:${backendId}:${code}:${state.me}`)||'null');
    if(!startFlat&&typeof preference==='boolean'&&preference!==flat){flat=preference;makeBoard({initialize:false});}
    if(!board)return;
    const view=storedBoardView();
    if(!view)return;
    board.set(state,mode());
    if(!board.importView?.(view))return;
    followPaused=Boolean(view.followPaused??view.viewMode==='manual');
    return view;
  }catch{}
}
function pauseFollowing(refresh=false){
  followPaused=true;
  feedbackCanFollow=false;
  board?.cancelFocus?.();
  if(refresh){renderUI(uiModel());syncViewport();}
  saveBoardView();
}
function resetCamera(){
  cameraMoved=false;
  if(!state&&!code)return board?.reset({defaultOrientation:true});
  board?.reset();
  pauseFollowing(true);
}
function feedbackBlocked(){return chatOpen||Boolean(document.querySelector('dialog[open]'));}
function cameraBlocked(){return !state?.board||!canSubmit()||Boolean(mode())||Boolean(state.room?.paused)||feedbackBlocked()||Boolean(document.activeElement?.matches('input,textarea,select,[contenteditable="true"]'))||document.hidden;}
function clearActionFeedback(){feedbackCanFollow=false;feedbackQueue.clear();}
const hudElements = (shortLandscape, portrait) => [
  ['#player-orbit', shortLandscape ? 'right' : (portrait ? 'top' : 'right')],
  ['.stage-primary', 'top'],
  ['.stage-utilities', 'top'],
  ['#turn-banner > .turn-hub', 'top'],
  ['#turn-banner > .waiting-banner', 'top'],
  ['.disconnect-bar', 'top'],
  ['#hand .hand-tray', 'bottom'],
  ['.hand-gain-strip', 'bottom'],
  ['#play-dock', 'bottom'],
  ['.build-recipe-bar', 'bottom'],
  ['#action-summary', 'top'],
  ['#quality-hint', 'top'],
];
const hudObstacles = [...hudElements(false, false).map(([selector]) => selector),
  '#stage-menu', '#turn-banner > .board-model-status', '.hand-limit-alert'].join(',');
function visibleRect(node) {
  if (!node?.getClientRects().length) return null;
  const rect = node.getBoundingClientRect();
  return rect.width && rect.height ? rect : null;
}
function collectHudObstacleRects(bounds, {includeSummary = false} = {}) {
  return [...document.querySelectorAll(hudObstacles)].flatMap(node => {
    if (!includeSummary && node.id === 'action-summary') return [];
    const rect = visibleRect(node);
    return rect ? [{x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height}] : [];
  });
}
function collectBoardObstacleRects() {
  return [
    ...(board?.projectNumberObstacles?.() || []),
    ...(board?.projectPortObstacles?.() || []),
    ...(board?.projectLegalObstacles?.() || []),
  ];
}
function paintActionSummary(text = '') {
  const summary = $('#action-summary'), copy = $('#action-summary-text');
  if (copy.textContent !== text) copy.textContent = text;
  const hidden = !text;
  if (summary.hidden === hidden) return;
  summary.hidden = hidden;
  if (!feedbackLayoutFrame) {
    feedbackLayoutFrame = requestAnimationFrame(() => {
      feedbackLayoutFrame = 0;
      syncViewport();
    });
  }
}
function positionActionFeedback() {
  const el = $('#action-feedback'), leader = $('#action-feedback-leader');
  leader.setAttribute('hidden', '');
  if (!actionFeedback || !state?.board || feedbackBlocked()) {
    el.hidden = true;
    paintActionSummary();
    return;
  }
  const target = actionFeedback.bubbleTarget;
  const bounds = $('#board').getBoundingClientRect();
  let point;
  if (target) {
    el.dataset.target = `${target.kind}:${target.id}`;
    point = board?.projectFeedbackTarget?.(target);
  } else {
    const actor = document.querySelector(`[data-player="${CSS.escape(actionFeedback.actorId)}"]`);
    const rect = visibleRect(actor || $('#play-dock'));
    if (rect) point = {x: rect.left + rect.width / 2 - bounds.left, y: rect.bottom - bounds.top + 12};
    el.dataset.target = actor ? `actor:${actionFeedback.actorId}` : 'controls';
  }
  const targetVisible = target ? Boolean(point?.visible) : true;
  const obstacles = [
    ...collectHudObstacleRects(bounds).map(({x, y, width, height}) => ({x: x - 4, y: y - 4, width: width + 8, height: height + 8})),
    ...collectBoardObstacleRects(),
  ];
  let placement;
  if (point && targetVisible) {
    if (el.hidden) {
      el.style.visibility = 'hidden';
      el.hidden = false;
    }
    placement = placeMapBubble(point, {width: el.offsetWidth, height: el.offsetHeight}, bounds, obstacles, feedbackPlacement);
  }
  const clear = resolveBubbleFallback(placement, targetVisible).mode === 'bubble';
  const visible = feedbackVisibility.update(clear, performance.now());
  if (!visible) {
    el.hidden = true;
    paintActionSummary(actionFeedback.text);
    if (clear && !feedbackRevealTimer) {
      feedbackRevealTimer = setTimeout(() => {
        feedbackRevealTimer = 0;
        positionActionFeedback();
      }, 120);
    }
    return;
  }
  feedbackPlacement = placement;
  const {x, y} = point;
  el.style.left = `${placement.x}px`;
  el.style.top = `${placement.y}px`;
  el.dataset.anchor = JSON.stringify({x, y});
  el.style.visibility = 'visible';
  paintActionSummary();
  if (target) {
    $('#feedback-line-cutouts').innerHTML = obstacles.map(r => `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="2" fill="black"/>`).join('');
    leader.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
    leader.querySelector('path').setAttribute('d', `M${x},${y} L${placement.edge.x},${placement.edge.y}`);
    leader.removeAttribute('hidden');
  }
}
function paintActionFeedback() {
  const el = $('#action-feedback'), shown = Boolean(actionFeedback && state?.board);
  $('#table').classList.toggle('has-action-feedback', shown);
  const text = $('#action-feedback-text'), copy = shown ? actionFeedback.text : '';
  if (text.textContent !== copy) text.textContent = copy;
  el.dataset.eventId = shown ? String(actionFeedback.id) : '';
  el.dataset.eventIds = shown ? (actionFeedback.eventIds || [actionFeedback.id]).join(',') : '';
  el.dataset.kind = shown ? actionFeedback.kind : '';
  if (!shown) {
    el.dataset.target = '';
    el.dataset.anchor = '';
  }
  positionActionFeedback();
}
function showActionFeedback(event){
  clearTimeout(feedbackRevealTimer);feedbackRevealTimer=0;feedbackVisibility=new BubbleVisibility();
  actionFeedback=event;feedbackPlacement=null;
  if(event)event.text=formatFeedbackNotice(event);
  paintActionFeedback();
  board?.setFeedback?.(actionFeedback,{reducedMotion:reducedMotion()});
  // Queued bursts are context, not a backlog of camera moves.
  if(event&&feedbackCanFollow&&autoFollow&&!followPaused&&!reducedMotion()&&!cameraBlocked()&&Date.now()-lastCameraAt>3500&&event.targets.length){
    if(board?.focusFeedback?.(event,{reducedMotion:false}))lastCameraAt=Date.now();
  }
  feedbackCanFollow=false;
}
function receiveActionFeedback(next){
  const epoch=next.presentation?.epoch||'';if(feedbackEpoch!==epoch){clearActionFeedback();feedbackEpoch=epoch;}
  return feedbackCursor.consume(next,{connected:status==='connected'&&!document.hidden,roomKey:code});
}
function queueActionFeedback(events){
  if(!events.length||document.hidden)return;
  feedbackCanFollow=!feedbackQueue.current&&!feedbackQueue.pending.length&&!cameraBlocked()&&autoFollow&&!followPaused&&!reducedMotion();
  for(const event of events)feedbackQueue.push(event);
}
function hover(text){$('#tile-hint').textContent=text|| (flat?'拖动平移 · 双指或加减键缩放':'拖动旋转 · 双指或滚轮缩放');if(text?.startsWith('相邻落点较近'))toast(text);}
async function select(target){
  if(target.kind==='port')return openStagePanel('port',{portId:target.id});
  if(!canSubmit())return;
  const m=mode();
  if(target.kind==='tile'&&m==='robber')return send({type:'moveRobber',tile:target.id});
  if(target.kind==='edge'&&m==='road')return send({type:'buildRoad',edge:target.id});
  if(target.kind==='vertex'&&['settlement','city'].includes(m))return send({type:m==='city'?'buildCity':'buildSettlement',vertex:target.id});
}
function clearBundleDraft(prefix){
  for(const resource of RESOURCES)inputDrafts.delete(`${prefix}-${resource}`);
}
function stageFeedback(message) {
  if ($('#stage-dialog').open && stagePanel()) $('#stage-feedback').textContent = message;
  else toast(message);
}
function clearSubmission() {
  clearTimeout(submissionTimer);
  pendingSubmission = null;
}

function finishBank(progress, reason = '') {
  updateTrade({bankProgress: null});
  inputDrafts.set('bank-count', '1');
  const kind = session.workspace.context?.pendingBuildIntent;
  if (!reason && kind && !tradeRestriction(state)) {
    const info = buildAvailability(state, kind);
    if (info.can) {
      if (kind === 'development') {
        session = dismissWorkspace(session);
        confirmingDev = buildMenuOpen = true;
      } else {
        session.workspace = {kind:'placing', buildKind:kind, fromPendingBuild:true};
        return toast(`资源已齐，直接选择${buildNames[kind]}位置`);
      }
    } else if (info.missing[0]) {
      setBankDraft(bankDraftFromShortage(state, info.missing[0].resource, COSTS[kind]));
    }
  }
  const outcome = exchangeOutcome(progress, reason);
  if (session.workspace.sheet === 'trade') stageFeedback(outcome);
  else toast(outcome);
}

// Both transports ACK before broadcasting. Reconnect may replay an ACK after
// its snapshot. In either order, settle once and never paint an ACK-only frame.
function settleSubmission(revision) {
  if (!submissionSettled(pendingSubmission, revision)) return;
  const {actionType, batch} = pendingSubmission;
  clearSubmission();
  if (batch) {
    const progress = {...batch, done:batch.done + 1};
    const reason = batch.interrupted || tradeRestriction(state) ||
      (state.turnNo !== batch.turnNo || session.workspace.sheet !== 'trade' ? '回合或面板已变化' : '');
    if (!reason && progress.done < progress.total) return submitExchange(progress, false);
    finishBank(progress, reason);
    return;
  }
  if (['buildRoad','buildCity','buildSettlement','buyDevelopment','playDevelopment'].includes(actionType)) {
    clearBuildPrompt();
    if (session.workspace.kind === 'placing' || session.workspace.sheet === 'development') session = dismissWorkspace(session);
  }
  if (actionType === 'offerTrade') {
    updateTrade({composing:false});
    clearBundleDraft('give'); clearBundleDraft('want');
  }
  if (actionType === 'counterTrade') {
    updateTrade({counterOfferId:''});
    clearBundleDraft('counter-give'); clearBundleDraft('counter-want');
    stageFeedback('已发送还价');
  }
  if (actionType === 'discard') clearBundleDraft('discard');
  if (actionType === 'playDevelopment') clearBundleDraft('plenty');
}

async function send(action, {batch = null, paint = true} = {}) {
  const current = connection;
  if (!current || !canSubmit(['resume','leave','close','transferHost'].includes(action.type))) return false;
  $('#stage-feedback').textContent = '';
  const submission = pendingSubmission = {
    actionType:action.type, sentRevision:current.revision, acked:false, label:'提交中…', batch,
  };
  if (paint) render();
  try {
    await current.action(action);
  } catch (error) {
    if (current !== connection || submission !== pendingSubmission) return false;
    clearSubmission();
    if (batch) finishBank(batch, error.message);
    else stageFeedback(error.message);
    if (batch || action.type.includes('Trade')) current.sync();
    render();
    return false;
  }
  if (current !== connection || submission !== pendingSubmission) return false;
  submission.acked = true;
  if (submissionSettled(submission, current.revision)) {
    settleSubmission(current.revision);
    if (!['leave','close'].includes(action.type)) render();
  } else {
    submissionTimer = setTimeout(() => {
      if (pendingSubmission !== submission) return;
      current.sync();
      submissionTimer = setTimeout(() => {
        if (pendingSubmission !== submission) return;
        clearSubmission();
        const reason = '操作已确认，棋盘同步超时，请核对最新状态';
        if (batch) finishBank({...batch, done:batch.done + 1}, reason);
        else stageFeedback(reason);
        render();
      }, 2500);
    }, 2500);
  }
  return true;
}

function setBankDraft({give,want}){
  inputDrafts.set('bank-give',give);
  inputDrafts.set('bank-want',want);
  inputDrafts.set('bank-count','1');
}

function submitExchange(batch, paint) {
  const {done, total, give, want} = batch;
  updateTrade({bankProgress:{done, total, give, want}});
  void send({type:'bankTrade', give, want}, {batch, paint});
}

function exchangeBank(){
  if(!canSubmit()||!state?.board||tradeRestriction(state)||session.workspace.sheet!=='trade')return;
  const give=inputDrafts.get('bank-give')||'wood',want=inputDrafts.get('bank-want')||'ore';
  if(give===want||!RESOURCES.includes(give)||!RESOURCES.includes(want))return;
  const ratio=tradeRatio(state,state.me,give);
  const maxRepeats=Math.min(Math.floor(mine().hand[give]/ratio),state.bank[want]);
  const total=Math.min(maxRepeats,Math.max(1,Math.floor(Number(inputDrafts.get('bank-count'))||1)));
  if(total)submitExchange({done:0,total,give,want,turnNo:state.turnNo}, true);
}
function setSoundEnabled(enabled){
  soundEnabled=enabled;
  storage.set('sound',soundEnabled);
  if(soundEnabled)soundPlayer.unlock();
  render();
}
function clearTurnPulse(){
  clearTimeout(turnPulseTimer);
  turnPulse=false;
}
function receiveAudioCues(next){
  const cues=evaluateAudioCues(audioSnapshot,next,{
    ...audioKeys,roomKey:code,connected:status==='connected',hidden:document.hidden,soundEnabled,
  });
  audioSnapshot=next;
  const {lastTurnKey,lastDiceKey,lastBuildKey}=cues;
  audioKeys={lastTurnKey,lastDiceKey,lastBuildKey};
  if(cues.turn)soundPlayer.playTurn();
  if(cues.dice)soundPlayer.playDice();
  if(cues.place)soundPlayer.playPlace();
  if(cues.pulse){
    clearTurnPulse();
    turnPulse=true;
    turnPulseTimer=setTimeout(()=>{clearTurnPulse();renderUI(uiModel());},900);
  }else if(!isPlayableTurn(next))clearTurnPulse();
}
function resetRoomCues(){
  audioSnapshot=null;
  audioKeys={};
  clearTurnPulse();
  clearHandGains();
  clearGameFeel();
  seenRollKey='';
  clearSubmission();
  session = newStageSession();
  stageMenuOpen = chatOpen = buildMenuOpen = false;
  endOfferId = '';
  clearBuildPrompt();
  panelScroll.clear();
  clearTimeout(copiedTimer);
  codeCopied=false;
  copyAttempt++;
  $('#copy-dialog').close();
  manualCopy=null;
}
async function copyRoomValue(title,value,message,from){
  if(!code)return;
  const attempt=++copyAttempt;
  try{
    await navigator.clipboard.writeText(value);
    if(attempt!==copyAttempt)return;
    if(from.dataset.action==='copyRoomCode'){
      clearTimeout(copiedTimer);
      codeCopied=true;
      copiedTimer=setTimeout(()=>{codeCopied=false;renderUI(uiModel());},2000);
      renderUI(uiModel());
    }
    toast(message);
  }catch{
    if(attempt!==copyAttempt)return;
    manualCopy={title,description:'无法访问剪贴板，请手动复制下方内容。',value};
    renderUI(uiModel());
    $('#copy-dialog').showModal(from);
    const input=$('#copy-manual-value');
    input.focus();
    input.select();
  }
}
function closeEntryDialogs(){
  for(const id of ['create','join','practice'])$(`#${id}-dialog`).close();
}
function requireNickname(){
  const name=entryNickname();
  if(name)return name;
  $('#join-dialog').close();
  toast('先给自己起个昵称。');
  $('#nickname')?.focus({preventScroll:true});
  return '';
}
function syncNicknameDraft(value){
  for(const selector of ['#nickname','#join-nickname']){
    const input=$(selector);
    if(input&&input.value!==value)input.value=value;
  }
}
function openJoin(prefill,trigger){
  if(prefill)$('#join-code').value=displayCode(prefill);
  const nickname=$('#join-nickname');
  if(!DOMESTIC)syncNicknameDraft($('#nickname').value);
  saveDrafts();
  $('#join-feedback').textContent='';
  $('#join-dialog').showModal(trigger);
  if(!DOMESTIC&&!nickname.value.trim())nickname.focus();
}
function connect(room,token,name){
  if(!canEnterRoom())return;
  try {room=readRoom(room,backendId);}catch(error){return toast(error.message);}
  showcaseInterrupted=false;savedBoardViews.clear();toastQueue.clear();
  connection?.close();resetRoomCues();clearActionFeedback();feedbackEpoch='';followPaused=false;cameraMoved=false;
  code=room;state=null;seenChatIds=new Set();chatBusy=false;status='connecting';
  renameBusy=false;renameError='';
  closeEntryDialogs();
  terminalMessage='';if(!DOMESTIC)storage.set('name',name);replaceViewURL(invitationURL(location.origin,code,backendId));
  connection=new Connection(code,token,name,(next,revision)=>{
    const old=state;
    receivedAt=Date.now();
    if(next.room?.closed)return terminal({type:'closed',message:next.room.closeReason||'房间已关闭。'});
    if(!DOMESTIC&&!old)for(const chat of next.chat)seenChatIds.add(chat.id);
    if(DOMESTIC){
      next.chat=[];
      const me=next.players.find(p=>p.id===next.me);
      selectedNickname=NICKNAMES.find(n=>n.id===me?.nicknameId)||selectedNickname;
      storage.set('nicknameId',selectedNickname.id);
    }
    state=next;
    storage.set('last',{code,token,...(DOMESTIC?{nicknameId:selectedNickname.id}:{name:mine()?.name??name})});
    storage.set(`token:${code}`,token);
    if(old?.turnNo!==next.turnNo||old?.turn!==next.turn||old?.phase!==next.phase){
      clearBuildPrompt();
      buildMenuOpen=false;
      endOfferId='';
      clearBundleDraft('discard');
      if(old?.turnNo!==next.turnNo){clearHandGains();clearDiceMotion();}
    }
    if(next.room?.paused){
      clearGameFeel();
      clearBuildPrompt();
      buildMenuOpen=false;
      endOfferId='';
    }
    if(old?.offer?.id!==next.offer?.id)endOfferId='';
    const previous = session.workspace;
    session = reconcileWorkspace(session, old, next, {domestic:DOMESTIC});
    if (previous.sheet !== session.workspace.sheet || previous.taskKey !== session.workspace.taskKey) {
      $('#stage-feedback').textContent='';
    }
    if (session.notice) toast(session.notice);
    settleSubmission(revision);
    receiveHandGains(old,next);
    receiveAudioCues(next);
    const restoredView=!old&&restoreBoardView();
    const liveEvents=receiveActionFeedback(next);
    const playGameFeel=prepareLiveGameFeel(old,next,liveEvents);
    render({restoredView});
    if(old&&autoFollow&&!followPaused&&myTurn()&&['setup-settlement','robber'].includes(next.phase)&&(old.phase!==next.phase||old.turn!==next.turn)){
      board?.reset?.();
    }
    queueActionFeedback(liveEvents);
    playGameFeel?.();
  },(s,meta)=>{
    status=s;
    if(s!=='connected'){
      if(pendingSubmission?.batch)pendingSubmission.batch.interrupted='连接中断';
      audioSnapshot=null;
      clearTurnPulse();
      clearGameFeel();
      feedbackCursor.consume(state,{connected:false,roomKey:code});
      clearActionFeedback();
    }
    if(!meta?.withState)render();
  },stageFeedback,terminal);
}
async function create(practice=false){
  if(!canEnterRoom())return;
  const name=requireNickname();if(!name)return;
  const prefix=practice?'practice':'create',turnSeconds=readTurnSeconds(prefix),playerCount=practice?readCount(prefix):undefined,visibility=$('#create-visibility')?.value||'public',options=readOptions(prefix);
  if(practice&&!playerCount)return toast('请选择练习人数。');
  creating=true;render();const token=newId();
  try{const response=await fetch('/api/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({... (DOMESTIC?{nicknameId:name}:{name}),token,practice,turnSeconds,playerCount,visibility:practice?'private':visibility,options})});const data=await response.json();if(!response.ok)throw new Error(data.error);connect(data.code,token,name);}catch(error){if(practice)$('#practice-feedback').textContent=error.message;else toast(error.message);}finally{creating=false;render();}
}
function join(){
  if(!canEnterRoom())return;
  const feedback=$('#join-feedback');
  feedback.textContent='';
  let room;
  try{room=readRoom($('#join-code').value,backendId);}
  catch(error){feedback.textContent=error.message;$('#join-code').focus();return;}
  if(DOMESTIC){
    const name=requireNickname();
    if(name)connect(room,storage.get(`token:${room}`)||newId(),name);
    return;
  }
  const joinName=$('#join-nickname').value.trim();
  if(!joinName){
    feedback.textContent='请先填写你的昵称。';
    $('#join-nickname').focus();
    return;
  }
  syncNicknameDraft(joinName);
  saveDrafts();
  connect(room,storage.get(`token:${room}`)||newId(),joinName);
}
const statusText=()=>({idle:'',connecting:'正在连接',connected:'已连接',reconnecting:'正在重连',failed:'连接失败',replaced:'座位已在其他页面打开'})[status];
const isHost=()=>state?.me===(state?.room?.hostId||state?.players[0]?.id);
const readTurnSeconds=prefix=>Number($(`#${prefix}-turn-seconds`).value);
const readCount=prefix=>Number(document.querySelector(`input[name="${prefix}-count"]:checked`)?.value);
const readOptions=prefix=>({...Object.fromEntries(variantOptions.map(v=>[v.key,Boolean($(`#${prefix}-${v.key}`)?.checked)])),...(prefix==='practice'?{playerExpansion:expansionForCount(readCount(prefix))}:{})});
renderUI(uiModel());
function updateRuleSummaries(){
  for(const prefix of ['create','room','practice']){
    const el=$(`#${prefix}-rule-summary`);if(!el)continue;
    const count=prefix==='practice'?readCount(prefix):prefix==='room'?state.players.length:0,options=readOptions(prefix),large=count>4;
    el.textContent=prefix==='create'?`3–6 人 · 自动匹配地图 · ${options.harbormaster?11:10} 分`:`${count} 人 · ${large?'大岛屿 · 配对建设':'基础版'} · ${options.harbormaster?11:10} 分${prefix==='room'&&count<3?' · 还需 '+(3-count)+' 人':''}`;
    const warning=$(`#${prefix}-compatibility`);warning.hidden=true;warning.textContent='';
    if(prefix==='room')$('#room-settings-form button[type="submit"]').disabled=!canSubmit();
    if(prefix==='practice'){
      $('#practice-seats span:last-child b').textContent=String(count-1);practiceCount=count;
      $('#practice-start').disabled=creating||deploymentStatus!=='ready';
    }
  }
}
function openPractice(){
  if(!canEnterRoom())return;
  saveDrafts();practiceOptions=readOptions('create');practiceCount=readCount('practice')||4;
  render();
  for(const [id,value]of inputDrafts){const el=document.getElementById(id);if(el?.closest('#practice-dialog')){if(['checkbox','radio'].includes(el.type))el.checked=value;else el.value=value;}}
  $('#practice-feedback').textContent='';updateRuleSummaries();$('#practice-dialog').showModal();
}
async function refreshRooms(append=false){
  if(deploymentStatus!=='ready'||append&&(!roomList.nextCursor||roomList.moreStatus==='loading'))return;
  const request=++listRequest,cursor=append?roomList.nextCursor:null;
  if(append||roomList.status!=='loading'){
    roomList={...roomList,status:append?roomList.status:'loading',moreStatus:append?'loading':'idle',moreError:''};
    render();
  }
  try{
    const response=await fetch(`/api/rooms${cursor?'?cursor='+encodeURIComponent(cursor):''}`,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'服务器暂不可用。');
    if(!Array.isArray(result.rooms))throw new Error('列表响应不完整，请重试。');if(request!==listRequest)return;
    roomList={status:'ready',rooms:append?mergeRoomPages(roomList.rooms,result.rooms):result.rooms,error:'',nextCursor:typeof result.nextCursor==='string'?result.nextCursor:null,moreStatus:'idle',moreError:''};
  }catch(error){
    if(request!==listRequest)return;
    roomList=append?{...roomList,moreStatus:'error',moreError:error.message}:{status:'error',rooms:[],error:error.message,nextCursor:null,moreStatus:'idle',moreError:''};
  }
  render();
}
function formBundle(prefix){
  return Object.fromEntries(RESOURCES.map(r=>[r,Number(inputDrafts.get(`${prefix}-${r}`))||0]));
}
function quantityLimits(prefix){
  if(!state?.board)return null;
  if(prefix==='discard'&&state.phase==='discard'&&state.discards[state.me]){
    return {required:state.discards[state.me],limits:mine().hand};
  }
  if(prefix==='plenty'&&session.workspace.sheet==='development'&&mine().dev.some(c=>c.id===session.workspace.context.cardId&&c.type==='plenty')){
    return {required:2,limits:state.bank};
  }
  return null;
}
function normalizeQuantityDraft(prefix){
  const config=quantityLimits(prefix);
  if(!config)return;
  let remaining=config.required;
  for(const resource of RESOURCES){
    const key=`${prefix}-${resource}`;
    const value=Math.max(0,Math.min(remaining,config.limits[resource],Math.floor(Number(inputDrafts.get(key)))||0));
    inputDrafts.set(key,String(value));
    remaining-=value;
  }
}
function chatObstacleRects() {
  const bounds = $('#board').getBoundingClientRect();
  const rectangles = [
    ...collectHudObstacleRects(bounds, {includeSummary: true}),
    ...collectBoardObstacleRects(),
  ].map(({x, y, width, height}) => ({
    left: bounds.left + x, top: bounds.top + y,
    right: bounds.left + x + width, bottom: bounds.top + y + height,
  }));
  if (state?.board && board) {
    const points = state.board.vertices
      .map(v => board.projectFeedbackTarget({kind: 'vertex', id: v.id}))
      .filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (points.length) rectangles.push({
      left: bounds.left + Math.min(...points.map(p => p.x)) - 30,
      right: bounds.left + Math.max(...points.map(p => p.x)) + 30,
      top: bounds.top + Math.min(...points.map(p => p.y)) - 30,
      bottom: bounds.top + Math.max(...points.map(p => p.y)) + 30,
    });
  }
  return rectangles;
}
function unreadChat(){return DOMESTIC?0:state?.chat.filter(c=>!seenChatIds.has(c.id)).length||0;}
function chatTrigger(){
  return DOMESTIC ? null : resolveChatTrigger($('#stage-chat-toggle'));
}
function openChat(){
  if(DOMESTIC||!state||stagePanel()||document.querySelector('dialog[open]'))return;
  stageMenuOpen=false;
  chatOpen=true;
  render();
  $('#chat-input')?.focus({preventScroll:true});
}
function closeChat(restoreFocus=false){
  if(!chatOpen)return;
  chatOpen=false;
  render();
  if(restoreFocus)chatTrigger()?.focus({preventScroll:true});
}
function restoreDrafts(){
  try{
    const saved=JSON.parse(sessionStorage.getItem(`catan:drafts:${draftScope}`)||'[]');
    for(const [id,value]of saved)if(typeof id==='string'&&['string','boolean'].includes(typeof value))inputDrafts.set(id,value);
  }catch{}
  if(!DOMESTIC && inputDrafts.has('chat-message')){
    if(!inputDrafts.has('chat-input'))inputDrafts.set('chat-input',inputDrafts.get('chat-message'));
    inputDrafts.delete('chat-message');
  }
  if(!DOMESTIC&&draftScope==='home'){
    const name=inputDrafts.get('nickname')??inputDrafts.get('join-nickname');
    if(typeof name==='string'){
      inputDrafts.set('nickname',name);
      inputDrafts.set('join-nickname',name);
    }
  }
}
function applyDrafts(activeElement){
  for(const [id,value] of inputDrafts){
    const el=document.getElementById(id);
    if(el?.matches('input,select,textarea')&&el!==activeElement){
      if(['checkbox','radio'].includes(el.type))el.checked=value;
      else el.value=value;
    }
  }
}
function saveDrafts(){const selector=draftScope==='home'?'#home-dock [data-persist],#create-form [data-persist],#join-form [data-persist],#practice-form [data-persist]':'#left-panel [data-persist],#stage-dialog-content [data-persist]'+(DOMESTIC?'':',#room-chat [data-persist]');for(const el of document.querySelectorAll(selector))inputDrafts.set(el.id,['checkbox','radio'].includes(el.type)?el.checked:el.value);try{sessionStorage.setItem(`catan:drafts:${draftScope}`,JSON.stringify([...inputDrafts]));}catch{}}
function openStagePanel(sheet, context) {
  if (session.workspace.kind === 'mandatoryTask' || pendingSubmission?.batch) return;
  session = reconcileWorkspace({...session, workspace:stageSheet(sheet, context)}, state, state, {domestic:DOMESTIC});
  $('#stage-feedback').textContent = '';
  render();
}
function closeStagePanel() {
  if (pendingSubmission?.batch) return;
  session = dismissWorkspace(session);
  $('#stage-feedback').textContent = '';
  render();
}
function uiModel(){
  const last=storage.get('last');
  return {
    state, domestic:DOMESTIC, backendId, deploymentStatus, code, publicCode:displayCode(code),
    status, statusText:statusText(), busy:creating || Boolean(pendingSubmission),
    ...projectStage({state, workspace:session.workspace, status, pendingSubmission}),
    stageMenuOpen, isHost:isHost(), myTurn:Boolean(myTurn()), buildMenuOpen, confirmingDev,
    confirmingEnd:Boolean(endOfferId && state?.offer?.id === endOfferId), shortageBuild,
    cameraMoved, isPanning, modelStatus, draft:inputDrafts, handGains, diceMotion, flat,
    soundEnabled, codeCopied, turnPulse, manualCopy, graphicsQuality:graphicsQuality.value,
    qualityHint, autoFollow, followPaused, reducedMotion:reducedMotion(), unreadChat:unreadChat(),
    chatOpen, chatBusy, renameBusy, renameError, entryError, terminalMessage, nickname:selectedNickname,
    name:storage.get('name')||'', invite, last:last?{code:last.code}:null,
    returnableRooms:roomList.rooms.filter(r=>storage.get(`token:${r.code}`)).map(r=>r.code),
    lobbyURL:gameLobbyURL(backendId), roomList, receivedAt, reportInfo, reportContext,
    confirmation:confirmationCopy, practiceOptions, practiceCount,
  };
}
function syncStage(previousPanel,previousScroll){
  const dialog=$('#stage-dialog'),scroller=$('#stage-dialog-content');
  const w=session.workspace, key=w.sheet || w.taskKey || '';
  dialog.classList.toggle('commerce-dialog',w.sheet==='trade');
  if(previousPanel && previousPanel!==key)panelScroll.set(previousPanel,previousScroll);
  scroller.dataset.panel=key;
  scroller.scrollTop=previousPanel===key?previousScroll:panelScroll.get(key)||0;
  if(!state||!stagePanel()){dialog.close();return;}
  if(document.querySelector('dialog[open]:not(#stage-dialog)'))return;
  const opening=!dialog.open;
  if(opening)dialog.showModal(w.sheet==='rename'?$('#stage-menu-toggle'):undefined);
  if(opening||previousPanel!==key){
    if(!DOMESTIC&&w.sheet==='rename'){
      const input=$('#rename-input');
      input?.focus({preventScroll:true});input?.select();
    }else if(w.sheet==='players'&&w.context.focusPlayerId){
      scroller.querySelector('.is-focused')?.scrollIntoView?.({block:'nearest'});
    }else if(w.kind==='mandatoryTask'){
      $('#decision-panel')?.focus({preventScroll:true});
    }
  }
}
const chatFollowsTail=log=>!log||log.scrollHeight-log.clientHeight-log.scrollTop<32;
function render({restoredView}={}){
  const oldChat=DOMESTIC?null:$('#chat-messages'),chatScroll=oldChat?.scrollTop||0,followChat=chatFollowsTail(oldChat);
  const detailsState=new Map([...document.querySelectorAll('details[id]')].map(el=>[el.id,el.open]));
  const nextScope=state?.me&&code?`${backendId}:${code}:${state.me}`:'home';
  if(nextScope!==draftScope){saveDrafts();inputDrafts.clear();draftScope=nextScope;restoreDrafts();$('#stage-dialog-content').dataset.panel='';}else saveDrafts();
  const activeElement=document.activeElement,active=activeElement?.id,start=activeElement?.selectionStart;
  if(state?.board){
    if(session.workspace.sheet==='trade')normalizeTradeDraft(state,inputDrafts);
    normalizeQuantityDraft('discard');normalizeQuantityDraft('plenty');
    if(confirmingDev&&!buildAvailability(state,'development').can)confirmingDev=false;
  }
  const previousPanel=$('#stage-dialog-content').dataset.panel,previousScroll=$('#stage-dialog-content').scrollTop;
  if(stagePanel()){stageMenuOpen=false;chatOpen=false;}
  if(chatOpen)for(const chat of state.chat)seenChatIds.add(chat.id);
  document.body.classList.toggle('at-table',Boolean(state));
  document.body.classList.toggle('domestic-site',DOMESTIC);
  document.body.classList.toggle('at-home',!state);
  document.body.classList.toggle('reduced-action-motion',reducedMotion());
  document.body.dataset.gameTheme='catan';
  renderUI(uiModel());
  if($('#auto-follow'))$('#auto-follow').checked=autoFollow&&!followPaused;
  syncStage(previousPanel,previousScroll);
  applyDrafts(activeElement);
  updateRuleSummaries();
  for(const [id,open] of detailsState){const el=document.getElementById(id);if(el)el.open=open;}
  if(active){const el=document.getElementById(active);if(el?.matches('input,select,textarea')&&el!==activeElement){el.focus({preventScroll:true});if(start!=null && ['text','search'].includes(el.type))try{el.setSelectionRange(start,start);}catch{}}}
  // Measure the new HUD before the first island fit, including reduced-motion
  // sessions whose later notice padding must preserve their settled camera.
  syncViewport();board?.set(sceneState(),mode());
  if(cameraBlocked()){feedbackCanFollow=false;board?.cancelFocus?.();}
  syncToastQueue();feedbackQueue.pause(feedbackBlocked());updateAmbient({skipRender:true});paintActionFeedback();
  for(const el of document.querySelectorAll('.activity-log'))el.scrollTop=el.scrollHeight;
  if(stagePanel()==='log'){const scroller=$('#stage-dialog-content');if(scroller&&(previousPanel!=='log'||scroller.scrollHeight-scroller.clientHeight-previousScroll<48))scroller.scrollTop=scroller.scrollHeight;}
  if(!DOMESTIC&&$('#chat-messages'))$('#chat-messages').scrollTop=followChat?$('#chat-messages').scrollHeight:chatScroll;
  bindForms();
  document.querySelector('[data-action="confirmRoomDialog"]').disabled=confirmation?.type==='safeReturn'
    ? Boolean(pendingSubmission) : !canSubmit(['leaveRoom','close','chooseTransfer','transferHost'].includes(confirmation?.type));
  syncViewport();
  if(restoredView)board?.importView?.(restoredView);
  chatPreview?.update(state,{connected:status==='connected',room:code,open:feedbackBlocked()});
  if(Boolean(oldChat)!==chatOpen)syncOverlayHistory();
}
function updateAmbient({skipRender=false}={}){
  const home=!state&&!code;
  const paused=pageAway||document.hidden||Boolean(document.querySelector('dialog[open]'))||showcaseInterrupted;
  board?.setAmbient?.(home&&!paused,{reducedMotion:reducedMotion(),sceneEnabled:home&&!pageAway&&!document.hidden&&!document.querySelector('dialog[open]')});
  if(!skipRender)renderUI(uiModel());
}

function bindForms(){
  $('#practice-form').onsubmit=e=>{e.preventDefault();if(!creating)create(true);};
  if($('#room-settings-form'))$('#room-settings-form').onsubmit=e=>{e.preventDefault();const options=readOptions('room');send({type:'configure',turnSeconds:readTurnSeconds('room'),visibility:$('#room-visibility').value,options});};
  $('#create-form').onsubmit=e=>{e.preventDefault();if(!creating)create();};
  $('#join-form').onsubmit=e=>{e.preventDefault();if(!creating)join();};
  if($('#discard-form'))$('#discard-form').onsubmit=e=>{
    e.preventDefault();
    if(!e.currentTarget.querySelector('[type="submit"]').disabled)send({type:'discard',cards:formBundle('discard')});
  };
  if(!DOMESTIC&&$('#chat-form'))$('#chat-form').onsubmit=sendChat;
  const renameForm=!DOMESTIC&&$('#rename-form');
  if(renameForm){
    renameForm.onsubmit=submitRename;
    renameForm.onkeydown=event=>{
      if(event.key==='Enter'&&(event.isComposing||event.keyCode===229))event.preventDefault();
    };
  }
  if($('#development-form'))$('#development-form').onsubmit=e=>{
    e.preventDefault();
    if(!e.currentTarget.querySelector('[type="submit"]').disabled){
      send({type:'playDevelopment',cardId:session.workspace.context.cardId,cards:formBundle('plenty'),resource:$('#monopoly-resource')?.value});
    }
  };
}
installOutsideCostDismissal(document,dismissCost);
function setStageMenu(open, restoreFocus = false) {
  if (stageMenuOpen === open) return;
  stageMenuOpen = open;
  renderUI(uiModel());
  if (restoreFocus) $('#stage-menu-toggle')?.focus({preventScroll: true});
  positionActionFeedback();
  chatPreview?.position();
}
const stageMenuItems = () => [...document.querySelectorAll('#stage-menu button:not(:disabled)')];
document.addEventListener('keydown',event=>{
  if (event.key === 'Escape') {
    if (event.isComposing) return;
    if (stageMenuOpen) {
      event.preventDefault();
      setStageMenu(false, true);
    } else if (!document.querySelector('dialog[open]')) {
      if (chatOpen) {
        event.preventDefault();
        closeChat(true);
      } else dismissCost();
    }
    return;
  }
  if (event.key.toLowerCase() === 'p' && state && !event.repeat && !event.ctrlKey && !event.metaKey &&
      !event.altKey && !event.target.closest('input,textarea,select,[contenteditable="true"]')) {
    const openDialog = document.querySelector('dialog[open]');
    if (openDialog?.id === 'stage-dialog' && stagePanel() === 'players' && document.querySelectorAll('dialog[open]').length === 1) {
      event.preventDefault();
      closeStagePanel();
    } else if (!openDialog && !event.target.closest('dialog')) {
      event.preventDefault();
      openStagePanel('players');
    }
    return;
  }
  if (!event.target.closest('#stage-menu, #stage-menu-toggle') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  if (!stageMenuOpen && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  if(chatOpen)closeChat();
  setStageMenu(true);
  const items = stageMenuItems(), current = items.indexOf(document.activeElement);
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
    event.key === 'ArrowDown' ? (current + 1) % items.length : (current <= 0 ? items.length - 1 : current - 1);
  items[index]?.focus();
});
if(!DOMESTIC)document.addEventListener('pointerdown',event=>{
  if(!chatOpen||$('#report-dialog')?.open)return;
  if(!event.target.closest('#room-chat, #stage-chat-toggle'))closeChat();
},true);
document.addEventListener('click', event => {
  if (stageMenuOpen && !event.target.closest('.stage-utilities')) setStageMenu(false);
}, true);
document.addEventListener('click',async e=>{
  const nav=e.target.closest('a[data-lobby-link],a[data-home-link]');if(nav&&code){e.preventDefault();openSafeReturn(nav.hasAttribute('data-lobby-link')?'lobby':'home');return;}
  const b=e.target.closest('button');
  if(!b||b.disabled)return;
  if (stageMenuOpen && b.closest('#stage-menu') && b.dataset.action !== 'copyRoomCode') setStageMenu(false, true);
  if(b.dataset.build){
    if(!canSubmit()||!myTurn()||state.phase!=='action'||!buildMenuOpen)return;
    const kind=b.dataset.build;
    const info=buildAvailability(state,kind);
    const alreadyOpen=shortageBuild===kind||(confirmingDev&&kind==='development');
    clearBuildPrompt();
    if(alreadyOpen)return render();
    if(info.status==='shortage')shortageBuild=kind;
    else if(info.can){
      if(kind==='development')confirmingDev=true;
      else {
        session.workspace={kind:'placing',buildKind:kind};
        buildMenuOpen=false;
      }
    }else toast(info.reason);
    return render();
  }
  if (b.dataset.tradeView) {
    if (!canSubmit() || state.pairStep==='secondary') return;
    updateTrade({tab:b.dataset.tradeView, confirmAcceptOfferId:'', confirmAcceptCounterId:''});
    return render();
  }
  if (b.dataset.rateResource) {
    if (!canSubmit()) return;
    setBankDraft(bankDraftFromPort(state, b.dataset.rateResource));
    return render();
  }
  if((b.dataset.bankSide || b.dataset.bankCount || b.dataset.side) && !canSubmit())return;
  if(b.dataset.bankSide){
    inputDrafts.set('bank-'+b.dataset.bankSide,b.dataset.resource);
    inputDrafts.set('bank-count','1');
    return render();
  }
  if(b.dataset.bankCount){inputDrafts.set('bank-count',b.dataset.bankCount);return render();}
  if(b.dataset.qtyPrefix){
    const prefix=b.dataset.qtyPrefix,resource=b.dataset.resource;
    const config=quantityLimits(prefix);
    if(!canSubmit()||!config||!RESOURCES.includes(resource))return;
    const bundle=formBundle(prefix);
    const max=Math.min(config.limits[resource],config.required-total(bundle)+bundle[resource]);
    const value=Math.max(0,Math.min(max,bundle[resource]+Number(b.dataset.delta)));
    inputDrafts.set(`${prefix}-${resource}`,String(value));
    return render();
  }
  if(b.dataset.side){const prefix=b.dataset.draftPrefix||'',side=b.dataset.side,r=b.dataset.resource,key=prefix+side+'-'+r,other=prefix+(side==='give'?'want':'give')+'-'+r,max=side==='give'?mine().hand[r]:state.profile?.resourceCount||19;
    if(Number(b.dataset.delta)>0&&Number(inputDrafts.get(other)))return;
    inputDrafts.set(key,String(Math.max(0,Math.min(max,(Number(inputDrafts.get(key))||0)+Number(b.dataset.delta)))));saveDrafts();return render();}
  if(b.dataset.listRoom){
    const room=b.dataset.listRoom;
    if(!DOMESTIC&&!entryNickname())return openJoin(room,b);
    $('#join-code').value=displayCode(room);
    saveDrafts();
    const name=requireNickname();
    if(name)connect(room,storage.get(`token:${room}`)||newId(),name);
    return;
  }
  if(b.dataset.kick)return openConfirmation({type:'kick',playerId:b.dataset.kick},'移出玩家',`将 ${state.players.find(p=>p.id===b.dataset.kick)?.name||'该玩家'} 移出等待房间？对方席位及原身份将失效。`,'确认移出');
  if(b.dataset.transfer)return openConfirmation({type:'transferHost',playerId:b.dataset.transfer},'转交房主',`将房主权限交给 ${state.players.find(p=>p.id===b.dataset.transfer)?.name||'该玩家'}？你的座位保留，解散与房间设置权限会立即转移。`,'确认转交');
  if(b.dataset.removeBot)return send({type:'removeBot',playerId:b.dataset.removeBot});
  if(b.dataset.victim){
    if(!canSubmit()||session.workspace.taskKind!=='steal'||!state.legal.victims.includes(b.dataset.victim))return;
    session.workspace={...session.workspace,selectedVictimId:b.dataset.victim};
    return render();
  }
  if(b.dataset.card){
    if(!canSubmit())return;
    if(inputDrafts.get('plenty-card')!==b.dataset.card)clearBundleDraft('plenty');
    inputDrafts.set('plenty-card',b.dataset.card);
    return openStagePanel('development',{cardId:b.dataset.card});
  }
  const action=b.dataset.action;
  if(action==='toggleStageMenu'){
    if(chatOpen)closeChat();
    setStageMenu(!stageMenuOpen);
    if(stageMenuOpen&&e.detail===0)stageMenuItems()[0]?.focus();
    return;
  }
  if(action==='newNickname'&&DOMESTIC&&!code){selectedNickname=randomNickname(selectedNickname.id);storage.set('nicknameId',selectedNickname.id);return render();}
  if(action==='openJoin')return openJoin('',b);
  if(['openCreate','homePractice'].includes(action)){
    if(!requireNickname())return;
    if(action==='homePractice')return openPractice();
    return $('#create-dialog').showModal();
  }
  if(action==='closeCreate')return $('#create-dialog').close();
  if(action==='closeJoin')return $('#join-dialog').close();
  if(action==='closeCopy')return $('#copy-dialog').close();
  if(action==='toggleSound')return setSoundEnabled(!soundEnabled);
  if(action==='report')return openReport();
  if(!DOMESTIC&&action==='openReport'){
    const message=state?.chat.find(message=>message.id===b.dataset.reportMessage);
    if(message)return openReport(message);
    return;
  }
  if(action==='closeReport')return $('#report-dialog').close();
  if(action==='focusTask'){
    if(!canSubmit() || !requiredTask(state))return;
    session=reconcileWorkspace(session,state,state,{domestic:DOMESTIC,reopenTask:true});
    return render();
  }
  if(action==='confirmSteal'){
    const victim=session.workspace.selectedVictimId;
    if(session.workspace.taskKind==='steal' && state.legal.victims.includes(victim))return send({type:'steal',victim});
    return;
  }
  if(action==='openPlayerDetail')return openStagePanel('players',{focusPlayerId:b.dataset.player});
  if(action==='resumeFollow'){
    followPaused=false;
    saveBoardView();
    return render();
  }
  if(!DOMESTIC && action==='openChat')return chatOpen ? closeChat(true) : openChat();
  if(!DOMESTIC&&action==='closeChat')return closeChat(true);
  if(action==='openRename'&&!DOMESTIC&&state?.phase!=='lobby'&&state?.renameRemaining===1){
    const me=mine();
    if(me&&!me.bot){renameError='';return openStagePanel('rename');}
  }
  const stageActions={openPlayers:'players',openLog:'log',openSettings:'settings',openHand:'hand',openResult:'result'};
  if(stageActions[action])return openStagePanel(stageActions[action]);
  if(action==='closeStagePanel')return closeStagePanel();
  if(action==='openQuality')return $('#quality-dialog').showModal();
  if(action==='closeQuality')return $('#quality-dialog').close();
  if(action==='lowerQuality')return lowerGraphicsQuality();
  if(action==='keepQuality'){graphicsQuality.keep();return dismissQualitySuggestion();}
  if(action==='dismissQualityHint')return dismissQualitySuggestion();
  if(action==='overview'||action==='reset')return resetCamera();
  if(action==='retryModels')return board?.retryModels?.();
  if(action==='handLimitInfo')return toast(`当前手牌 ${total(mine().hand)} 张，超过 7 张若掷出 7 须弃半`);
  if(action==='toggleBuildMenu'){
    if(!canSubmit())return;
    endOfferId='';
    buildMenuOpen=!buildMenuOpen;
    if(!buildMenuOpen)clearBuildPrompt();
    return render();
  }
  if(action==='cancelBuildPrompt'){clearBuildPrompt();return render();}
  if(action==='ready')return send({type:'ready',ready:!mine().ready});
  if(action==='refreshRooms')return refreshRooms();
  if(action==='loadMoreRooms')return refreshRooms(true);
  if(action==='transferMenu')return openConfirmation({type:'chooseTransfer'},'转交房主','转交后你的座位保留，房主权限与房间离线保留期归新房主管理。','确认转交');
  if(action==='pauseGame')return openConfirmation({type:'pause'},'暂停对局',state.room?.practice?'暂停后电脑和对局操作停止，原局面保留。练习房离线后仍保留 10 分钟。':'暂停后电脑和对局操作停止。本次暂停首次离线起固定保留最多 4 小时，短暂重连不延长期限。','确认暂停');
  if(action==='resolveDisconnected' && isHost() && state?.room?.disconnectIntervention?.length)
    return send({type:'resolveDisconnected'});
  if(action==='resumeGame')return send({type:'resume'});
  if(action==='dissolve')return openConfirmation({type:'close'},'解散房间','解散会结束所有成员的房间，旧邀请、存档与重连都不能恢复。此操作与暂离不同。','确认解散');
  if(action==='cancelRoomDialog'){confirmation=null;$('#room-dialog').close();return render();}
  if(action==='confirmRoomDialog')return confirmRoomDialog();
  if(['start','addBot','roll','cancelTrade','rematch'].includes(action))return send({type:action});
  if(action==='endTurn'){
    if(!canSubmit())return;
    if(state.offer?.from!==state.me)return send({type:'endTurn'});
    endOfferId=state.offer.id;
    buildMenuOpen=false;
    clearBuildPrompt();
    return render();
  }
  if(action==='cancelEndTurn'){endOfferId='';return render();}
  if(action==='confirmEndTurn'){
    if(endOfferId && endOfferId===state.offer?.id)return send({type:'endTurn'});
    return;
  }
  if(action==='acceptTrade'||action==='acceptCounterTrade'){
    const {offerId,counterId}=b.dataset;
    if(!canSubmit()||!offerId||offerId!==state.offer?.id)return;
    updateTrade({confirmAcceptOfferId:offerId,confirmAcceptCounterId:counterId||''});
    return render();
  }
  if(action==='cancelAcceptTrade'){
    updateTrade({confirmAcceptOfferId:'',confirmAcceptCounterId:''});
    return render();
  }
  if(action==='confirmAcceptTrade'){
    const {confirmAcceptOfferId:offerId,confirmAcceptCounterId:counterId}=session.workspace.context||{};
    if(!offerId || offerId!==state.offer?.id || offerId!==b.dataset.offerId || counterId!==(b.dataset.counterId||''))return;
    if(counterId){
      if(state.offer.counters?.some(c=>c.id===counterId))return send({type:'acceptCounterTrade',offerId,counterId});
      return;
    }
    if(state.offer.from!==state.me)return send({type:'acceptTrade',offerId});
    return;
  }
  if(action==='declineTrade')return send({type:'declineTrade',offerId:b.dataset.offerId});
  if(action==='declineCounter')return send({type:'declineTrade',offerId:b.dataset.offerId,counterId:b.dataset.counterId});
  if(action==='startCounter'){
    const offer=state?.offer;if(!offer||offer.from===state.me)return;
    updateTrade({counterOfferId:offer.id,confirmAcceptOfferId:'',confirmAcceptCounterId:''});
    const existing=(offer.counters||[]).find(c=>c.from===state.me);
    const baseGive=existing?existing.give:offer.want,baseWant=existing?existing.want:offer.give;
    for(const r of RESOURCES){
      const g=Math.min(mine().hand[r],Number(baseGive?.[r])||0);
      const w=g?0:(Number(baseWant?.[r])||0);
      inputDrafts.set(`counter-give-${r}`,String(g));
      inputDrafts.set(`counter-want-${r}`,String(w));
    }
    return render();
  }
  if(action==='cancelCounter'){updateTrade({counterOfferId:''});return render();}
  if(action==='submitCounter'){
    const targetOfferId=b.dataset.offerId;
    if(!targetOfferId||targetOfferId!==state?.offer?.id){updateTrade({counterOfferId:''});stageFeedback('原报价已更新，请重新核对');return render();}
    return send({type:'counterTrade',offerId:targetOfferId,give:Object.fromEntries(RESOURCES.map(r=>[r,Math.min(mine().hand[r],Number(inputDrafts.get('counter-give-'+r))||0)])),want:Object.fromEntries(RESOURCES.map(r=>[r,Number(inputDrafts.get('counter-want-'+r))||0]))});
  }
  if(action==='startCompose'){
    const offer=state?.offer;
    if(!offer||offer.from!==state.me)return;
    for(const r of RESOURCES){
      inputDrafts.set(`give-${r}`,String(offer.give[r]||0));
      inputDrafts.set(`want-${r}`,String(offer.want[r]||0));
    }
    updateTrade({composing:true,confirmAcceptOfferId:'',confirmAcceptCounterId:''});
    return render();
  }
  if(action==='cancelCompose'){updateTrade({composing:false});return render();}
  if(action==='publishTrade')return send({type:'offerTrade',give:Object.fromEntries(RESOURCES.map(r=>[r,Math.min(mine().hand[r],Number(inputDrafts.get('give-'+r))||0)])),want:Object.fromEntries(RESOURCES.map(r=>[r,Number(inputDrafts.get('want-'+r))||0]))});
  if(action==='exchangeBank')return exchangeBank();
  if(action==='dismissBuildIntent'){updateTrade({pendingBuildIntent:''});return render();}
  if(action==='tradeForShortage'){
    if(!canSubmit())return;
    const pendingBuildIntent=b.dataset.buildKind;
    setBankDraft(bankDraftFromShortage(state,b.dataset.resource,COSTS[pendingBuildIntent]||{}));
    buildMenuOpen=false;clearBuildPrompt();
    return openStagePanel('trade',{tab:'bank',pendingBuildIntent});
  }
  if(action==='openPortTrade'||action==='openBank'){
    if(!canSubmit())return;
    setBankDraft(bankDraftFromPort(state,b.dataset.portResource));
    clearBuildPrompt();
    return openStagePanel('trade',{tab:'bank'});
  }
  if(action==='buyDevelopment')return send({type:'buyDevelopment'});
  if(action==='closeCost')return dismissCost();
  if(action==='rules'){saveDrafts();return $('#rules-dialog').showModal();}if(action==='closeRules'){ $('#rules-dialog').close();return render();}
  if(action==='closePractice')return $('#practice-dialog').close();
  if(action==='trade'){
    if(!canSubmit())return;
    clearBuildPrompt();
    if(state.pairStep==='secondary')setBankDraft(bankDraftFromPort(state));
    return openStagePanel('trade');
  }
  if(action==='closePanel')return closeStagePanel();
  if(action==='resume'){const last=storage.get('last');if(last)connect(last.code,last.token,DOMESTIC?(last.nicknameId||selectedNickname.id):last.name);return;}
  if(action==='home')return openSafeReturn('home');
  if(action==='leaveRoom')return openLeaveRoom();
  if(action==='copyRoomCode')return copyRoomValue('复制房间码',displayCode(code),'已复制房间码',b);
  if(action==='invite'&&code)return copyRoomValue('邀请朋友',invitationURL(location.origin,code,backendId),'已复制邀请链接',b);
  if(b.id==='flat-toggle'||action==='toggleFlat')switchRenderer(!flat);
});
function forgetIdentity(room){storage.set(`token:${room}`,null);if(storage.get('last')?.code===room)storage.set('last',null);}
function terminal(message){const current=code;resetRoomCues();forgetIdentity(current);terminalMessage=message.message||(message.type==='removed'?'你已被移出房间，原身份已失效。':'房间已关闭，旧链接不能恢复。');connection?.close();clearActionFeedback();toastQueue.clear();connection=null;state=null;code='';status='idle';invite='';replaceViewURL('/');$('#room-dialog').close();confirmation=null;render();refreshRooms();}
function exitView(destination){stageMenuOpen=false;saveBoardView();resetRoomCues();connection?.close();clearActionFeedback();toastQueue.clear();connection=null;state=null;code='';status='idle';invite='';replaceViewURL('/');if(destination==='lobby'){const target=gameLobbyURL(backendId);if(target){location.assign(target);return;}}render();refreshRooms();}
function openConfirmation(task,title,description,confirmText='确认'){confirmation=task;confirmationCopy={title,description,confirmText,chooseTransfer:task.type==='chooseTransfer'};render();$('#room-dialog').showModal();}
function roomDeparture(){
  return {lobby:state.phase==='lobby',host:isHost(),practice:state.room?.practice,paused:state.room?.paused};
}
function openSafeReturn(destination){
  if(!code)return exitView(destination);
  const task={type:'safeReturn',destination};
  if(destination==='lobby')return openConfirmation(task,'返回游戏大厅？',state?safeReturnDescription({...roomDeparture(),target:'游戏大厅'}):'取消连接并返回游戏大厅。','暂离并返回');
  const description=state?safeReturnDescription(roomDeparture()):'取消连接并返回首页。';
  openConfirmation(task,'返回首页',description,'暂离并返回');
}
function openLeaveRoom(){
  if(!state)return;
  const departure=roomDeparture();
  if(departure.lobby&&departure.host){
    const onlinePlayers=state.players.some(p=>p.id!==state.me&&!p.bot&&p.online);
    return stageFeedback(onlinePlayers?'请先转交房主，或使用「解散房间」。':'如需结束整间房，请使用「解散房间」。仅暂离请点左上返回按钮。');
  }
  openConfirmation({type:'leaveRoom',lobby:departure.lobby},'退出房间',leaveDescription(departure),departure.lobby?'确认退出':'暂离并返回');
}
async function confirmRoomDialog(){
  let task=confirmation;
  if(task?.type==='chooseTransfer')task={type:'transferHost',playerId:$('#transfer-choice')?.value};
  if(!task||pendingSubmission)return;
  $('#room-dialog').close();
  confirmation=null;
  if(task.type==='safeReturn')return exitView(task.destination);
  if(task.type==='leaveRoom'){
    if(task.lobby!==(state?.phase==='lobby'))return openLeaveRoom();
    const current=code,owner=connection;
    if(await send({type:'leave'}) && owner===connection){
      if(task.lobby)forgetIdentity(current);
      exitView('home');
    }
    return;
  }
  await send(task);
}
setInterval(()=>{const el=$('#room-retention'),room=state?.room;if(el&&Number.isFinite(room?.expiresAt)){const remaining=remainingTime(room.expiresAt,room.serverNow,receivedAt);el.textContent=`${room.practice?'练习房离线保留':room.retentionReason==='paused'?'本次暂停固定期限':'房主离线保留'} · 剩余 ${remaining}，到期后房间关闭并清理。`;}},1000);
function syncViewport(){
  const viewport=window.visualViewport;
  document.documentElement.style.setProperty('--visual-height',`${viewport?.height||innerHeight}px`);
  document.documentElement.style.setProperty('--visual-top',`${viewport?.offsetTop||0}px`);
  const hint=$('#quality-hint');
  if(qualityHint&&!layoutQualityHint()){
    qualityHint=false;
    clearTimeout(qualityHintTimer);
    qualityHintTimer=0;
    hint.hidden=true;
  }
  const hintBottom=hint&&!hint.hidden?hint.getBoundingClientRect().bottom+8:0;
  if(state){
    const table=$('#table'),bounds=$('#board').getBoundingClientRect(),css=getComputedStyle(table);
    const safe=Object.fromEntries(['top','right','bottom','left'].map(side=>[side,parseFloat(css.getPropertyValue(`padding-${side}`))||0]));
    const shortLandscape=shortLandscapeQuery.matches,portrait=portraitQuery.matches;
    const headerBottom=Math.max(visibleRect($('#turn-banner'))?.bottom||bounds.top,
      visibleRect($('.stage-primary'))?.bottom||bounds.top,visibleRect($('.stage-utilities'))?.bottom||bounds.top);
    table.style.setProperty('--orbit-top',`${headerBottom-bounds.top+13}px`);
    const orbitBottom=portrait&&!shortLandscape ? visibleRect($('#player-orbit'))?.bottom||0 : 0;
    table.style.setProperty('--summary-top',`${Math.max(headerBottom,orbitBottom)-bounds.top+8}px`);
    const boxes=hudElements(shortLandscape,portrait).flatMap(([selector,zone])=>{
      const rect=visibleRect($(selector));
      return rect?[{zone,rect:{left:rect.left-bounds.left,right:rect.right-bounds.left,top:rect.top-bounds.top,bottom:rect.bottom-bounds.top}}]:[];
    });
    board?.setViewportPadding?.(computeHudPadding(bounds.width,bounds.height,boxes,{
      shortLandscape:shortLandscapeQuery.matches,safe,margin:8,
      floor:{top:4,right:8,bottom:4,left:8},
    }),{preserveView:Boolean(actionFeedback)||isPanning});
  }else{
    const rect=selector=>{const el=$(selector);return el?.getClientRects().length&&getComputedStyle(el).display!=='none'?el.getBoundingClientRect():null;};
    const controls=rect('.board-controls'),header=rect('.topbar');
    const controlsAtTop=controls&&controls.top<innerHeight/2;
    const safeCSS=getComputedStyle($('#home-safe-area')),safe=Object.fromEntries(['top','right','bottom','left'].map(side=>[side,parseFloat(safeCSS.getPropertyValue(`padding-${side}`))||0]));
    const padding=homePadding(innerWidth,innerHeight,{header:controlsAtTop?{bottom:Math.max(header?.bottom||0,controls.bottom)}:header,brand:rect('.topbar-left'),nav:rect('.topbar nav'),welcome:rect('#home-welcome'),server:rect('.entry-server'),dock:rect('#home-dock'),controls:controlsAtTop?null:controls,safe,sideControls:matchMedia('(orientation:landscape) and (max-height:600px)').matches});
    if(hintBottom)padding.top=Math.max(padding.top,hintBottom);
    $('#board').dataset.homePadding=JSON.stringify(padding);board?.setViewportPadding?.(padding);
  }
  if(!DOMESTIC&&chatOpen){
    const log=$('#chat-messages'),follow=chatFollowsTail(log);
    anchorChatPanel($('#room-chat'),chatTrigger());
    if(log&&follow)log.scrollTop=log.scrollHeight;
  }
  positionActionFeedback();
  chatPreview?.position();
}
window.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('scroll',syncViewport);
document.addEventListener('focusin',()=>{if(cameraBlocked()){feedbackCanFollow=false;board?.cancelFocus?.();}paintActionFeedback();syncViewport();});document.addEventListener('focusout',()=>requestAnimationFrame(()=>{paintActionFeedback();syncViewport();}));
document.addEventListener('pointerdown',e=>{feedbackCanFollow=false;if(!e.target.closest('#board'))board?.cancelFocus?.();},true);
document.addEventListener('change',e=>{
  if(e.target.matches('[data-graphics-quality]'))chooseGraphicsQuality(e.target.value);
  if(e.target.closest('.count-options,.rules-options')){saveDrafts();updateRuleSummaries();}
  if(e.target.id==='auto-follow'){autoFollow=e.target.checked;followPaused=false;storage.set('auto-follow',autoFollow);board?.cancelFocus?.();render();}
  if(e.target.id==='reduce-motion'){motionPreference=e.target.checked;storage.set('reduce-motion',motionPreference);document.body.classList.toggle('reduced-action-motion',reducedMotion());if(reducedMotion())clearGameFeel({rerender:true});board?.cancelFocus?.();board?.setFeedback?.(actionFeedback,{reducedMotion:reducedMotion()});updateAmbient();}
});
motionQuery.addEventListener('change',()=>{document.body.classList.toggle('reduced-action-motion',reducedMotion());if(reducedMotion())clearGameFeel({rerender:true});board?.cancelFocus?.();board?.setFeedback?.(actionFeedback,{reducedMotion:reducedMotion()});updateAmbient();});
document.addEventListener('visibilitychange',()=>{syncToastQueue();if(document.hidden){clearTurnPulse();clearActionFeedback();clearGameFeel({rerender:true});feedbackCursor.consume(state,{connected:false,roomKey:code});board?.cancelFocus?.();}else if(status==='connected'&&connection){connection.sync();}updateAmbient();});
function syncToastQueue() {
  const blocked = document.hidden || Boolean(document.querySelector('dialog[open]'));
  if (blocked === toastQueue.paused) return;
  toastQueue.pause(blocked);
  paintToast(blocked ? null : toastQueue.current);
}
for (const dialog of document.querySelectorAll('dialog:not(#stage-dialog)')) {
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    if (dialog.id === 'room-dialog') confirmation = null;
    if (dialog.id === 'copy-dialog') manualCopy = null;
    // The projection was already committed by the snapshot behind this modal.
    const content = $('#stage-dialog-content');
    if (stagePanel()) syncStage(content.dataset.panel, content.scrollTop);
    syncToastQueue();
    paintActionFeedback();
  });
}
$('#stage-dialog').addEventListener('cancel',e=>{e.preventDefault();closeStagePanel();});
const overlayHistory=installDialogDismissal({
  beforeOpen:dialog=>{
    toastQueue.pause(true);
    paintToast(null);
    setStageMenu(false);
    if(dialog.id!=='report-dialog')closeChat();
  },
  beforeClose:saveDrafts,
  onStageClose:closeStagePanel,
  isPopoverOpen:()=>chatOpen,
  onPopoverClose:()=>closeChat(true),
  onChange:()=>{
    syncToastQueue();
    updateAmbient({skipRender:Boolean(state||code)});
    feedbackQueue.pause(feedbackBlocked());
    paintActionFeedback();
    chatPreview?.position();
  },
  canDismiss:dialog=>dialog.id!=='stage-dialog'||session.workspace.kind!=='mandatoryTask',
});
replaceViewURL=overlayHistory.replaceURL;
syncOverlayHistory=overlayHistory.schedule;
restoreDrafts();applyDrafts();render();syncViewport();
void makeBoard();
document.addEventListener('input',event=>{
  if(!DOMESTIC&&['nickname','join-nickname'].includes(event.target.id))syncNicknameDraft(event.target.value);
  if(event.target.id==='join-code'){
    const input=event.target,original=input.value;
    const normalize=value=>value.replace(/\s/g,'').toUpperCase();
    const start=input.selectionStart,end=input.selectionEnd;
    input.value=normalize(original);
    input.setSelectionRange(normalize(original.slice(0,start)).length,normalize(original.slice(0,end)).length);
    $('#join-feedback').textContent='';
  }
  if(event.target.matches('[data-persist]'))saveDrafts();
});
$('#play-dock').addEventListener('animationend',event=>{
  if(event.target===$('#play-dock')&&event.animationName==='dock-turn-pulse'){
    clearTurnPulse();
    renderUI(uiModel());
  }
});
for(const event of ['click','keydown','pointerup']){
  document.addEventListener(event,e=>{if(e.isTrusted&&soundEnabled)soundPlayer.unlock();},{capture:true});
}
document.addEventListener('change',event=>{if(event.target.matches('[data-persist]'))saveDrafts();});
document.fonts.ready.then(syncViewport);
window.addEventListener('pagehide',()=>{
  pageAway=true;boardMountGeneration++;
  saveDrafts();saveBoardView();clearGameFeel();clearActionFeedback();toastQueue.clear();
  clearTimeout(viewSaveTimer);viewSaveTimer=0;updateAmbient();
  board?.dispose();board=null;
});
window.addEventListener('pageshow',event=>{pageAway=false;if(event.persisted){makeBoard();render();syncViewport();}});
void bootstrapDeployment();
window.addEventListener('online',()=>{if(connection&&!connection.stopped&&connection.ws.readyState>1){clearTimeout(connection.reconnectTimer);connection.connect();}});
