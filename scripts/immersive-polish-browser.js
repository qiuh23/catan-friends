import {chromium,webkit} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {openPolishFixture,polishGame,polishURL} from './immersive-polish-fixture.js';
import {clickStageMenuItem,openStagePanel,closeStagePanel,toggleBoard,openCreateDialog} from './browser-stage-helpers.js';

const errors=[],results=[],engines=process.env.POLISH_ENGINE?[[process.env.POLISH_ENGINE,process.env.POLISH_ENGINE==='webkit'?webkit:chromium]]:[['chromium',chromium],['webkit',webkit]];
await mkdir('test-results/immersive-polish',{recursive:true});
async function shot(page,name){const path=`test-results/immersive-polish/${name}.png`;await page.screenshot({path,fullPage:true,scale:'css'});results.push({name,path});console.log(name);}
async function viewportFits(page,selector){
  const report=await page.evaluate(selector=>({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight,panels:[...document.querySelectorAll('#left-panel,#right-panel')].map(el=>({display:getComputedStyle(el).display,rect:el.getBoundingClientRect().toJSON()})),controls:[...document.querySelectorAll(selector)].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden').map(el=>({name:el.getAttribute('aria-label')||el.textContent,rect:el.getBoundingClientRect().toJSON()}))}),selector);
  assert.ok(report.scrollWidth<=report.width+1&&report.scrollHeight<=report.height+1,`main page scrolls: ${JSON.stringify(report)}`);
  assert.ok(report.panels.every(p=>p.display==='none'||!p.rect.width||!p.rect.height),'large persistent side panel remains');
  for(const c of report.controls)assert.ok(c.rect.left>=-1&&c.rect.top>=-1&&c.rect.right<=report.width+1&&c.rect.bottom<=report.height+1,`control outside viewport: ${JSON.stringify(c)}`);
  return report;
}
const overlaps=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
async function checkCompactHud(page) {
  const {controls,width,scrollWidth}=await viewportFits(page,'#stage-menu-toggle,#camera-toolbar button,.player-circle,.stage-primary .lobby-return-button,.room-code-chip');
  assert.equal(controls.length,12,'expected six players and six toolbar controls');
  assert.ok(scrollWidth<=width,'horizontal overflow');
  for (const [index,{name,rect}] of controls.entries()) {
    assert.ok(rect.width>=44&&rect.height>=44,`small touch target: ${name}`);
    for(const other of controls.slice(index+1))assert.ok(!overlaps(rect,other.rect),`overlapping touch targets: ${name} / ${other.name}`);
  }
}
async function checkCostFrame(page, screenshot) {
  await toggleBoard(page,'切换二维棋盘');
  const svg=page.locator('#board > svg');
  const before=await svg.getAttribute('viewBox');
  await page.locator('[data-build="development"]').click();
  const cost=page.locator('.build-cost');
  await cost.waitFor();
  assert.notEqual(await svg.getAttribute('viewBox'),before,'build-cost inspection did not reframe the board');
  const popup=await cost.evaluate(el=>el.getBoundingClientRect().toJSON());
  const targets=await page.locator('[data-port-label], .player-circle').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().toJSON()));
  assert.ok(targets.length>6,'port labels are missing');
  assert.ok(targets.every(rect=>!overlaps(popup,rect)),'cost popover obscures a port or player');
  await shot(page,screenshot);
  await cost.locator('[data-action="closeCost"]').click();
  assert.equal(await svg.getAttribute('viewBox'),before,'closing build costs did not restore the board frame');
}
async function outside(page,id='#stage-dialog'){
  const point=await page.locator(id).evaluate(el=>{const r=el.getBoundingClientRect();for(const p of [{x:2,y:2},{x:innerWidth-2,y:2},{x:2,y:innerHeight-2},{x:innerWidth-2,y:innerHeight-2}])if(p.x<r.left||p.x>r.right||p.y<r.top||p.y>r.bottom)return p;return null;});
  assert.ok(point,'dialog covers every backdrop corner');await page.mouse.click(point.x,point.y);
}
async function waitPhase(client,phase){await client.page.waitForFunction(phase=>document.querySelector('#table')?.classList.contains(phase==='lobby'?'waiting':'playing'),phase);}

for(const [engine,type] of engines){
  const browser=await type.launch({headless:true,...(process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
  try{
    for(const [name,viewport,touch] of [
      ['desktop',{width:1366,height:768},false],['narrow-portrait',{width:320,height:568},true],['short-landscape',{width:667,height:320},true],
    ]){
      const client=await openPolishFixture(browser,{count:6,viewport,touch,errors});
      if(touch)await checkCompactHud(client.page);
      await checkCostFrame(client.page,`${engine}-cost-${name}`);
      await client.context.close();
    }
    for(const [name,viewport,touch] of (process.env.POLISH_PHASE==='game'?[]:[['desktop',{width:1366,height:768},false],['portrait',{width:390,height:844},true],['short-landscape',{width:667,height:320},true]])){
      const context=await browser.newContext({viewport,hasTouch:touch,isMobile:touch}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(polishURL);await page.locator('#board canvas[data-camera]').waitFor();
      await viewportFits(page,'#home-dock button,#home-rooms-details > summary,.topbar a,.topbar button');await shot(page,`${engine}-home-${name}`);
      await openCreateDialog(page,'保留昵称');
      const create=page.locator('#create-dialog');
      assert.equal(await create.locator('input[name="create-count"]').count(),0,'friend room still asks users to predict count');
      await page.locator('#create-title').click();
      assert.ok(await create.isVisible(),'inside click dismissed creation');
      await page.locator('#create-friendlyRobber').check();await page.locator('#create-harbormaster').check();
      await outside(page,'#create-dialog');await create.waitFor({state:'hidden'});
      assert.equal(await page.locator('#home-dock #nickname').inputValue(),'保留昵称');

      const practiceTrigger=page.locator('#home-dock').getByRole('button',{name:'单人练习',exact:true});
      await practiceTrigger.click();
      await page.locator('label[for="practice-count-6"]').click();
      await page.locator('#practice-friendlyRobber').check();
      assert.ok(await page.locator('#practice-count-6').isChecked());
      assert.equal(await page.locator('dialog[open]').count(),1,'practice opened over another dialog');
      await shot(page,`${engine}-practice-config-${name}`);
      await outside(page,'#practice-dialog');await page.locator('#practice-dialog').waitFor({state:'hidden'});
      await page.waitForFunction(()=>document.activeElement?.dataset.action==='homePractice');
      await page.locator('#home-dock [data-action="openCreate"]').click();
      assert.ok(await page.locator('#create-friendlyRobber').isChecked());
      assert.ok(await page.locator('#create-harbormaster').isChecked());
      await page.keyboard.press('Escape');await create.waitFor({state:'hidden'});await context.close();
      for(const count of [3,4,5,6]){
        const client=await openPolishFixture(browser,{count,phase:'lobby',viewport,touch,errors}),p=client.page;
        await waitPhase(client,'lobby');await viewportFits(p,'#play-dock button,#stage-tools button,#player-orbit button');assert.ok(await p.locator('#play-dock [data-action="start"]').isVisible(),'start is hidden');assert.equal(await p.locator('#play-dock [data-action="start"]').isDisabled(),false);
        assert.equal(await p.locator('.waiting-banner > strong').innerText(),`私密房间 · ${count} / 6 人`);await shot(p,`${engine}-lobby-${count}-${name}`);
        if(name==='portrait'){
          await p.locator('#play-dock [data-action="start"]').click();await p.waitForFunction(()=>document.querySelector('#table').classList.contains('playing')&&!document.querySelector('#table').classList.contains('waiting'));
          assert.equal(client.game.board.tiles.length,count>4?30:19);assert.equal(client.game.deck.length,count>4?34:25);assert.equal(client.game.options.friendlyRobber,true);assert.equal(client.game.options.harbormaster,true);
          await viewportFits(p,'#play-dock button,#stage-tools button,#player-orbit button');await shot(p,`${engine}-setup-${count}-${name}`);
          if(count===6){
            await p.locator('#board canvas').focus();await p.keyboard.press('+');await p.waitForTimeout(80);await shot(p,`${engine}-sites-3d-portrait`);
            await toggleBoard(p,'切换二维棋盘');await p.locator('#board>svg').focus();await p.keyboard.press('+');
            await p.locator('#board>svg').evaluate(svg=>{const center={x:innerWidth/2,y:innerHeight/2},sites=[...svg.querySelectorAll('[data-id]')].map(el=>({el,rect:el.getBoundingClientRect()})).filter(({rect:r})=>r.left>10&&r.right<innerWidth-10&&r.top>210&&r.bottom<innerHeight-100);sites.sort((a,b)=>Math.hypot(a.rect.x-center.x,a.rect.y-center.y)-Math.hypot(b.rect.x-center.x,b.rect.y-center.y));sites[0]?.el.focus();});
            await shot(p,`${engine}-sites-2d-portrait`);
          }
        }
        await client.context.close();
      }
    }
    const tooFew=await openPolishFixture(browser,{count:2,phase:'lobby',errors});assert.ok(await tooFew.page.locator('#play-dock [data-action="start"]').isDisabled());await tooFew.context.close();
    for(const practice of [false,true]){
      const client=await openPolishFixture(browser,{count:6,practice,viewport:{width:667,height:320},touch:true,errors}),{page}=client;
      const roomURL=page.url();assert.equal(new URL(roomURL).searchParams.get('room'),'ABC234');
      const pause=page.locator('#stage-menu [data-action="pauseGame"]');
      assert.equal(await pause.count(),1,'host pause is present in the overflow menu');
      assert.equal(await pause.isVisible(),false,'host pause is hidden while the menu is closed');
      await clickStageMenuItem(page,'pauseGame');await page.locator('[data-action="confirmRoomDialog"]').click();await page.waitForFunction(()=>document.querySelector('#turn-banner').textContent.includes('暂停'));
      assert.ok(client.paused);assert.equal(await page.locator('#board canvas').getAttribute('data-site-shape'),'');await viewportFits(page,'#stage-tools button,#play-dock button,#player-orbit button');await shot(page,`${engine}-${practice?'practice':'human'}-paused-short-landscape`);
      await page.locator('#stage-dialog [data-action="resumeGame"]').click();await page.waitForFunction(()=>!document.querySelector('#turn-banner').textContent.includes('暂停'));assert.equal(client.paused,false);assert.equal(client.game.phase,'action');
      assert.equal(page.url(),roomURL,'first room overlay cleanup changed the room URL');
      await openStagePanel(page,'openChat');await page.locator('#chat-input').fill('不会丢失的聊天草稿');await page.locator('#room-chat-title').click();assert.ok(await page.locator('#room-chat').isVisible());assert.equal(await page.locator('#stage-dialog[open]').count(),0);await outside(page,'#room-chat');await page.locator('#room-chat').waitFor({state:'hidden'});
      await openStagePanel(page,'openChat');assert.equal(await page.locator('#chat-input').inputValue(),'不会丢失的聊天草稿');client.chat('同步的新消息');await page.waitForTimeout(60);assert.equal(await page.locator('#chat-input').inputValue(),'不会丢失的聊天草稿');
      await page.locator('#room-chat [data-action="report"]').click();await page.locator('#report-dialog[open]').waitFor();await outside(page,'#report-dialog');assert.ok(await page.locator('#room-chat').isVisible(),'closing the top report also closed chat');assert.equal(await page.locator('#chat-input').inputValue(),'不会丢失的聊天草稿');
      await page.goBack();await page.locator('#room-chat').waitFor({state:'hidden'});assert.equal(page.url(),roomURL,'system Back lost the current room URL');await openStagePanel(page,'openChat');assert.equal(await page.locator('#chat-input').inputValue(),'不会丢失的聊天草稿','system Back lost chat draft');await closeStagePanel(page);assert.equal(page.url(),roomURL,'closing room dialog returned to a stale URL');
      await page.locator('[data-action="trade"]:visible').click();await page.locator('.resource-pick[data-side="give"][data-resource="wood"]').click();await page.locator('.resource-pick[data-side="want"][data-resource="brick"]').click();await page.locator('.resource-pick[data-side="want"][data-resource="brick"]').click();await outside(page);assert.equal(client.actions.filter(a=>a.type==='offerTrade').length,0);await page.locator('[data-action="trade"]:visible').click();assert.equal(await page.locator('.exchange-body>.exchange-resources:nth-child(2) .exchange-card.wood output').textContent(),'1');assert.equal(await page.locator('.exchange-body>.exchange-resources:last-child .exchange-card.brick output').textContent(),'2');await closeStagePanel(page);
      client.set(polishGame(6,{phase:'discard'}));await page.locator('#discard-form').waitFor();await page.locator('#discard-wood').fill('2');await outside(page);assert.ok(await page.locator('#discard-form').isVisible(),'required discard disappeared on backdrop');assert.equal(await page.locator('#discard-wood').inputValue(),'2');assert.equal(client.actions.filter(a=>a.type==='discard').length,0);assert.equal(client.game.phase,'discard');await shot(page,`${engine}-${practice?'practice':'human'}-required-discard`);
      await page.locator('#stage-dialog').getByRole('button',{name:'暂收看盘面',exact:true}).click();
      await page.locator('#stage-dialog').waitFor({state:'hidden'});
      await page.locator('#turn-banner').getByRole('button',{name:'继续弃牌',exact:true}).click();
      assert.equal(await page.locator('#discard-wood').inputValue(),'2');await client.context.close();
    }
    const peer=await openPolishFixture(browser,{count:4,me:'p1',errors});assert.equal(await peer.page.locator('#stage-tools [data-action="pauseGame"]').count(),0);peer.setPaused(true);await peer.page.waitForTimeout(60);assert.equal(await peer.page.locator('[data-action="resumeGame"]').count(),0);await peer.context.close();
    const result=await openPolishFixture(browser,{count:6,phase:'finished',viewport:{width:390,height:844},touch:true,errors});
    await result.page.locator('#stage-tools .room-code-chip').waitFor();
    await openStagePanel(result.page,'openResult');
    await shot(result.page,`${engine}-result-portrait`);
    await result.page.getByRole('button',{name:'再来一局',exact:true}).click();await waitPhase(result,'lobby');await viewportFits(result.page,'#play-dock button,#stage-tools button,#player-orbit button');assert.equal(result.game.phase,'lobby');assert.equal(result.game.options.friendlyRobber,true);assert.equal(await result.page.locator('#stage-dialog[open]').count(),0,'result dialog remained over the rematch lobby');await shot(result.page,`${engine}-rematch-lobby`);await result.page.locator('#play-dock [data-action="start"]').click();await result.page.waitForFunction(()=>!document.querySelector('#table').classList.contains('waiting'));assert.equal(result.game.phase,'setup-settlement');assert.equal(result.game.board.tiles.length,30);await result.context.close();
  }finally{await browser.close();}
}
assert.deepEqual(errors,[]);await writeFile('test-results/immersive-polish/results.json',JSON.stringify({scope:'Local browser viewport/touch protocol fixtures; no physical phone validation',results,errors},null,2));console.log(`Immersive polish acceptance passed: ${results.length} screenshots, lobby 3–6, phone layouts, automatic maps, drafts/dialogs, required decisions, pause permissions, results/rematch.`);
