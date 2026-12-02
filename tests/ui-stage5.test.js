import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import postcss from 'postcss';
import {createServer} from 'vite';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {fixture} from '../scripts/map-first-fixture.js';
import {viewFor} from '../shared/game.js';
import {Board} from '../src/board3d.js';
import {icon} from '../src/icons.js';
import {BoardAssets} from '../src/terrain.js';
import {createRobberHighlight} from '../src/visuals/robber.js';
const read = file => readFileSync(new URL('../'+file, import.meta.url), 'utf8');
const css = file => postcss.parse(read('src/'+file));
const uiStyles = ['tokens.css', ...readdirSync(new URL('../src/styles',import.meta.url)).map(file=>'styles/'+file)];
const rule = (file, selector) => {
  const values = {};
  css(file).walkRules(r => {
    if(r.selectors.includes(selector)) r.walkDecls(d => {values[d.prop] = d.value;});
  });
  return values;
};

test('home dock uses parchment grain, a chart inset and panel tokens', () => {
  const dock = rule('styles/home.css','#home-dock');
  assert.equal(dock['background-color'],'var(--ui-surface)');
  assert.equal(dock['background-image'],'var(--paper-grain)');
  assert.equal(dock['box-shadow'],'var(--chart-inset), var(--shadow-2)');
  assert.equal(dock['border-radius'],'var(--radius-panel)');
});

test('daylight and candlelight text meet WCAG contrast targets', () => {
  const tokens = rule('tokens.css',':root');
  const luminance = (name) => {
    const hex = tokens[name];
    assert.match(hex,/^#[\da-f]{6}$/i,name);
    return [.2126,.7152,.0722].reduce((sum,weight,i) => {
      const channel = parseInt(hex.slice(1+i*2,3+i*2),16)/255;
      const linear = channel<=.04045 ? channel/12.92 : ((channel+.055)/1.055)**2.4;
      return sum+weight*linear;
    },0);
  };
  for(const [ink,paper,minimum] of [
    ['--ink','--paper',7],['--ink','--surface-alt',7],
    ['--ink','--paper-night',7],['--ink','--surface-alt-night',7],
    ['--muted','--paper',4.5],['--muted-night','--paper-night',4.5],
    ['--on-accent','--accent',4.5],
  ]) {
    const [darker,lighter] = [luminance(ink),luminance(paper)].sort((a,b)=>a-b);
    const ratio = (lighter+.05)/(darker+.05);
    assert.ok(ratio>=minimum,`${ink} on ${paper}: ${ratio.toFixed(2)}:1 (minimum ${minimum}:1)`);
  }
});

test('primary action wax seals use accent colors and compress the tactile bottom lip', () => {
  for(const [file,selector] of [['styles/base.css','button.primary'],['styles/home.css','.home-actions .primary']]) {
    const primary = rule(file,selector);
    assert.equal(primary.background,'var(--accent)',selector);
    assert.equal(primary.color,'var(--on-accent)',selector);
    assert.match(primary['box-shadow'],/(?:^|,\s*)0 3px 0 var\(--accent-deep\)(?:,|$)/,selector);
    const pressed = rule(file,selector+':active:not(:disabled)');
    assert.equal(pressed.transform,'translateY(2px)',selector);
    assert.match(pressed['box-shadow'],/(?:^|,\s*)0 1px 0 var\(--accent-deep\)(?:,|$)/,selector);
  }
});

test('Noto Serif SC covers turn titles, dialog headers, awards, results and tabletop numbers', () => {
  assert.match(rule('tokens.css',':root')['--font-display'],/^"Noto Serif SC",/);
  for(const [file,selectors] of [
    ['styles/table.css',['.at-table .turn-banner strong']],
    ['styles/overlays.css',['dialog .dialog-heading h2','#stage-dialog-title']],
    ['styles/home.css',['.create-heading h2','#practice-title']],
    ['styles/commerce.css',['.award-progress h3','.award-progress h3 > b']],
    ['styles/table.css',[
      '.waiting-banner > strong',
      '.winner h2','.result-ranking li > strong','.at-table .resource-card > strong',
      '.at-table .hand-entry b','.at-table .circle-score','.at-table .dice-pair > b','.game-goal > strong',
    ]],
  ]) {
    for(const selector of selectors) assert.equal(rule(file,selector)['font-family'],'var(--font-display)',selector);
  }
});

test('tabletop icons retain their etched details and shared stroke width', () => {
  const details = {
    settlement: 'M16.5 4.5v3.1', // Chimney
    city: 'M3.5 11.5V9h2v1.2h2V9h2v2.5', // Battlements
    road: 'M9.2 7.5h5.6 M7.6 12.2h8.8', // Stepped pavers
    development: 'M17.5 15.8a2.6 2.6', // Wax seal
    trade: 'M6.2 7.5 3.6 13.2h5.2Z', // Hanging pan
    focus: 'M12 5.2 13.9 10.1 18.8 12', // Compass rose
    follow: 'M15.8 8.2l-2.3 5.3-5.3 2.3', // Directional needle
  };
  const artwork = new Set();
  for(const [name,detail] of Object.entries(details)) {
    const svg = icon(name);
    assert.match(svg,/stroke-width="1\.65"/,name);
    const path = svg.match(/<path d="([Mm][^"]+)"\/>/)?.[1];
    assert.ok(path?.includes(detail),`${name} is missing its etched detail`);
    assert.ok(!artwork.has(path),`${name} must have its own path`);
    artwork.add(path);
  }
});

