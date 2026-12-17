import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as rooms from '../shared/room.js';
import { roomCreationSettings, createRoomFromInput } from '../shared/room-create.js';
import { act, legal, total, timeoutActions } from '../shared/game.js';
import { createServer } from '../server/index.js';
import worker, { CatanRoom } from '../worker/index.js';
import { fixture } from '../scripts/map-first-fixture.js';
import { stageCountdown } from '../src/stage-ui-model.js';
import { resolveChatTrigger } from '../src/chat-anchor.js';
import { leaveDescription, safeReturnDescription, retentionRules } from '../src/room-ui.js';

const at = 1_000_000;
const input = extra => ({name:'房主',token:crypto.randomUUID(),...extra});
const command = (room, id, action, now = at) =>
  room.handle(id, {id:crypto.randomUUID(), revision:room.record.revision, action}, now);
const ids = ['p0','p1','p2'];
function playing(phase = 'action', {seconds=120, count=3, turn=0, edition='global'} = {}) {
  const room = new rooms.Room(undefined, at, edition);
  let game = fixture(count, {setup:phase.startsWith('setup'), turn});
  for (const player of game.players) player.bot=false;
  game.turn=turn;
  if (phase==='discard') {
    game.phase='roll';
    const rolls=[0,0.99];
    game=act(game,game.players[turn].id,{type:'roll'},()=>rolls.shift());
    assert.equal(game.dice[0]+game.dice[1],7);
  } else game.phase=phase;
  delete game.random;
  Object.assign(room.record,{game,hostId:'p0',turnSeconds:seconds});
  room.presence(game.players.map(p=>p.id),at);
  return room;
}
const clocks = (room,now) => room.metadata(now).turnTimer.actors;
const clock = (room,now,id='p0') => clocks(room,now).find(c=>c.id===id);

test('capacity, rate, retention and timer presets have one validated creation contract',async()=>{
  assert.equal('ROOM_TTL' in rooms,false);
  assert.deepEqual([rooms.DEFAULT_MAX_ACTIVE_ROOMS,rooms.CREATE_ROOM_RATE_LIMIT,rooms.API_RATE_LIMIT],[20,20,120]);
  assert.deepEqual([rooms.HOST_RETENTION,rooms.PAUSE_RETENTION,rooms.PRACTICE_RETENTION],[1800000,14400000,600000]);
  assert.equal(roomCreationSettings({}).turnSeconds,120);
  assert.equal(roomCreationSettings({practice:true}).turnSeconds,0);
  for(const seconds of [0,60,90,120,180]) {
    const room=await createRoomFromInput(input({turnSeconds:seconds}),at);
    assert.equal(room.metadata(at).turnSeconds,seconds);
    command(room,room.record.hostId,{type:'configure',turnSeconds:90});
    assert.equal(room.record.turnSeconds,90);
  }
  for(const seconds of [null,'60',true,-1,30,61,181])assert.throws(()=>roomCreationSettings({turnSeconds:seconds}),/不限时/);
  const room=playing();
  assert.throws(()=>command(room,'p0',{type:'configure',turnSeconds:0}),/开局前/);
  assert.equal(room.record.turnSeconds,120);
});

test('pause persists exact milliseconds for running and protected clocks, blocks play and respects chat edition',()=>{
  for(const edition of ['global','cn']){
    let room=playing('discard',{edition});
    room.presence(['p0','p2'],at+1250);
    command(room,'p0',{type:'pause'},at+5123);
    const frozen=clocks(room,at+5123);
    assert.equal(frozen[0].remainingMs,39877);
    assert.equal(frozen[1].remainingMs,43750);
    assert.equal(frozen[1].graceRemainingMs,26127);
    assert.equal(room.nextWake(),null);
    room=new rooms.Room(structuredClone(room.record),at+90_000,edition);
    room.presence(['p0','p2'],at+90_000);
    assert.deepEqual(clocks(room,at+90_000),frozen);
    assert.throws(()=>command(room,'p0',{type:'discard'},at+90_000),/暂停/);
    const chat=()=>command(room,'p2',{type:'chat',text:'稍等'},at+90_000);
    if(edition==='cn')assert.throws(chat,/不提供玩家交流/);
    else assert.equal(chat().ok,true);
    assert.equal(room.tick(at+99_000),false);
    const resume=at+100_000;
    command(room,'p0',{type:'resume'},resume);
    assert.equal(clock(room,resume).deadlineAt,resume+39877);
    assert.equal(clock(room,resume,'p1').graceDeadlineAt,resume+26127);
    room.presence(ids,resume+1);
    assert.equal(clock(room,resume+1,'p1').deadlineAt,resume+1+43750);
  }
});

