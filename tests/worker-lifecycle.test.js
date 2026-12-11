import test from 'node:test';
import assert from 'node:assert/strict';
import { CatanRoom } from '../worker/index.js';
import { HOST_RETENTION, PAUSE_RETENTION, PRACTICE_RETENTION } from '../shared/room.js';

// Run the actual Durable Object handlers with persisted storage, socket attachments
// and a deterministic clock. Real workerd smoke tests complement these boundaries.
globalThis.WebSocketRequestResponsePair ||= class {};
async function fixture(saved=new Map(),sockets=[],directoryEntries=new Map(),edition='global') {
  const storage={
    async get(k){return structuredClone(saved.get(k));},
    async put(k,v){saved.set(k,structuredClone(v));},
    async list({prefix=''}){return new Map([...saved].filter(([k])=>k.startsWith(prefix)));},
    async setAlarm(v){saved.set('alarm',v);},async deleteAlarm(){saved.delete('alarm');},
    async transaction(fn){const before=structuredClone(saved);try{return await fn(storage);}catch(e){saved.clear();for(const [k,v]of before)saved.set(k,v);throw e;}}
  };
  const ctx={storage,getWebSockets:()=>sockets,setWebSocketAutoResponse(){},blockConcurrencyWhile(fn){this.ready=fn();}};
  const env={SITE_EDITION:edition,ROOMS:{idFromName:x=>x,get(){return {async fetch(req){const d=await req.json();directoryEntries.set(d.code,d);return Response.json({ok:true});}};}}};
  const object=new CatanRoom(ctx,env);await ctx.ready;
  function socket(){
    let attachment={id:null,n:0,window:Date.now(),createdAt:Date.now()};
    const ws={readyState:1,messages:[],deserializeAttachment:()=>structuredClone(attachment),serializeAttachment(v){attachment=structuredClone(v);},send(raw){this.messages.push(JSON.parse(raw));},close(){this.readyState=3;}};sockets.push(ws);return ws;
  }
  async function hello(token=crypto.randomUUID(),name='朋友'){const ws=socket();await object.webSocketMessage(ws,JSON.stringify({type:'hello',token,...(edition==='cn'?{}:{name})}));return ws;}
  async function command(ws,action,{id=crypto.randomUUID(),...extra}={}){await object.webSocketMessage(ws,JSON.stringify({type:'action',id,revision:object.room.record.revision,action,...extra}));return ws.messages.findLast(m=>m.id===id);}
  return {object,saved,sockets,directoryEntries,hello,command,async create(input={}){const token=crypto.randomUUID();const response=await object.fetch(new Request('https://test/create?code=ABC234',{method:'POST',body:JSON.stringify({token,...(edition==='cn'?{}:{name:'房主'}),...input})}));assert.equal(response.status,201,await response.text());return {token,host:await hello(token,'房主')};}};
}
async function clocked(fn){const original=Date.now;let time=1_000_000;Date.now=()=>time;try{await fn({advance:n=>{time+=n;},now:()=>time});}finally{Date.now=original;}}

test('Worker authority: public metadata, permissions, lobby leave/kick revocation, transfer and irreversible close',()=>clocked(async clock=>{
  const f=await fixture(),{host,token}=await f.create();const bToken=crypto.randomUUID(),b=await f.hello(bToken,'乙'),c=await f.hello();
  const summary=f.object.room.summary('ABC234');assert.equal(summary.playerCount,3);assert.ok(!JSON.stringify(summary).includes(token));assert.deepEqual(Object.keys(summary).sort(),['code','expiresAt','hostName','maxPlayers','minPlayers','options','phase','playerCount','revision','status','targetPoints'].sort());
  assert.equal((await f.command(b,{type:'close'})).type,'error');assert.equal((await f.command(b,{type:'kick',playerId:host.deserializeAttachment().id})).type,'error');
  assert.equal((await f.command(b,{type:'leave'})).type,'ack');assert.equal(f.object.room.record.game.players.length,2);const stale=await f.hello(bToken);assert.equal(stale.messages.at(-1).type,'error');
  const cId=c.deserializeAttachment().id;assert.equal((await f.command(host,{type:'kick',playerId:cId})).type,'ack');assert.equal(c.messages.at(-1).type,'removed');
  const next=await f.hello(),nextId=next.deserializeAttachment().id;assert.equal((await f.command(host,{type:'transferHost',playerId:nextId})).type,'ack');assert.equal(f.object.room.record.hostId,nextId);
  assert.equal((await f.command(host,{type:'close'})).type,'error');assert.equal((await f.command(next,{type:'configure',visibility:'private'})).type,'ack');assert.equal(f.object.room.summary('ABC234'),null);
  assert.equal((await f.command(next,{type:'close'})).type,'ack');assert.equal(host.messages.at(-1).type,'closed');assert.equal(f.saved.get('room').game,undefined);assert.equal(f.saved.get('room').identities,undefined);
  clock.advance(1);const recovered=await fixture(f.saved);const old=await recovered.hello(token);assert.equal(old.messages.at(-1).type,'error');assert.equal(recovered.object.room.record.closed,true);
}));