test('UI styles have no backdrop filtering', () => {
  for(const file of uiStyles) css(file).walkDecls(/^(?:-webkit-)?backdrop-filter$/i,decl => {
    assert.fail(`${file}:${decl.source.start.line} uses ${decl.prop}`);
  });
});

test('scene atmosphere progresses in quantized steps and skips duplicate DOM writes', (t) => {
  const warmthWrites = [], atmosphereWrites = [];
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:{
    style:{setProperty:(name,value) => warmthWrites.push([name,value])},
    dataset:{set sceneAtmosphere(value) { atmosphereWrites.push(value); }},
  }}});
  t.after(() => {
    if(oldDocument) Object.defineProperty(globalThis,'document',oldDocument);
    else delete globalThis.document;
  });
  const board = Object.create(Board.prototype);
  const steps = [
    [-.1,0,'day'],[.23,.24,'day'],[.25,.26,'dusk'],[.52,.52,'dusk'],
    [.71,.72,'night'],[1.1,1,'night'],[.52,.52,'dusk'],[0,0,'day'],
  ];
  for(const [i,[input,value,phase]] of steps.entries()) {
    board.syncUiAtmosphere(input);
    assert.deepEqual(warmthWrites[i],['--scene-warmth',String(value)]);
    assert.equal(atmosphereWrites[i],phase);
    const sameStep = value+.004;
    board.syncUiAtmosphere(sameStep);
    assert.equal(warmthWrites.length,i+1,`style writes at warmth ${sameStep}`);
    assert.equal(atmosphereWrites.length,i+1,`dataset writes at warmth ${sameStep}`);
  }

  const tokens = rule('tokens.css',':root');
  for(const name of ['paper','paper-raised','paper-edge','surface-alt','line','brass','muted']) {
    assert.equal(tokens['--ui-'+name],`color-mix(in oklab, var(--${name}), var(--${name}-night) calc(var(--scene-warmth) * 100%))`);
  }
});