test('setup timeouts follow legal snake placements through roll, action and paired construction',()=>{
  const room=playing('setup-settlement',{count:5,seconds:90});
  let now=at;
  for(let i=0;i<20;i++){
    const g=room.record.game,id=g.players[g.turn].id,sites=legal(g,id);
    const [{action}]=timeoutActions(g,[id]);
    if(i%2)assert.ok(sites.road.includes(action.edge));
    else assert.ok(sites.settlement.includes(action.vertex));
    assert.equal(room.nextWake(),now+60000);
    assert.equal(room.tick(now+59999),false);
    assert.equal(room.tick(now+=60000),true);
  }
  assert.equal(room.record.game.phase,'roll');
  assert.equal(room.nextWake(),now+90000);
  room.tick(now+=90000);
  assert.ok(room.record.game.dice);
  assert.notEqual(room.record.game.phase,'roll');

  const main=playing('action',{count:5});
  command(main,'p0',{type:'offerTrade',give:{wood:1},want:{brick:1}},at+60000);
  assert.equal(main.nextWake(),at+120000);
  main.tick(at+120000);
  assert.equal(main.record.game.offer,null);
  assert.equal(main.record.game.pairStep,'secondary');
  assert.equal(main.record.game.turn,3);
  main.tick(at+240000);
  assert.equal(main.record.game.phase,'roll');
  assert.equal(main.record.game.turn,1);
});

test('seven clears every due discard without touching protected seats or exposing cards; robber and steal finish safely',()=>{
  const room=playing('discard');
  const counts=room.record.game.players.map(p=>total(p.hand));
  room.presence(['p0','p2'],at+5000);
  room.presence(['p0'],at+25000);
  assert.equal(room.nextWake(),at+35000);
  room.tick(at+45000);
  assert.deepEqual(Object.keys(room.record.game.discards),['p1','p2']);
  assert.equal(clock(room,at+45000,'p1').remainingMs,30000);
  assert.equal(clock(room,at+45000,'p2').graceRemainingMs,10000);
  room.tick(at+75000);
  const g=room.record.game;
  assert.deepEqual(g.discards,{});
  assert.equal(g.phase,'robber');
  assert.deepEqual(g.players.map(p=>total(p.hand)),counts.map(n=>Math.ceil(n/2)));
  const view=room.snapshot('p0',['p0'],at+75000).state;
  assert.equal(view.players[1].hand,undefined);
  assert.doesNotMatch(JSON.stringify(view.room),/hand|deck|random|floorUsed/);
  g.options.friendlyRobber=true;
  const allowed=legal(g,'p0').robber;
  assert.equal(room.nextWake(),at+120000);
  room.tick(at+120000);
  assert.ok(allowed.includes(room.record.game.robber));
  for(const eligible of [true,false]){
    const stealing=playing('steal'),game=stealing.record.game;
    game.resumePhase='roll';
    game.robber=game.board.vertices.find(v=>v.owner==='p1').tiles[0];
    if(!eligible)for(const p of game.players.slice(1))for(const r in p.hand)p.hand[r]=0;
    const before=total(game.players[0].hand);
    stealing.tick(at+45000);
    assert.equal(stealing.record.game.phase,'roll');
    assert.equal(total(stealing.record.game.players[0].hand),before+Number(eligible));
  }
});

