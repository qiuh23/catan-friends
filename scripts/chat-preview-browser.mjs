import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp,mkdir,rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server/index.js';
import { openCreateDialog, joinInvitedRoom, openStagePanel, closeStagePanel, chatPanelFits } from './browser-stage-helpers.js';
const edition=process.env.SITE_EDITION||'global';
const out='test-results/chat-preview';await mkdir(out,{recursive:true});
const dataDir=await mkdtemp(path.join(os.tmpdir(),'catan-chat-preview-'));
const app=await createServer({port:0,dataDir,siteEdition:edition,development:true,botDelay:10000});
const browser=await chromium.launch({headless:true,args:['--single-process','--no-zygote']}),errors=[];
const a=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'}),b=await browser.newPage();
await a.addInitScript(()=>{const Native=window.WebSocket;window.WebSocket=class extends Native {constructor(...args){super(...args);window.__chatReviewSocket=this;}};});
for(const page of [a,b])page.on('pageerror',e=>errors.push(e.message));
const base=`http://127.0.0.1:${app.port}`;
const shot=async name=>a.screenshot({path:`${out}/${edition}-${name}.png`});
async function send(text){await b.locator('#chat-input').fill(text);await b.locator('#chat-form button').click();await b.getByText(text,{exact:true}).waitFor();}
try{
  await a.goto(base);await openCreateDialog(a,'岛主');if(edition==='cn')assert.equal(await a.locator('#home-dock #nickname').count(),0);await a.locator('#create-room').click();await a.locator('.waiting-banner').waitFor();
  const code=new URL(a.url()).searchParams.get('room');
  await b.goto(`${base}/?room=${code}`);await joinInvitedRoom(b,'远航好友',code);await b.locator('.waiting-banner').waitFor();
  if(edition==='global'){
    await openStagePanel(b,'openChat');await send('候场一起打个招呼');
    const preview=a.locator('.chat-preview button');
    await preview.waitFor();await shot('lobby-preview');await preview.click();
    await chatPanelFits(a);await a.getByText('候场一起打个招呼',{exact:true}).waitFor();
    assert.equal(await preview.isVisible(),false);
    await closeStagePanel(a);await closeStagePanel(b);
  }
  await b.locator('[data-action=ready]').click();await a.locator('[data-action="addBot"]').click();await a.getByRole('button',{name:'开始游戏',exact:true}).click();await a.locator('.turn-banner').waitFor();
  if(edition==='global')await openStagePanel(b,'openChat');
  for(const viewport of [{width:1440,height:900},{width:390,height:844},{width:844,height:390}]){
    await a.setViewportSize(viewport);
    if(edition==='global'){await send(`一起开拓岛屿 ${viewport.width}`);await a.locator('.chat-preview button').waitFor();}
    await a.waitForTimeout(250);await shot(`${viewport.width}-preview`);
    if(edition==='global'){
      assert.equal(await a.locator('.chat-preview button').count(),1);
      const fit=await a.locator('.chat-preview').evaluate(n=>{const r=n.getBoundingClientRect(),b=document.querySelector('#stage-menu-toggle').getBoundingClientRect(),hits=[...document.querySelectorAll('.player-circle,#play-dock,.board-top')].some(e=>{const o=e.getBoundingClientRect();return r.left<o.right&&r.right>o.left&&r.top<o.bottom&&r.bottom>o.top;});return !hits&&r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&Math.hypot(Math.max(b.left-r.right,r.left-b.right,0),Math.max(b.top-r.bottom,r.top-b.bottom,0))<110;});assert.equal(fit,true);
      await openStagePanel(a,'openChat');await chatPanelFits(a);
      const panel=await a.locator('#room-chat').boundingBox(),trigger=await a.locator('#stage-menu-toggle').boundingBox();
      assert.ok(Math.abs(panel.y-(trigger.y+trigger.height+8))<1);
      assert.ok(Math.abs(panel.x+panel.width-trigger.x-trigger.width)<1);
      assert.equal(await a.locator('dialog[open], .chat-unread, .chat-preview:visible').count(),0);
      await shot(`${viewport.width}-panel`);
      await a.locator('#stage-menu-toggle').click();
      assert.equal(await a.locator('#room-chat').count(),0);
    }
    assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight+1),true);
  }
  if(edition==='global'){
    await openStagePanel(a,'openChat');await a.locator('#chat-messages .chat-bubble').first().waitFor();await shot('history');
    const ids=await a.locator('#chat-messages [data-message-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.messageId));assert.equal(ids.length,4);
    assert.equal(await a.locator('#chat-messages').innerText().then(t=>/#\d/.test(t)),false);
    await a.keyboard.press('Escape');assert.equal(await a.locator('#room-chat').count(),0);
    assert.equal(await a.evaluate(()=>document.activeElement.id),'stage-menu-toggle');
    await a.clock.install();await send('自动消失仍保留历史');
    const preview=a.locator('.chat-preview button');
    await preview.focus();await a.clock.fastForward(8500);assert.equal(await preview.isVisible(),true);
    await a.locator('#stage-menu-toggle').focus();await a.clock.fastForward(8500);
    await preview.waitFor({state:'hidden'});
    await a.reload();await openStagePanel(a,'openChat');await a.locator('#chat-messages .chat-bubble').first().waitFor();
    assert.deepEqual((await a.locator('#chat-messages [data-message-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.messageId))).slice(0,ids.length),ids);
    await closeStagePanel(a);
    await a.context().setOffline(true);await a.evaluate(()=>window.__chatReviewSocket.close());await a.locator('.turn-description.connection-warning').filter({hasText:'正在重连'}).waitFor();
    await new Promise(resolve=>setTimeout(resolve,2100));await send('重连期间历史不弹出');
    await a.context().setOffline(false);await a.locator('.turn-banner .turn-description:not(.connection-warning)').waitFor();
    assert.equal(await a.locator('.chat-preview').isVisible(),false);
    await openStagePanel(a,'openChat');await a.getByText('重连期间历史不弹出',{exact:true}).waitFor();await closeStagePanel(a);
    await new Promise(resolve=>setTimeout(resolve,2100));await send('重连后的新消息');await a.locator('.chat-preview button').waitFor();assert.match(await a.locator('.chat-preview').innerText(),/重连后的新消息/);
  } else assert.equal(await a.locator('[data-action="openChat"],.chat-preview,#room-chat,#chat-input,.chat-unread').count(),0);
  assert.deepEqual(errors,[]);console.log(`${edition}: chat preview, history and responsive panel captures passed.`);
}finally{await browser.close();await app.close();await rm(dataDir,{recursive:true,force:true});}
