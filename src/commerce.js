import {RESOURCES} from '../shared/board.js';
import {COSTS,SHORT_LABELS,afford,tradeRatio} from '../shared/game.js';

export const buildNames={road:'道路',settlement:'村庄',city:'城市',development:'发展卡'};
export const shortResourceNames=SHORT_LABELS;

function normalizeDraftPrefix(s,draft,prefix='') {
  const hand=s.players.find(p=>p.id===s.me).hand,maximum=s.profile?.resourceCount||19;
  for(const r of RESOURCES){
    const giveKey=`${prefix}give-${r}`,wantKey=`${prefix}want-${r}`;
    const give=Math.max(0,Math.min(hand[r],Math.floor(Number(draft.get(giveKey)))||0));
    const want=give?0:Math.max(0,Math.min(maximum,Math.floor(Number(draft.get(wantKey)))||0));
    draft.set(giveKey,String(give));draft.set(wantKey,String(want));
  }
}

export function normalizeTradeDraft(s,draft){
  normalizeDraftPrefix(s,draft,'');
  normalizeDraftPrefix(s,draft,'counter-');
}
export function tradeRestriction(s,players=false){
  if(s.room?.paused)return '对局已暂停';
  if(s.phase!=='action')return '掷骰并处理当前任务后可交易';
  if(players&&s.pairStep==='secondary')return '配对建设阶段可使用银行／港口';
  if(s.players[s.turn]?.id!==s.me)return players&&s.offer?.from!==s.me&&s.offer?'':'等待你的行动阶段';
  return '';
}
export function bankDraftFromShortage(s,wantResource,cost={}){
  const me=s.players.find(p=>p.id===s.me);
  const want=RESOURCES.includes(wantResource)?wantResource:'ore';
  const others=RESOURCES.filter(r=>r!==want);
  const ranked=others.map(r=>{
    const ratio=tradeRatio(s,s.me,r),have=me?.hand?.[r]||0,keep=Number(cost[r])||0,surplus=have-keep;
    return {r,ratio,have,surplus,canKeep:surplus>=ratio,canAny:have>=ratio};
  }).toSorted((a,b)=>Number(b.canKeep)-Number(a.canKeep)||Number(b.canAny)-Number(a.canAny)||a.ratio-b.ratio||b.surplus-a.surplus||b.have-a.have);
  return {give:ranked[0]?.r||'wood',want};
}
export function bankDraftFromPort(s,portResource){
  const me=s.players.find(p=>p.id===s.me);
  let give=RESOURCES.includes(portResource)?portResource:'';
  if(!give){
    const ranked=RESOURCES.map(r=>({r,ratio:tradeRatio(s,s.me,r),have:me?.hand?.[r]||0}))
      .toSorted((a,b)=>Number(b.have>=b.ratio)-Number(a.have>=a.ratio)||a.ratio-b.ratio||b.have-a.have);
    give=ranked[0]?.r||'wood';
  }
  const wantCandidates=RESOURCES.filter(r=>r!==give).toSorted((a,b)=>Number((s.bank?.[b]||0)>0)-Number((s.bank?.[a]||0)>0)||(me?.hand?.[a]||0)-(me?.hand?.[b]||0));
  return {give,want:wantCandidates[0]||(give==='wood'?'ore':'wood')};
}
export function buildAvailability(s,k){
  const p=s.players.find(p=>p.id===s.me),free=(k==='settlement'&&s.phase==='setup-settlement')||(k==='road'&&['setup-road','road-building'].includes(s.phase));
  const cost=free?{}:COSTS[k];
  let reason='';
  if(s.room?.paused)reason='对局已暂停';
  else if(s.players[s.turn]?.id!==s.me)reason='等待你的回合';
  else if(!free&&s.phase!=='action')reason='当前不是行动阶段';
  else if(k==='development'&&!s.deckCount)reason='发展卡已售罄';
  else if(k!=='development'){
    const stock=k==='road'?15-s.board.edges.filter(e=>e.owner===s.me).length:(k==='city'?4:5)-s.board.vertices.filter(v=>v.owner===s.me&&v.level===(k==='city'?2:1)).length;
    if(stock<=0)reason='该类棋子已用完';
    else if(!s.legal[k]?.length)reason='没有合法建造位置';
  }
  const missing=free?[]:RESOURCES.filter(r=>(cost[r]||0)>(p?.hand?.[r]||0)).map(r=>{
    const need=cost[r],have=p?.hand?.[r]||0;
    return {resource:r,need,have,deficit:need-have};
  });
  const deficitTotal=missing.reduce((sum,item)=>sum+item.deficit,0);
  if(!reason&&!afford(p.hand,cost))reason='资源不足';
  const can=!reason;
  const status=can?(free?'free':'ready'):(reason==='资源不足'?'shortage':'blocked');
  let badge='';
  if(status==='free')badge=k==='road'&&s.phase==='road-building'&&(s.freeRoads||0)>1?`免费×${s.freeRoads}`:'免费';
  else if(status==='ready')badge='可建';
  else if(status==='shortage'){
    if(missing.length===1)badge=`差${missing[0].deficit}${shortResourceNames[missing[0].resource]}`;
    else if(missing.length===2&&deficitTotal===2)badge=`差${shortResourceNames[missing[0].resource]}${shortResourceNames[missing[1].resource]}`;
    else badge=`差${deficitTotal}张`;
  }else if(reason==='发展卡已售罄')badge='售罄';
  const shortageText=missing.length?`缺${missing.map(item=>`${shortResourceNames[item.resource]}${item.deficit}`).join('、')}`:'';
  return {free,cost,reason,can,missing,deficitTotal,status,badge,shortageText};
}