test('each discard gets cumulative grace and one reconnect floor, including a late alarm',()=>{
  const room=playing('discard');
  room.presence(['p0'],at+41000);
  room.presence(ids,at+51000);
  for(const id of ['p1','p2']){
    assert.equal(clock(room,at+51000,id).remainingMs,10000);
    assert.equal(clock(room,at+51000,id).graceRemainingMs,20000);
  }
  room.presence(['p0','p2'],at+54000);
  room.presence(ids,at+55000);
  assert.equal(clock(room,at+55000,'p1').remainingMs,7000);
  room.presence(['p0','p2'],at+56000);
  room.tick(at+61000);
  assert.deepEqual(Object.keys(room.record.game.discards),['p1']);
  assert.equal(room.nextWake(),at+75000);
  room.tick(at+79000);
  assert.equal(room.nextWake(),at+81000);
  assert.equal(clock(room,at+79000,'p1').remainingMs,2000);
  room.presence(ids,at+81000);
  assert.equal(room.record.game.phase,'robber','reconnecting at zero cannot resurrect a timed out step');
});

test('reconnect while paused defers the floor, and rolling cannot refill the turn grace budget',()=>{
  const room=playing('roll',{turn:1,seconds:60});
  room.presence(['p0','p2'],at+57000);
  command(room,'p0',{type:'pause'},at+62000);
  room.presence(ids,at+72000);
  assert.equal(clock(room,at+73000,'p1').remainingMs,3000);
  assert.equal(clock(room,at+73000,'p1').graceRemainingMs,25000);
  command(room,'p0',{type:'resume'},at+81000);
  assert.equal(room.nextWake(),at+91000);
  const g=act(room.record.game,'p1',{type:'roll'},()=>0);
  assert.equal(g.phase,'action');
  room.record.game=g;
  room.presence(['p0','p2'],at+82000);
  assert.equal(room.nextWake(),at+107000);
  assert.equal(clock(room,at+107000,'p1').remainingMs,60000);
});

test('unlimited mode requires host consent after grace and only resolves still-offline actors',()=>{
  const room=playing('discard',{seconds:0});
  room.presence(['p0','p2'],at);
  const resolve=(id,now)=>command(room,id,{type:'resolveDisconnected'},now);
  assert.throws(()=>resolve('p0',at+29999),/断线保护/);
  assert.equal(room.tick(at+30000),false);
  assert.deepEqual(room.metadata(at+30000).disconnectIntervention,['p1']);
  assert.equal(room.nextWake(),null);
  assert.throws(()=>resolve('p2',at+30000),/房主/);
  room.presence(ids,at+31000);
  assert.throws(()=>resolve('p0',at+31000),/断线保护/);
  room.presence(['p0','p2'],at+32000);
  command(room,'p0',{type:'pause'},at+33000);
  assert.throws(()=>resolve('p0',at+34000),/暂停/);
  command(room,'p0',{type:'resume'},at+35000);
  resolve('p0',at+36000);
  assert.deepEqual(Object.keys(room.record.game.discards),['p0','p2']);
  assert.equal(room.metadata(at+36000).disconnectIntervention,null);
  const timed=playing('action',{turn:1});
  timed.presence(['p0','p2'],at);
  assert.throws(()=>command(timed,'p0',{type:'resolveDisconnected'},at+30000),/不限时/);
  timed.tick(at+150000);
  assert.equal(timed.record.game.turn,2);
});

// Run the production Node HTTP handler and persistence layer without opening
// a listening port. Only the transport boundary is replaced.
async function nodeBackend(t,seed) {
  const dir=await mkdtemp(path.join(os.tmpdir(),'catan-sync-'));
  t.after(async()=>{try{await app?.close();}finally{await rm(dir,{force:true,recursive:true});}});
  if(seed)await writeFile(path.join(dir,'ABC234.json'),JSON.stringify(seed.record));
  const previous=process.env.MAX_ACTIVE_ROOMS;
  process.env.MAX_ACTIVE_ROOMS='1';
  t.mock.method(http.Server.prototype,'listen',function(_port,_host,ready){
    this.address=()=>({port:0});
    ready();
    return this;
  });
  let now=at,app;
  const security={SECURITY_ADMIN_TOKEN:crypto.randomUUID()};
  try{app=await createServer({port:0,dataDir:dir,now:()=>now,security});}
  finally{
    if(previous===undefined)delete process.env.MAX_ACTIVE_ROOMS;
    else process.env.MAX_ACTIVE_ROOMS=previous;
  }
  const [handler]=app.server.listeners('request');
  return {
    app, dir, setTime(value){now=value;},
    async request(ip,body,closeCode) {
      const url=closeCode ? '/api/stationmaster/rooms/'+closeCode : body?'/api/rooms':'/api/health';
      const headers=closeCode ? {authorization:'Bearer '+security.SECURITY_ADMIN_TOKEN} : {};
      const req={url,headers,socket:{remoteAddress:ip},
        method:body?'POST':'GET',async *[Symbol.asyncIterator](){yield JSON.stringify(body);}};
      let status,response;
      await handler(req,{writeHead(value){status=value;},end(data){response=new Response(data,{status});}});
      return response;
    },
  };
}