test('Worker host deadline survives other activity, alarms, hibernation and cold restart without renewal',()=>clocked(async clock=>{
  const f=await fixture(),{host,token}=await f.create(),other=await f.hello();host.close();await f.object.webSocketClose(host);const until=f.object.room.deadline();assert.equal(until,clock.now()+HOST_RETENTION);
  clock.advance(HOST_RETENTION-1);await f.command(other,{type:'chat',text:'在线成员不续期'});assert.equal(f.object.room.deadline(),until);
  const hibernated=await fixture(f.saved,f.sockets);assert.equal(hibernated.object.room.deadline(),until);
  clock.advance(1);await hibernated.object.alarm();assert.equal(hibernated.saved.get('room').closed,true);assert.equal(other.messages.at(-1).type,'closed');assert.equal((await hibernated.hello(token)).messages.at(-1).type,'error');
  const live=await fixture(),created=await live.create();clock.advance(HOST_RETENTION+1);const restarted=await fixture(live.saved,[]);assert.equal(restarted.object.room.record.closed,true);assert.equal((await restarted.hello(created.token)).messages.at(-1).type,'error');
}));

test('Worker paused first disconnect fixes four hours even across return/restart; practice ten minutes and private',()=>clocked(async clock=>{
  const f=await fixture(),{host,token}=await f.create();await f.command(host,{type:'addBot'});await f.command(host,{type:'addBot'});await f.command(host,{type:'start'});await f.command(host,{type:'pause'});host.close();await f.object.webSocketClose(host);const until=f.object.room.deadline();assert.equal(until,clock.now()+PAUSE_RETENTION);
  clock.advance(60_000);const rejoin=await f.hello(token);assert.equal(f.object.room.deadline(),until);clock.advance(60_000);rejoin.close();await f.object.webSocketClose(rejoin);assert.equal(f.object.room.deadline(),until);
  const restarted=await fixture(f.saved);assert.equal(restarted.object.room.deadline(),until);clock.advance(until-clock.now());await restarted.object.alarm();assert.equal(restarted.object.room.record.closed,true);
  const p=await fixture(),practice=await p.create({practice:true});assert.equal(p.object.room.summary('ABC234'),null);assert.equal((await p.hello()).messages.at(-1).type,'error');practice.host.close();await p.object.webSocketClose(practice.host);assert.equal(p.object.room.deadline(),clock.now()+PRACTICE_RETENTION);clock.advance(PRACTICE_RETENTION);await p.object.alarm();assert.equal(p.saved.get('room').closed,true);
}));

test('Worker final valid connection controls offline time, serialized stale actions fail, live host does not idle-expire',()=>clocked(async clock=>{
  const f=await fixture(),{host,token}=await f.create(),replacement=await f.hello(token);assert.equal(host.messages.at(-1).type,'replaced');assert.equal(f.object.room.deadline(),null);await f.object.webSocketClose(host);assert.equal(f.object.room.deadline(),null);
  clock.advance(49*60*60*1000);replacement.serializeAttachment({...replacement.deserializeAttachment(),lastSeen:Date.now()});await f.object.alarm();assert.equal(f.object.room.record.closed,undefined);assert.equal(f.object.room.deadline(),null);
  const revision=f.object.room.record.revision;const result=await Promise.all([f.command(replacement,{type:'addBot'},{revision}),f.command(replacement,{type:'addBot'},{revision})]);assert.equal(result.filter(x=>x.type==='ack').length,1);assert.equal(result.filter(x=>x.type==='error').length,1);
}));

