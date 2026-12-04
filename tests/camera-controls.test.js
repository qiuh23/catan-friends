import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {boardInteraction} from '../src/board-interaction.js';
import {buildSync} from 'esbuild';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const {outputFiles} = buildSync({entryPoints:['src/ui/table.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',write:false,jsx:'automatic'});
const compiled = {exports:{}};
new Function('require','module','exports',outputFiles[0].text)(createRequire(import.meta.url),compiled,compiled.exports);
const {StageTools} = compiled.exports;
const model = {isHost:true,state:{board:{},phase:'action',room:{paused:false}},status:'connected'};
const render = overrides => renderToStaticMarkup(createElement(StageTools,{model:{...model,...overrides}}));

test('a manual camera shows one reset beside the overflow menu',()=>{
  assert.doesNotMatch(render({cameraMoved:false}),/camera-reset/);
  assert.match(render({cameraMoved:true}),/id="camera-reset"[^>]*aria-label="复位棋盘视角"[^>]*data-action="overview"/);
  assert.doesNotMatch(render({cameraMoved:true,state:{phase:'lobby'}}),/camera-reset/);
});

test('match pause and resume remain independent of the camera reset',()=>{
  for(const paused of [false,true])for(const cameraMoved of [false,true]){
    const html=render({cameraMoved,state:{...model.state,room:{paused}}});
    assert.ok(html.includes(`data-action="${paused?'resumeGame':'pauseGame'}"`));
    assert.ok(html.includes(paused?'继续对局':'暂停对局'));
    assert.equal(html.includes('camera-reset'),cameraMoved);
  }
});

test('a wheel burst fades once and stays active across simultaneous pointer gestures',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const events=[];
  const interaction=boardInteraction({onInteractStart:()=>events.push('start'),onInteractEnd:()=>events.push('end')});
  interaction.wheel();
  t.mock.timers.tick(200);
  interaction.wheel();
  t.mock.timers.tick(259);
  assert.deepEqual(events,['start']);
  interaction.startPointer();
  t.mock.timers.tick(1);
  assert.deepEqual(events,['start']);
  interaction.endPointer();
  assert.deepEqual(events,['start','end']);
  interaction.wheel();
  interaction.dispose();
  t.mock.timers.tick(260);
  assert.deepEqual(events,['start','end','start','end']);
});