// Real singleton and room DO queues, with cloned durable values and alarms.
globalThis.WebSocketRequestResponsePair ||= class {};
function workerBackend(t) {
  let now=at,edgeCalls=0;
  t.mock.method(Date,'now',()=>now);
  const instances=new Map(),stores=new Map();
  const env={SITE_EDITION:'global',BACKEND_ID:'local',MAX_ACTIVE_ROOMS:'1',
    CATAN_RATE_LIMITER:{async limit(){edgeCalls++;return {success:true};}},
    ROOMS:{idFromName:id=>id,get:id=>({fetch:async req=>(await object(id)).fetch(req)})}};
  async function object(id) {
    if(!instances.has(id)){
      const saved=stores.get(id) || new Map();
      stores.set(id,saved);
      const storage={
        async get(key){return structuredClone(saved.get(key));},
        async put(key,value){saved.set(key,structuredClone(value));},
        async delete(key){saved.delete(key);},
        async list({prefix}){return new Map([...saved].filter(([k])=>k.startsWith(prefix)));},
        async setAlarm(time){saved.set('alarm',time);},
        async deleteAlarm(){saved.delete('alarm');},
        async transaction(fn){return fn(storage);},
      };
      const ctx={storage,getWebSockets:()=>[],setWebSocketAutoResponse(){},blockConcurrencyWhile(fn){this.ready=fn();}};
      const instance=new CatanRoom(ctx,env);
      instances.set(id,ctx.ready.then(()=>instance));
    }
    return instances.get(id);
  }
  return {
    stores,object,setTime(value){now=value;},edgeCalls:()=>edgeCalls,
    restart(id){instances.delete(id);},
    request(ip,body){
      const url='https://test/api/'+(body?'rooms':'health');
      return worker.fetch(new Request(url,{method:body?'POST':'GET',headers:{'CF-Connecting-IP':ip},body:JSON.stringify(body)}),env);
    },
    list:()=>worker.fetch(new Request('https://test/api/rooms'),env),
  };
}

for(const [name,backend] of [['Node',nodeBackend],['Worker',workerBackend]]){
  test(name+' serializes concurrent private room admission, excludes practice and releases on close and expiry',async t=>{
    const service=await backend(t);
    const post=(n,extra)=>service.request('192.0.2.'+n,input(extra));
    const results=await Promise.all([1,2,3].map(n=>post(n,{visibility:'private'})));
    assert.deepEqual(results.map(r=>r.status).sort(),[201,503,503]);
    assert.deepEqual(await results.find(r=>r.status===503).json(),{error:'当前房间已满，请稍后再试。'});
    const {code}=await results.find(r=>r.ok).json();
    assert.equal((await post(4,{practice:true})).status,201);
    if(service.object){
      assert.deepEqual((await (await service.list()).json()).rooms,[]);
      service.restart('__public_rooms_v1__');
      assert.equal((await post(5)).status,503);
      const owner=await service.object(code);
      owner.room.close('closed',at);
      await owner.persist();
    }else{
      const response=await service.request('192.0.2.10',{action:'close-room',id:crypto.randomUUID(),reason:'test'},code);
      assert.equal(response.status,200);
      assert.equal(JSON.parse(await readFile(path.join(service.dir,code+'.json'),'utf8')).closed,true);
    }
    assert.equal((await post(6)).status,201);
    assert.equal((await post(7)).status,503);
    service.setTime(at+rooms.HOST_RETENTION);
    assert.equal((await post(8)).status,201);
  });
  test(name+' applies independent 20 create and 120 API limits per IP, including practice and health',async t=>{
    const service=await backend(t);
    const first='198.51.100.1', second='198.51.100.2';
    const create=ip=>service.request(ip,input({practice:true}));
    const denied=async response=>{
      assert.equal(response.status,429);
      assert.deepEqual(await response.json(),{error:'请求过于频繁，请稍后再试。'});
    };
    for(let i=0;i<20;i++)assert.equal((await create(first)).status,201);
    service.restart?.('__public_rooms_v1__');
    await denied(await create(first));
    assert.equal((await create(second)).status,201);
    for(let i=21;i<120;i++)assert.equal((await service.request(first)).status,200);
    await denied(await service.request(first));
    assert.equal((await service.request(second)).status,200);
    if(service.edgeCalls)assert.equal(service.edgeCalls(),123);
    service.setTime(at+60000);
    assert.equal((await create(first)).status,201);
  });
}