test('turn identity, unavailable cards and semantic trade states use existing tokens', () => {
  const banner = rule('styles/table.css','.at-table .turn-banner');
  assert.equal(banner['border-left'],'3px solid var(--muted)');
  assert.equal(banner['box-shadow'],'var(--shadow-2)');
  assert.equal(rule('styles/table.css','.at-table .turn-banner.your-turn')['border-left-color'],'var(--player)');
  assert.equal(rule('styles/table.css','.at-table .resource-card')['background-color'],'var(--ui-paper)');
  for(const file of ['styles/table.css']) css(file).walkRules(r => {
    if(/\.resource-card\s*>\s*strong$/.test(r.selector)) r.walkDecls('font-size',d => assert.equal(d.value,'18px'));
    if(/^\.resource-card(?:\.\w+)?$/.test(r.selector)) r.walkDecls('background',d => assert.equal(d.value,'var(--paper)'));
  });
  assert.equal(rule('styles/table.css','.at-table .resource-card > strong')['font-weight'],'700');
  assert.equal(rule('styles/table.css','.at-table .resource-card.unavailable').filter,'saturate(.4)');
  assert.equal(rule('styles/table.css','.at-table .resource-card.unavailable > strong').color,'var(--muted)');
  assert.equal(rule('styles/commerce.css','.exchange-tabs button[aria-pressed=true]')['box-shadow'],'inset 0 -2px var(--accent)');
  for(const [state,color] of [['ready','wood'],['unavailable','brick']]) {
    const value = rule('styles/commerce.css',`.trade-${state} > :is(.exchange-preview, .exchange-reason)`);
    assert.equal(value.color,`var(--${color})`);
    assert.equal(value.background,`color-mix(in srgb, var(--${color}) 10%, transparent)`);
  }
});

test('five trade columns fit independent 44px targets; footer remains in the scroll flow', () => {
  const button = rule('styles/commerce.css','.exchange-card .exchange-stepper button');
  for(const dimension of ['width','min-width','height','min-height']) assert.equal(button[dimension],'var(--touch-size)');
  assert.equal(button['border-radius'],'50%'); assert.match(button.background,/32px 32px/);
  assert.equal(rule('styles/commerce.css','.exchange-stepper').display,'grid');
  assert.equal(rule('styles/commerce.css','.exchange-footer').position,'static','no sticky footer can cover a stepper');
  assert.equal(rule('styles/overlays.css','#stage-dialog-content')['overflow-y'],'auto');
  assert.equal(rule('styles/overlays.css','#stage-dialog-content')['min-height'],'0');
  // Arithmetic checks the known CSS tracks, not browser text layout or pixels.
  const portraitTrack = ((390-24-2-24)-4*3)/5-2;
  const landscapeTrack = (((600-2-28)-10)/2-4*6)/5-2;
  assert.ok(portraitTrack>=44); assert.ok(landscapeTrack>=44);
  // At 844x390 the two give/want blocks share a row. Every long block and the
  // footer stay in the same min-height:0, overflow-y:auto dialog scroll region.
  assert.match(read('src/styles/commerce.css'),/\.exchange-body:not\(\.current-offer\):not\(\.exchange-empty\)\s*\{[^}]*grid-template-columns: 1fr 1fr/);
  assert.ok(2*44+16*1.6+44 < 390-12,'one landscape picker fits before scrollable headings/footer');
});

