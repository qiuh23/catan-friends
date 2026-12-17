import { siteEdition, rejectCommunication } from '../shared/site-policy.js';
import { activeRoomLimit, admitRequest, ROOM_FULL, RATE_LIMITED, Room, roomCode, fingerprint, ROOM_PATTERN } from '../shared/room.js';
import { createRoomFromInput } from '../shared/room-create.js';
import { UserError,publicError } from '../shared/errors.js';
import { securityConfig,adminAuthorized,emptyModeration,pruneModeration,applyModeration,disposition,inspectRoom,closedModeration } from '../shared/moderation.js';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const directory=env=>env.ROOMS.get(env.ROOMS.idFromName('__public_rooms_v1__'));
const directoryPost=(env,path,data)=>directory(env).fetch(new Request('https://internal/'+path,{
  method:'POST',body:JSON.stringify(data),
}));

async function limitRequest(request,env,url,staleRooms) {
  const ip=request.headers.get('CF-Connecting-IP') || 'unknown';
  if(!env.CATAN_RATE_LIMITER && env.BACKEND_ID==='cloudflare')return json({error:'请求限流配置尚未就绪。'},503);
  try {
    if(env.CATAN_RATE_LIMITER && !(await env.CATAN_RATE_LIMITER.limit({key:ip})).success)return json({error:RATE_LIMITED},429);
    const create=url.pathname==='/api/rooms' && request.method==='POST';
    const response=await directoryPost(env,'rate',{ip,create});
    if(!response.ok)return response;
    if(create)staleRooms.push(...((await response.json()).recheck || []));
  } catch {return json({error:'限流服务暂不可用。'},503);}
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url),origin=request.headers.get('Origin');
    const backendId=env.BACKEND_ID||'local',publicOrigin=env.PUBLIC_ORIGIN||'';
    if(!env.BACKEND_ID||!['local','cloudflare'].includes(backendId)||backendId==='cloudflare'&&!publicOrigin)return json({error:'服务器入口配置不完整。'},503);
    if(publicOrigin){try{const expected=new URL(publicOrigin);if(expected.origin!==publicOrigin||expected.protocol!=='https:'||expected.username||expected.password||publicOrigin!==url.origin)throw Error();}catch{return json({error:'服务器入口配置与当前来源不一致。'},503);}}
    if(url.pathname.startsWith('/api/') && origin && origin!==(publicOrigin||url.origin))return json({error:'不允许的请求来源。'},403);
    let edition;try{edition=siteEdition(env.SITE_EDITION,backendId);}catch{return json({error:'站点模式配置缺失或与发布目标不一致。'},503);}
    if(backendId!=='local'){try{const info=await (await env.ASSETS.fetch(new Request(url.origin+'/build-info.json'))).json();if(info.siteEdition!==edition)throw Error();}catch{return json({error:'前端与服务端站点模式不一致。'},503);}}
    const revision=env.BUILD_SHA||null;
    if(revision&&!/^[a-f0-9]{40}$/.test(revision))return json({error:'发布版本配置无效。'},503);
    const marker={ok:true,game:'catan-friends',backendId,siteEdition:edition,revision};
    const staleRooms=[];
    if(url.pathname.startsWith('/api/')){
      const denied=await limitRequest(request,env,url,staleRooms);
      if(denied)return denied;
    }
    if(url.pathname==='/api/health')return json(marker);
    if(url.pathname==='/api/deployment')return json({...marker,publicOrigin:publicOrigin||null});
    if(url.pathname==='/api/security/contact')return edition==='cn'?json({error:'接口不存在。'},404):json(securityConfig(env));
    if(url.pathname==='/api/connectivity/ws'){
      if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'需要 WebSocket 连接。'},426);
      const [client,server]=Object.values(new WebSocketPair());server.accept();server.send(JSON.stringify(marker));server.close(1000,'Connectivity checked');return new Response(null,{status:101,webSocket:client});
    }
    const admin=/^\/api\/stationmaster\/rooms\/([A-HJ-NP-Z2-9]{6})$/.exec(url.pathname);
    if(admin){
      if(edition==='cn')return json({error:'接口不存在。'},404);
      if(!await adminAuthorized(request.headers.get('Authorization'),env))return json({error:'无站长权限或尚未配置。'},403);
      if(request.method!=='POST')return json({error:'需要 POST 请求。'},405);
      return env.ROOMS.get(env.ROOMS.idFromName(admin[1])).fetch(new Request(url.origin+'/stationmaster?code='+admin[1],request));
    }
    if(url.pathname==='/api/rooms' && request.method==='GET'){
      const cursor=url.searchParams.get('cursor');if(cursor && !ROOM_PATTERN.test(cursor))return json({error:'列表分页参数无效。'},400);
      try{
        const response=await directory(env).fetch(new Request(url.origin+'/directory'+(cursor?'?cursor='+cursor:'')));
        const {codes,nextCursor}=await response.json();
        // The directory is an index, never the authority. Revalidate visibility,
        // capacity and expiry in the owning room before exposing any entry.
        const entries=await Promise.all(codes.map(async code=>{const r=await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(url.origin+'/summary?code='+code));if(!r.ok)throw Error('Room listing unavailable');return r.json();}));
        return json({rooms:entries.filter(Boolean),nextCursor,serverNow:Date.now()});
      }catch{return json({error:'在线房间列表暂不可用，请刷新重试。'},503);}
    }
    if(url.pathname==='/api/rooms' && request.method==='POST'){
      const input=await request.text();if(input.length>8192)return json({error:'请求过大。'},400);
      // Consult owning rooms outside the directory queue: persist() calls back
      // into the directory. Practice does not depend on multiplayer availability.
      if(staleRooms.length){
        let practice;
        try{practice=JSON.parse(input)?.practice===true;}catch{return json({error:'房间设置无效。'},400);}
        if(!practice)try{
          await Promise.all(staleRooms.map(async code=>{
            const result=await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(url.origin+'/reconcile?code='+code));
            if(!result.ok)throw Error('Directory reconciliation failed');
          }));
        }catch{return json({error:'房间列表暂不可用，请稍后重试。'},503);}
      }
      for(let n=0;n<8;n++){
        const code=roomCode(),response=await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(url.origin+'/create?code='+code,{method:'POST',body:input}));if(response.status!==409)return response;
      }
      return json({error:'房间码分配失败，请重试。'},503);
    }
    const match=/^\/api\/rooms\/([A-HJ-NP-Z2-9]{6})\/ws$/.exec(url.pathname);
    if(match)return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
    if(url.pathname.startsWith('/api/'))return json({error:'接口不存在。'},404);
    const asset=await env.ASSETS.fetch(request);
    if(asset.status!==404)return asset;
    // A missing hash must be a real non-cacheable 404, never index.html saved
    // under an immutable model URL. Keep clean application links working.
    if(!url.pathname.startsWith('/assets/')&&!url.pathname.split('/').at(-1).includes('.'))return env.ASSETS.fetch(new Request(new URL('/',url),request));
    const headers=new Headers(asset.headers);headers.set('Cache-Control','no-store');
    return new Response(asset.body,{status:404,headers});
  }
};
export class CatanRoom {
  constructor(ctx,env){
    this.ctx=ctx;this.env=env;this.siteEdition=siteEdition(env.SITE_EDITION,env.BACKEND_ID||'local');this.queue=Promise.resolve();
    ctx.blockConcurrencyWhile(async()=>{
      try{
      const record=await ctx.storage.get('room');this.code=await ctx.storage.get('code');this.room=record?new Room(record,Date.now(),this.siteEdition):null;
      this.moderation=this.siteEdition==='cn'?null:pruneModeration(await ctx.storage.get('moderation')||emptyModeration());
      if(this.room){
        if(this.siteEdition!=='cn')applyModeration(this.room,this.moderation);
        const now=Date.now(), due=(this.room.nextWake()??Infinity)<=now;
        this.room.presence(this.online(),now,true);
        await this.persist();
        if(due)this.broadcast();
      }
      }catch{throw Error('ROOM_RECOVERY_FAILED');}
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}','{"type":"pong"}'));
  }
  serial(fn){const p=this.queue.then(fn);this.queue=p.catch(()=>{});return p;}
  seen(ws){const session=ws.deserializeAttachment();return Math.max(session?.lastSeen??session?.createdAt??0,this.ctx.getWebSocketAutoResponseTimestamp?.(ws)?.getTime()??0);}
  peers(exclude){return this.ctx.getWebSockets().filter(ws=>ws!==exclude && ws.readyState===1 && ws.deserializeAttachment()?.id && Date.now()-this.seen(ws)<90000);}
  online(exclude){return this.peers(exclude).map(ws=>ws.deserializeAttachment().id);}
  send(ws,data){try{ws.send(JSON.stringify(data));}catch{}}
  broadcast(){if(!this.room)return;const peers=this.peers(),online=this.online();for(const ws of peers){const state=this.room.snapshot(ws.deserializeAttachment().id,online);this.send(ws,state);if(state.type!=='state'){const s=ws.deserializeAttachment();s.id=null;ws.serializeAttachment(s);ws.close(4003,'Room membership ended');}}}
  async persist(){
    if(!this.room)return;
    const moderation=this.siteEdition==='cn'?null:this.room.record.closed?closedModeration(this.moderation||emptyModeration()):this.moderation;
    let next=this.room.nextWake();
    const expiry=this.moderation?.audit.filter(event=>!event.held).reduce((min,event)=>Math.min(min,event.expiresAt),Infinity);
    if(Number.isFinite(expiry))next=Math.min(next??Infinity,expiry);
    if(!this.room.record.closed && this.peers().length){const wake=Date.now()+(this.room.nextBot()?900:30000);next=next===null?wake:Math.min(next,wake);}
    // Also collect sockets which upgraded but never authenticated.
    for(const ws of this.ctx.getWebSockets())if(ws.readyState===1 && !ws.deserializeAttachment()?.id){const wake=(ws.deserializeAttachment()?.createdAt??Date.now())+10000;next=next===null?wake:Math.min(next,wake);}
    // This class already uses SQLite storage. Commit the state and its next
    // lifecycle alarm together; a failed alarm write cannot leave a saved move
    // acknowledged only in memory or a live room without expiry scheduling.
    await this.ctx.storage.transaction(async()=>{
      await this.ctx.storage.put('room',this.room.record);
      if(moderation)await this.ctx.storage.put('moderation',moderation);
      if(this.code)await this.ctx.storage.put('code',this.code);
      if(next!==null)await this.ctx.storage.setAlarm(Math.max(Date.now()+1,next));else await this.ctx.storage.deleteAlarm();
    });
    this.moderation=moderation;
    if(this.code){
      const summary=this.room.summary(this.code);
      // A directory outage must not roll back an already persisted authoritative command.
      try{const response=await directoryPost(this.env,'directory',{
        code:this.code,summary,revision:this.room.record.revision,
        active:!this.room.record.closed && !this.room.record.practice,expiresAt:this.room.deadline(),
      });if(!response.ok)throw Error('Directory unavailable');}catch{console.error('DIRECTORY_UPDATE_FAILED');try{await this.ctx.storage.setAlarm(Math.max(Date.now()+1,Math.min(next??Infinity,Date.now()+30000)));}catch{console.error('DIRECTORY_RETRY_FAILED');}}
    }
  }
  async check(){
    if(this.room&&this.siteEdition!=='cn')applyModeration(this.room,this.moderation);
    if(this.room && !this.room.record.closed){
      const before=structuredClone(this.room.record);
      // Reads also reconcile socket leases. Otherwise a delayed alarm followed
      // by a list refresh could cancel the only alarm while hostConnected stayed true.
      const now=Date.now(), due=(this.room.nextWake()??Infinity)<=now;
      try{
        this.room.presence(this.online(),now,true);
        await this.persist();
      }catch(error){this.room.record=before;throw error;}
      if(due || before.revision!==this.room.record.revision || before.hostConnected!==this.room.record.hostConnected || this.room.record.closed)this.broadcast();
    }
    return this.room && !this.room.record.closed;
  }
  fetch(request){return this.serial(async()=>{
    try{
      const url=new URL(request.url);
      if(url.pathname==='/rate'){
        const {ip,create}=await request.json(), now=Date.now();
        const key='rate:'+ip, storage=this.ctx.storage;
        const {allowed,rate}=admitRequest(await storage.get(key),create,now);
        await storage.put(key,rate);
        if(!this.rateAlarm){
          if(await storage.getAlarm?.()==null)await storage.setAlarm(now+60_000);
          this.rateAlarm=true;
        }
        if(!allowed)return json({error:RATE_LIMITED},429);
        if(!create)return json({ok:true});
        const entries=await storage.list({prefix:'entry:'});
        const recheck=[...entries].filter(([,v])=>v.active===undefined || (v.expiresAt??Infinity)<=now)
          .map(([key])=>key.slice(6)).slice(0,32);
        return json({recheck});
      }
      if(url.pathname==='/reserve'||url.pathname==='/release'||url.pathname==='/directory'){
        const storage=this.ctx.storage;
        if(request.method==='POST'){
          const {code,summary,revision,active,expiresAt,reservation}=await request.json();
          if(!ROOM_PATTERN.test(code))return json({error:'Invalid code'},400);
          const key='entry:'+code,old=await storage.get(key);
          // All directory mutations run under this singleton's serial queue.
          // One durable entry represents either a reservation or a synced room.
          if(url.pathname==='/reserve'){
            if(old)return json({error:'房间码冲突，请重试。'},409);
            const entries=await storage.list({prefix:'entry:'});
            if(entries.size>=activeRoomLimit(this.env.MAX_ACTIVE_ROOMS))return json({error:ROOM_FULL},503);
            await storage.put(key,{active:true,reservation,expiresAt:Date.now()+60_000,revision:-1,summary:null});
          } else if(url.pathname==='/release'){
            if(reservation && old?.reservation===reservation)await storage.delete(key);
          } else if(!old || revision>=old.revision || (old.active===undefined && revision===-1 && !active)){
            if(active)await storage.put(key,{revision,summary,active,expiresAt});
            else if(old)await storage.delete(key);
          }
          return json({ok:true});
        }
        const entries=await storage.list({prefix:'entry:'});
        const cursor=url.searchParams.get('cursor'),visible=[...entries].filter(([key,v])=>v.summary && (!cursor || key.slice(6)>cursor)),page=visible.slice(0,40);
        return json({codes:page.map(([key])=>key.slice(6)),nextCursor:visible.length>40?page.at(-1)[0].slice(6):null});
      }
      this.code ||= url.searchParams.get('code') || /^\/api\/rooms\/([A-HJ-NP-Z2-9]{6})\//.exec(url.pathname)?.[1];
      if(url.pathname==='/reconcile'){
        if(!this.room){
          // An interrupted create may have reserved a slot before committing.
          return directoryPost(this.env,'directory',{code:this.code,active:false,revision:-1});
        }
        if(!await this.check())await this.persist();
        return json({ok:true});
      }
      if(url.pathname==='/stationmaster'){
        if(this.siteEdition==='cn')return json({error:'接口不存在。'},404);
        if(!await adminAuthorized(request.headers.get('Authorization'),this.env))return json({error:'无站长权限或尚未配置。'},403);
        if(request.method!=='POST')return json({error:'需要 POST 请求。'},405);
        if(!this.room)return json({error:'房间不存在。'},404);
        const raw=await request.text();if(raw.length>8192)throw new UserError('请求过大。');
        const input=JSON.parse(raw),next=disposition(this.room,this.moderation,input,securityConfig(this.env));
        // A separate durable key survives a room tombstone or restoration of an
        // older game record. Commit the directive before applying the projection.
        await this.ctx.storage.put('moderation',next.state);this.moderation=next.state;
        applyModeration(this.room,this.moderation);this.room.presence(this.online());await this.persist();this.broadcast();
        return json(input.action==='inspect'?inspectRoom(this.room,this.moderation):next.result);
      }
      if(url.pathname==='/create'){
        if(this.room)return json({error:'房间码冲突，请重试。'},409);
        const raw=await request.text();if(raw.length>8192)throw new UserError('请求过大。');const room=await createRoomFromInput(JSON.parse(raw),Date.now(),this.siteEdition);
        const slot={code:this.code,reservation:crypto.randomUUID()};
        if(!room.record.practice){
          const reserved=await directoryPost(this.env,'reserve',slot);
          if(!reserved.ok)return reserved;
        }
        this.room=room;
        try{await this.persist();}
        catch(error){
          this.room=null;
          if(!room.record.practice)await directoryPost(this.env,'release',slot);
          throw error;
        }
        return json({code:this.code},201);
      }
      if(!await this.check()){
        if(this.room?.record.closed && request.headers.get('Upgrade')?.toLowerCase()==='websocket'){
          const [client,server]=Object.values(new WebSocketPair());server.accept();server.send(JSON.stringify({type:'closed',message:this.room.record.closeReason}));server.close(4003,'Room closed');return new Response(null,{status:101,webSocket:client});
        }
        return url.pathname==='/summary'?json(null):json({error:this.room?.record.closeReason || '房间不存在或已过期。'},404);
      }
      if(url.pathname==='/summary'){await this.persist();return json(this.room.summary(this.code));}
      if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return json({error:'需要 WebSocket 连接。'},426);
      if(this.ctx.getWebSockets().filter(ws=>ws.readyState===1).length>=16)return json({error:'房间连接过多，请稍后重试。'},429);
      const [client,server]=Object.values(new WebSocketPair());this.ctx.acceptWebSocket(server);server.serializeAttachment({id:null,n:0,window:Date.now(),createdAt:Date.now()});await this.persist();return new Response(null,{status:101,webSocket:client});
    }catch(error){return json({error:publicError(error).message},error instanceof UserError?400:503);}
  });}
  webSocketMessage(ws,raw){return this.serial(async()=>{
    let message,before,oldSession;
    try{
      if(typeof raw!=='string'||raw.length>8192)throw Error('消息过大。');
      const session=ws.deserializeAttachment();oldSession={...session};
      if(Date.now()-session.window>10000){session.window=Date.now();session.n=0;}if(++session.n>60)throw Error('操作过于频繁。');ws.serializeAttachment(session);
      message=JSON.parse(raw);rejectCommunication(this.siteEdition,message);if(!await this.check())throw Error(this.room?.record.closeReason || '房间已关闭。');before=structuredClone(this.room.record);session.lastSeen=Date.now();ws.serializeAttachment(session);
      if(!session.id){
        if(message.type!=='hello')throw Error('请先加入房间。');session.id=this.room.join(await fingerprint(message.token),message.name,Date.now(),message.nicknameId);ws.serializeAttachment(session);
        this.room.presence(this.online());await this.persist();
        for(const other of this.peers())if(other!==ws && other.deserializeAttachment().id===session.id){this.send(other,{type:'replaced'});other.close(4001,'Session replaced');}
        this.broadcast();return;
      }
      if(message.type==='sync'){this.room.presence(this.online());await this.persist();this.broadcast();return;}
      if(message.type!=='action')throw Error('消息类型无效。');
      const ack=this.room.handle(session.id,message);
      if(message.action?.type==='leave'){session.id=null;ws.serializeAttachment(session);}
      this.room.presence(this.online());await this.persist();this.send(ws,ack);this.broadcast();if(message.action?.type==='leave')ws.close(1000,'Left room');
    }catch(error){
      if(before){this.room.record=before;if(oldSession)ws.serializeAttachment({...ws.deserializeAttachment(),id:oldSession.id});}
      const fatal=!ws.deserializeAttachment()?.id || this.room?.record.closed;this.send(ws,{type:'error',id:typeof message?.id==='string'?message.id.slice(0,80):undefined,...publicError(error),fatal});if(fatal)ws.close(1008,'Join failed');else this.broadcast();
    }
  });}
  webSocketClose(ws){return this.serial(async()=>{if(!this.room)return;const before=structuredClone(this.room.record);try{this.room.presence(this.online(ws));await this.persist();}catch{this.room.record=before;throw Error('ROOM_PRESENCE_COMMIT_FAILED');}this.broadcast();});}
  webSocketError(ws){ws.close(1011,'Connection error');return this.webSocketClose(ws);}
  alarm(){return this.serial(async()=>{
    if(!this.room){
      const storage=this.ctx.storage, now=Date.now();
      this.rateAlarm=false;
      const rates=await storage.list({prefix:'rate:'});
      for(const [key,rate] of rates){
        if(Math.max(rate.until,rate.createUntil||0)<=now)await storage.delete(key);
        else this.rateAlarm=true;
      }
      if(this.rateAlarm)await storage.setAlarm(now+60_000);
      return;
    }
    if(this.siteEdition!=='cn')this.moderation=pruneModeration(this.moderation||emptyModeration());
    for(const ws of this.ctx.getWebSockets())if(ws.readyState===1){if(!ws.deserializeAttachment()?.id && Date.now()-(ws.deserializeAttachment()?.createdAt??0)>=10000)ws.close(1008,'Authentication required');else if(ws.deserializeAttachment()?.id && Date.now()-this.seen(ws)>=90000)ws.close(4000,'Heartbeat timeout');}
    const before=structuredClone(this.room.record);try{this.room.presence(this.online(),Date.now(),true);if(before.revision===this.room.record.revision && !this.room.record.closed && this.peers().length && this.room.nextBot())this.room.tick();await this.persist();}catch{this.room.record=before;throw Error('ROOM_ALARM_COMMIT_FAILED');}this.broadcast();
  });}
}