test('Worker broadcasts and durably saves a paused Global rename, including its retry receipt',async()=>{
  const f=await fixture(),{host}=await f.create(),token=crypto.randomUUID(),guest=await f.hello(token,'原名');
  const guestId=guest.deserializeAttachment().id;
  await f.command(host,{type:'addBot'});await f.command(guest,{type:'ready',ready:true});
  assert.equal((await f.command(host,{type:'start'})).type,'ack');
  assert.equal((await f.command(host,{type:'pause'})).type,'ack');
  const revision=f.object.room.record.revision;
  const action={type:'rename',name:' 新名字 '},envelope={id:'rename-once',revision:0};
  assert.deepEqual(await f.command(guest,action,envelope),{type:'ack',id:envelope.id,ok:true});
  const peer=host.messages.at(-1),self=guest.messages.at(-1);
  assert.equal(peer.type,'state');assert.equal(peer.revision,revision);
  assert.equal(peer.state.players.find(p=>p.id===guestId).name,'新名字');
  assert.equal(peer.state.log.at(-1).text,'原名 已将昵称改为「新名字」');
  assert.equal(self.state.renameRemaining,0);
  assert.equal(f.saved.get('room').game.players.find(p=>p.id===guestId).renameUsed,true);
  const recovered=await fixture(f.saved),again=await recovered.hello(token,'过时的登录昵称');
  assert.equal(again.deserializeAttachment().id,guestId);
  assert.equal(again.messages.at(-1).state.players.find(p=>p.id===guestId).name,'新名字');
  assert.equal(again.messages.at(-1).state.renameRemaining,0);
  assert.equal((await recovered.command(again,action,envelope)).type,'ack');
  assert.equal((await recovered.command(again,{type:'rename',name:'第二次'})).message,'本局已修改过昵称。');
  assert.equal(again.messages.at(-1).state.log.filter(entry=>entry.text.includes('已将昵称')).length,1);
});

test('domestic Durable Object rejects rename envelopes before and after start',async()=>{
  const f=await fixture(new Map(),[],new Map(),'cn'),{host}=await f.create({nicknameId:'catan-01'});
  await f.command(host,{type:'addBot'});await f.command(host,{type:'addBot'});
  for(const started of [false,true]){
    if(started)assert.equal((await f.command(host,{type:'start'})).type,'ack');
    const revision=f.object.room.record.revision;
    assert.equal((await f.command(host,{type:'rename',name:'自定义'})).message,'当前站点仅接受本游戏固定昵称编号。');
    assert.equal((await f.command(host,undefined,{type:'rename',name:'自定义'})).type,'error');
    const state=host.messages.at(-1);
    assert.equal(state.revision,revision);assert.equal(state.state.renameRemaining,0);
    assert.equal(state.state.players[0].name,'白塔');assert.deepEqual(state.state.chat,[]);
  }
});


test('domestic Durable Object rejects communication before receipts and restores fixed identities without publishing legacy text',async()=>{
  const legacyLedger={private:'untouched unsupported ledger'};const f=await fixture(new Map([['moderation',legacyLedger]]),[],new Map(),'cn'),{host,token}=await f.create();
  const original=structuredClone(f.object.room.record),id=host.deserializeAttachment().id;
  f.object.room.record.receipts.push({actor:id,id:'old-success'});
  for(const action of [{type:'chat',text:'private old text'},{type:'phrase',phraseId:'hello'},{type:'emoji',emojiId:'smile'},{type:'ready',phraseId:'hello'}]){
    await f.object.webSocketMessage(host,JSON.stringify({type:'action',id:'old-success',revision:0,action}));
    assert.equal(host.messages.findLast(m=>m.id==='old-success').message,'当前站点不提供玩家交流功能。');
  }
  assert.equal(f.object.room.record.revision,original.revision);
  assert.deepEqual(f.object.room.record.random,original.random);
  const recovered=await fixture(f.saved,[],new Map(),'cn'),again=await recovered.hello(token,'cannot rename');
  assert.equal(again.deserializeAttachment().id,id);
  assert.deepEqual(recovered.object.room.record.game.players,original.game.players);
  assert.deepEqual(again.messages.findLast(m=>m.type==='state').state.chat,[]);
  assert.deepEqual(recovered.saved.get('moderation'),legacyLedger);
  const retired=await recovered.object.fetch(new Request('https://test/stationmaster?code=ABC234',{method:'POST',body:'{}'}));assert.equal(retired.status,404);
});
