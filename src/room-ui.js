import { lobbyOrigins } from './invitation.js';

export const variantOptions = [
  { key:'friendlyRobber', name:'友善强盗', glyph:'shield', summary:'公开分 ≤ 2 分不受强盗打扰', description:'公开分不超过 2 分的玩家受强盗保护；掷出 7 仍须按基础规则弃牌。' },
  { key:'harbormaster', name:'卡坦港口', glyph:'anchor', summary:'占港满 3 分额外 +2 胜利分，目标 11 分', description:'港口村庄计 1 港口分、城市计 2 分；港口奖励值 2 胜利分，目标改为 11 分。' },
];
export function expansionForCount(count) {
  if(!Number.isInteger(count)||count<3||count>6)throw new Error('请选择 3、4、5 或 6 人。');
  return count>4?'five-six-2025':'base';
}
export function rulesLabel(options={}) {
  const names=variantOptions.filter(v=>options[v.key]).map(v=>v.name);
  const base=options.playerExpansion==='five-six-2025'?'5–6 人扩充（2025）':'经典基础版';
  return names.length?`${base} + ${names.join(' + ')}`:base;
}
export function roomAvailability(room,canReturn=false) {
  if(canReturn)return {label:'原身份返回',disabled:false};
  if(room.closed)return {label:'已关闭',disabled:true};
  if(room.phase==='finished')return {label:'已结束',disabled:true};
  if(room.status==='paused')return {label:'已暂停',disabled:true};
  if(room.phase!=='lobby')return {label:'进行中',disabled:true};
  if(room.playerCount>=room.maxPlayers)return {label:'已满',disabled:true};
  return {label:'加入房间',disabled:false};
}
export function remainingTime(expiresAt,serverNow,receivedAt,now=Date.now()) {
  if(!Number.isFinite(expiresAt))return null;
  const millis=Math.max(0,expiresAt-((Number.isFinite(serverNow)?serverNow:receivedAt)+Math.max(0,now-receivedAt)));
  const seconds=Math.ceil(millis/1000);
  return seconds>=3600?`${Math.floor(seconds/3600)} 小时 ${Math.floor(seconds%3600/60)} 分`: `${Math.floor(seconds/60)} 分 ${String(seconds%60).padStart(2,'0')} 秒`;
}
// Destinations are fixed, server-specific and never copy room queries or tokens.
export function gameLobbyURL(backendId) {return lobbyOrigins[backendId]||null;}
export function mergeRoomPages(current,next) {return [...new Map([...current,...next].map(room=>[room.code,room])).values()];}
export const retentionRules = '普通房房主离线后保留 30 分钟，暂停房自首次离线起最多保留 4 小时，练习房离线后保留 10 分钟。';
const retainedSeat = '房间与座位保留，本机恢复凭据在房间到期或解散前有效。可在本机通过首页「继续」或原链接返回。';
export function safeReturnDescription({lobby,host,target='首页'}) {
  const seatHint = lobby
    ? host ? '如需释放席位，请先转交房主，再点「退出房间」。' : '等待开局时，只有点「退出房间」才会释放席位。'
    : '开局后点「退出房间」也只会暂离。';
  return `暂时返回${target}。${retainedSeat}${seatHint}${retentionRules}暂停期间重连不延长保留期限。`;
}
export function leaveDescription({lobby,host}) {
  if(lobby&&host)return '请先转交房主，再退出房间。若要结束整间房，请使用「解散房间」。';
  if(lobby)return '等待开局时退出将释放席位并清除本机恢复凭据，原身份将失效。';
  return `已开局，退出仅暂离并返回首页。${retainedSeat}${retentionRules}`;
}
