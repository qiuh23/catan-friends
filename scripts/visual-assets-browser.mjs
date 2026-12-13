import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {openFixture} from './map-first-fixture.js';

// Run against `npm run dev`, TEST_URL=http://127.0.0.1:5175. This instrumented
// response is test-only: no debug globals are shipped in the production app.
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:process.env.BROWSER_CHANNEL?{channel:process.env.BROWSER_CHANNEL}:{})});
const out='test-results/v10',errors=[],results=[];await mkdir(out,{recursive:true});
async function instrument({failure=false}={}) {
  return {async newContext(options){
    const context=await browser.newContext(options);
    await context.route('**/src/board3d.js*',async route=>{const response=await route.fetch(),source=await response.text();assert.ok(source.includes('export class Board {'));await route.fulfill({response,body:source.replace('export class Board {','class ActualBoard {')+'\nexport class Board extends ActualBoard { constructor(...args){ super(...args); window.__visualBoard=this; } }'});});
    if(failure)await context.route('**/assets/v10/**/*.glb',route=>route.abort('failed'));
    const original=context.newPage.bind(context);context.newPage=async()=>{const page=await original();page.on('console',message=>{if(message.type()==='error'&&!failure)errors.push(message.text());});return page;};
    return context;
  }};
}
try {
  for(const count of [4,6])for(const viewport of [{width:1366,height:768},{width:390,height:844},{width:844,height:390}]){
    const client=await openFixture(await instrument(),{count,viewport,touch:viewport.width!==1366,reducedMotion:'reduce',errors});
    const {page}=client;
    await page.waitForFunction(()=>{
      const b=window.__visualBoard,models=JSON.parse(b?.renderer.domElement.dataset.models||'{}');
      return models.version===10&&models.ports&&models.tiles===b.board.tiles.length&&models.pending===0
        &&b.livingIsland.blades&&b.livingIsland.ships;
    });
    const key=`${count}-${viewport.width}x${viewport.height}`;
    for(const phase of ['day','dusk','night'])for(const weather of ['clear','overcast']){
      await page.evaluate(({phase,weather})=>window.__visualBoard.setEnvironment({phase,weather}),{phase,weather});
      await page.waitForTimeout(150);await page.screenshot({path:`${out}/${key}-${phase}-${weather}.png`});
    }
    const result=await page.evaluate(()=>{
      const b=window.__visualBoard,stats=()=>({...b.renderer.info.memory,programs:b.renderer.info.programs.length});
      const chips=b.land.getObjectByName('number-disk'),numbered=b.board.tiles.filter(t=>t.number).length;
      const landmarkMeshes=b.land.children.filter(mesh=>mesh.name.startsWith('PortLandmark:'));
      const landmarks=[...new Set(b.board.ports.map(port=>port.resource))].map(resource=>{
        const meshes=landmarkMeshes.filter(mesh=>mesh.name==='PortLandmark:'+resource);
        return {resource,loaded:meshes.every(mesh=>mesh.userData.blender),counts:meshes.map(mesh=>mesh.count),
          expected:b.board.ports.filter(port=>port.resource===resource).length};
      });
      b.setEnvironment({phase:'day'});b.renderer.render(b.scene,b.camera);const before=stats();
      b.refreshModels=true;b.set(b.latestState,b.mode);b.renderer.render(b.scene,b.camera);const steady=stats();
      for(let i=0;i<8;i++){b.refreshModels=true;b.set(b.latestState,b.mode);b.renderer.render(b.scene,b.camera);}
      const after=stats();
      b.setQuality({lowPower:true});const low={shadows:b.renderer.shadowMap.enabled,sky:b.environment.sky.getState().lowQuality};
      b.setQuality({lowPower:false});
      b.camera.position.set(8,Math.cos(1.12)*10,Math.sin(1.12)*10);b.camera.lookAt(b.controls.target);b.invalidate();
      return {before,steady,after,low,numbered,disks:chips?.count,landmarks,ports:b.board.ports.length,
        smokeVisible:b.livingIsland.smoke.visible,ships:b.livingIsland.ships.meshes[0].count,
        stats:JSON.parse(b.renderer.domElement.dataset.renderStats),models:JSON.parse(b.renderer.domElement.dataset.models)};
    });
    assert.equal(result.steady.geometries,result.before.geometries,`geometries grew after rebuild: ${key}`);
    assert.equal(result.steady.textures,result.before.textures,`textures grew after rebuild: ${key}`);
    assert.ok(result.steady.programs<=result.before.programs,`programs grew after rebuild: ${key}`);
    assert.deepEqual(result.after,result.steady,`resources grew across repeated rebuilds: ${key}`);assert.equal(result.low.shadows,false);assert.equal(result.low.sky,true);
    assert.equal(result.models.tier,'lod');assert.equal(result.disks,result.numbered);assert.equal(result.landmarks.reduce((total,landmark)=>total+landmark.counts[0],0),result.ports);
    for(const landmark of result.landmarks){
      assert.equal(landmark.loaded,true);
      assert.equal(landmark.counts.length,landmark.resource==='any'?2:1);
      assert.ok(landmark.counts.every(count=>count===landmark.expected));
    }
    assert.equal(result.ships,count===6?3:2);assert.equal(result.smokeVisible,false);
    await page.screenshot({path:`${out}/${key}-low-angle.png`});results.push({key,...result});await client.context.close();
  }
  const fallback=await openFixture(await instrument({failure:true}),{count:6,reducedMotion:'reduce',errors});
  await fallback.page.waitForFunction(()=>{
    const data=window.__visualBoard?.renderer.domElement.dataset;
    return data?.modelLoad&&JSON.parse(data.models||'{}').pending===0;
  });
  const fallbackStats=await fallback.page.evaluate(()=>{
    const b=window.__visualBoard,landmarks=b.land.children.filter(mesh=>mesh.name.startsWith('PortLandmark:'));
    return {models:JSON.parse(b.renderer.domElement.dataset.models),load:JSON.parse(b.renderer.domElement.dataset.modelLoad),
      loadedLandmarks:landmarks.filter(mesh=>mesh.userData.blender).length,children:b.land.children.length,ports:b.board.ports.length,landmarks:landmarks.reduce((total,mesh)=>total+mesh.count,0)};
  });
  assert.equal(fallbackStats.models.tiles,0);assert.ok(fallbackStats.load.failed.length>0);assert.ok(fallbackStats.children>0);
  assert.equal(fallbackStats.models.version,10);assert.equal(fallbackStats.loadedLandmarks,0);
  assert.equal(fallbackStats.landmarks,fallbackStats.ports);
  await fallback.page.screenshot({path:`${out}/fallback.png`});await fallback.context.close();
  assert.deepEqual(errors,[]);await writeFile(`${out}/results.json`,JSON.stringify({results,fallbackStats,errors},null,2));console.log(JSON.stringify({results,fallbackStats,errors},null,2));
} finally {await browser.close();}