test('3D selection and robber ground feedback mirror CSS while retaining depth/picking', () => {
  const board = read('src/board3d.js');
  for(const name of ['marker','outline','selected','feedback']) assert.match(board,new RegExp(`\\['${name}',0xc99b3f,`));
  assert.match(board,/\['robber-feedback',0x493e57,1\]/);
  assert.match(board,/new THREE.Color\('#b8d8d2'\)/);
  assert.match(board,/depthTest:true,depthWrite:false,toneMapped:false/);
  const assets=new BoardAssets(), ring=createRobberHighlight(assets,{x:0,y:.33,z:0,rotationY:0},{x:0,z:0});
  assert.equal(ring.material.color.getHexString(),'493e57'); assert.equal(ring.material.depthTest,true);
  assert.equal(ring.material.depthWrite,false); assert.equal(ring.material.toneMapped,false);
  const hits=[];ring.raycast(null,hits);assert.deepEqual(hits,[]);assets.dispose();
  const colors = new Set(uiStyles.flatMap(file=>read('src/'+file).match(/#[\da-f]{3,8}\b/gi)||[]));
  assert.ok(colors.size<=90,`${colors.size} CSS hex colors`);
});

test('React presentation follows live shortages, turn ownership and every trade restriction without mutating state', async (t) => {
  const server=await createServer({configFile:false,server:{middlewareMode:true,ws:false},optimizeDeps:{noDiscovery:true,include:[]},esbuild:{jsx:'automatic'},define:{__SITE_EDITION__:'"global"'}});
  try {
    const {Hand,Banner,CameraControls}=await server.ssrLoadModule('/src/ui/table.tsx');
    const {TradePanel}=await server.ssrLoadModule('/src/ui/commerce.tsx');
    await t.test('camera follow renders the bespoke icon in every follow state', () => {
      for(const [autoFollow,followPaused] of [[false,false],[true,true],[true,false]]) {
        const html = renderToStaticMarkup(React.createElement(CameraControls,{model:{autoFollow,followPaused}}));
        const followButton = html.match(/<button[^>]*\bid="camera-follow"[^>]*>[\s\S]*?<\/button>/);
        assert.ok(followButton);
        assert.ok(followButton[0].includes(icon('follow','camera-state-icon')));
      }
    });
    const game=fixture(4);game.board.vertices.forEach(v=>{v.owner=null;v.level=0;});
    const state=viewFor(game,'p0');state.room={paused:false};
    const model={state,status:'connected',statusText:'已连接',busy:false,myTurn:true,task:null,selectedBuild:'',inspectedBuild:'',draft:new Map(),tradeView:'bank',tradePage:'compose'};
    const render=Component=>renderToStaticMarkup(React.createElement(Component,{model}));
    const me=state.players.find(p=>p.id===state.me);me.hand.wood=0;me.hand.ore=2;me.hand.wheat=2;
    assert.match(render(Hand),/resource-card wood unavailable/);
    assert.doesNotMatch(render(Hand),/resource-card ore unavailable/);
    model.inspectedBuild='city';assert.match(render(Hand),/resource-card ore unavailable/);
    me.hand.ore=3;assert.doesNotMatch(render(Hand),/resource-card ore unavailable/);
    const before=structuredClone(state);render(Hand);assert.deepEqual(state,before);
    assert.match(render(Banner),/your-turn/);assert.ok(render(Banner).includes(`--player:${state.players[state.turn].color}`));
    model.myTurn=false;assert.doesNotMatch(render(Banner),/your-turn/);model.myTurn=true;
    const available = (yes,action) => {
      const html=render(TradePanel);assert.ok(html.includes(`trade-${yes?'ready':'unavailable'}`));
      const button=html.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>`))[0];
      assert.equal(button.includes('disabled'),!yes);
    };
    me.hand.wood=4;state.bank.ore=1;available(true,'exchangeBank');
    state.bank.ore=0;available(false,'exchangeBank');state.bank.ore=1;
    me.hand.wood=3;available(false,'exchangeBank');me.hand.wood=4;
    model.draft.set('bank-want','wood');available(false,'exchangeBank');model.draft.delete('bank-want');
    for(const key of ['paused','offline','busy']) {
      if(key==='paused')state.room.paused=true;else if(key==='offline')model.status='reconnecting';else model.busy=true;
      available(false,'exchangeBank');state.room.paused=false;model.status='connected';model.busy=false;
    }
    model.tradeView='players';available(false,'publishTrade');
    model.draft.set('give-wood','1');model.draft.set('want-ore','1');available(true,'publishTrade');
    state.turn=1;available(false,'publishTrade');state.turn=0;
    state.pairStep='secondary';available(false,'publishTrade');state.pairStep='primary';
    state.offer={id:'offer-1',from:'p1',give:{ore:1},want:{wood:2}};state.turn=1;model.tradePage='offers';available(true,'acceptTrade');
    me.hand.wood=1;available(false,'acceptTrade');me.hand.wood=4;
    state.offer.from='p0';assert.match(render(TradePanel),/trade-pending/);assert.doesNotMatch(render(TradePanel),/trade-ready/);
    state.offer=null;assert.match(render(TradePanel),/暂无公开报价/);
  } finally { await server.close(); }
});