test('Worker recovers legacy hidden entries, orphaned reservations and expired rate windows',async t=>{
  const service=workerBackend(t);
  const directory=await service.object('__public_rooms_v1__');
  const saved=service.stores.get('__public_rooms_v1__');
  const owner=await service.object('ABC234');
  owner.code='ABC234';
  owner.room=await createRoomFromInput(input({visibility:'private'}),at);
  saved.set('entry:ABC234',{revision:owner.room.record.revision,summary:null});
  saved.set('entry:XYZ234',{active:true,reservation:'abandoned',expiresAt:at,revision:-1,summary:null});
  const post=extra=>service.request('192.0.2.22',input(extra));
  assert.equal((await post({practice:true})).status,201);
  assert.ok(saved.has('entry:XYZ234'));
  assert.equal((await post()).status,503);
  assert.equal(saved.has('entry:XYZ234'),false);
  assert.equal(saved.get('entry:ABC234').active,true);
  assert.equal(saved.get('entry:ABC234').summary,null);
  service.setTime(at+60000);
  await directory.alarm();
  assert.equal([...saved.keys()].filter(k=>k.startsWith('rate:')).length,0);
  assert.ok(saved.has('entry:ABC234'));
});

test('Worker releases a failed reservation and alarm persists grace expiry and fallback across hibernation',async t=>{
  const service=workerBackend(t);
  const owner=await service.object('ABC234');
  const fault=t.mock.method(owner.ctx.storage,'transaction',async()=>{throw Error('failed commit');});
  const create=()=>owner.fetch(new Request('https://test/create?code=ABC234',{method:'POST',body:JSON.stringify(input())}));
  assert.equal((await create()).status,503);
  assert.equal(service.stores.get('__public_rooms_v1__').has('entry:ABC234'),false);
  fault.mock.restore();
  assert.equal((await create()).status,201);
  owner.room=playing('action',{turn:1,seconds:60});
  owner.room.presence([],at);
  await owner.persist();
  const saved=service.stores.get('ABC234');
  assert.equal(saved.get('alarm'),at+30000);
  service.setTime(at+30000);
  await owner.alarm();
  assert.equal(saved.get('alarm'),at+90000);
  service.restart('ABC234');
  const restored=await service.object('ABC234');
  service.setTime(at+90000);
  await restored.alarm();
  assert.equal(saved.get('room').game.turn,2);
  assert.equal(saved.get('room').game.phase,'roll');
  assert.equal(saved.get('alarm'),at+120000);
});

test('Node scheduled wake persists post-grace timeout and arms the next actor even without sockets',async t=>{
  const wakeups=[];
  t.mock.method(globalThis,'setTimeout',(fn,ms)=>{
    const timer={fn,ms,unref(){}};
    wakeups.push(timer);
    return timer;
  });
  const service=await nodeBackend(t,playing('action',{turn:1,seconds:60}));
  for(const [time,delay] of [[at+30000,30000],[at+90000,60000]]){
    const timer=wakeups.at(-1);
    assert.equal(timer.ms,delay);
    service.setTime(time);
    await timer.fn();
  }
  const saved=JSON.parse(await readFile(path.join(service.dir,'ABC234.json'),'utf8'));
  assert.equal(saved.game.turn,2);
  assert.equal(saved.game.phase,'roll');
  assert.equal(wakeups.at(-1).ms,30000);
});

test('HUD projects server-relative clocks and host actions; Global chat has a dedicated visible anchor',async()=>{
  const room=playing('discard');
  room.presence(['p0','p2'],at);
  const state=room.snapshot('p0',['p0','p2'],at).state;
  const hud=stageCountdown(state,5000,17000);
  assert.equal(hud.primary.seconds,33);
  assert.equal(hud.protectedPlayers[0].grace,18);
  command(room,'p0',{type:'pause'},at+12000);
  assert.deepEqual(stageCountdown(room.snapshot('p0',[],at+12000).state,5000,99000),hud);
  const visible={getClientRects:()=>[{}]};
  assert.equal(resolveChatTrigger(visible),visible);
  assert.equal(resolveChatTrigger({getClientRects:()=>[]},visible),null);
  const read=file=>readFile(new URL('../src/'+file,import.meta.url),'utf8');
  const [table,main,preview]=await Promise.all(['ui/table.tsx','main.js','chat-preview.js'].map(read));
  assert.match(table,/!DOMESTIC && !m.domestic && \(\s*<Button id="stage-chat-toggle" action="openChat"/);
  assert.doesNotMatch(table.split('<div id="stage-menu"')[1].split('const awards')[0],/openChat/);
  for(const file of [main,preview])assert.match(file,/resolveChatTrigger\([^\n]*'#stage-chat-toggle'\)\)/);
  assert.match(main,/anchorChatPanel\(\$\('#room-chat'\),chatTrigger\(\)\)/);
  assert.match(table,/m\.isHost && <div>[\s\S]*代为执行默认动作[\s\S]*暂停等待/);
  assert.match(main,/if\(task\.lobby\)forgetIdentity\(current\)/);
});

test('rules and departure text describe both editions, turn boundaries, ties, timeouts and credential retention',async()=>{
  const rules=(await readFile(new URL('../src/ui/root.tsx',import.meta.url),'utf8')).split('function Rules(')[1].split('function Report(')[0];
  for(const [count,hexes,ports,supply,size,knights,other] of [[3,19,9,19,25,14,2],[6,30,11,24,34,20,3]]){
    const game=fixture(count,{setup:true});
    assert.deepEqual([game.board.tiles.length,game.board.ports.length,game.bank.wood,game.deck.length],[hexes,ports,supply,size]);
    assert.deepEqual(['knight','victory','roadBuilding','plenty','monopoly'].map(type=>game.deck.filter(card=>card===type).length),[knights,5,other,other,other]);
    assert.ok(rules.includes(hexes+' 个地块、'+ports+' 个港口，银行每种资源各 '+supply+' 张'));
    assert.ok(rules.includes(size+' 张发展卡中有 '+knights+' 张骑士、5 张胜利点、'+other+' 张道路建设、'+other+' 张丰收、'+other+' 张垄断'));
  }
  for(const phrase of ['多位玩家应得','剩余库存全部','15 条道路、5 座村庄、4 座城市','刚放置的村庄','不能穿过对手','连接自己的道路',
    '拒绝或还价','接受还价','核对双方库存','撤销报价','不与玩家交易','没有合法目标','至少有 1 张资源牌','退回沙漠','当前沙漠',
    '只看公开胜利点','回到掷骰前','只检查当前行动玩家','开局布置期间不判胜','否则无人持有','电脑玩家补齐','120 秒','60 秒','45 秒','30 秒','10 秒','暂停等待','retentionRules'])
    assert.ok(rules.includes(phrase),phrase);
  for(const text of [safeReturnDescription({target:'游戏大厅'}),leaveDescription({lobby:false})]){
    assert.ok(text.includes(retentionRules));
    assert.match(text,/座位保留.*本机恢复凭据/);
  }
  assert.match(leaveDescription({lobby:true,host:false}),/释放席位.*清除本机恢复凭据/);
});
