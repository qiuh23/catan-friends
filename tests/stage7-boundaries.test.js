import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInThisContext } from 'node:vm';
import { build } from 'esbuild';
import { Matrix4, Vector3 } from 'three';
import { FlatBoard } from '../src/board.js';
import { act, viewFor } from '../shared/game.js';
import { fixture } from '../scripts/map-first-fixture.js';

import { boardScene } from './fixtures/board-scene.js';
import { installDOM, mockGlobal } from './fixtures/dom.js';

test('2D snapshots retain SVG, port, placement and robber focus across changes', t => {
  const document = installDOM(t), container = document.createElement('div');
  document.body.append(container);
  const selections = [];
  const flat = new FlatBoard(container, target => selections.push(target), () => {});
  const initial = {
    board: fixture(3, {setup: true}).board, players: [{id: 'p0', color: '#08795f'}],
    robber: 0, legal: {road: [0, 1], robber: [1, 2]}, turn: 0, chat: [],
  };
  flat.set(initial, 'road');
  const svg = container.querySelector('svg');
  assert.deepEqual(svg.children.slice(1).map(el => el.dataset.layer || 'feedback'),
    ['terrain', 'robber', 'ports', 'pieces', 'legal', 'feedback']);
  const road = svg.querySelector('[data-id="1"]'), tile = svg.querySelector('[data-tile="1"]');
  const port = svg.querySelector('[data-port="0"]'), arm = port.querySelector('[data-arm-ring]');
  road.focus();

  const next = structuredClone(initial);
  next.legal.road = [1, 2];
  next.board.edges[0].owner = 'p0';
  next.chat.push({text: 'hello'});
  next.turn++;
  flat.set(next, 'road');
  assert.strictEqual(svg, container.querySelector('svg'));
  assert.strictEqual(road, svg.querySelector('[data-id="1"]'));
  assert.strictEqual(tile, svg.querySelector('[data-tile="1"]'));
  assert.strictEqual(document.activeElement, road);
  assert.equal(svg.querySelector('[data-id="0"]'), null);
  assert.ok(svg.querySelector('[data-id="2"]'));
  assert.ok(flat.projectLegalObstacles().length);
  road.onkeydown({key: 'Enter', preventDefault() {}});
  assert.deepEqual(selections.pop(), {kind: 'edge', id: 1});

  port.focus();
  const berth = next.board.vertices[next.board.ports[0].vertices[0]];
  berth.owner = 'p0';
  berth.level = 1;
  flat.set(next, 'road');
  assert.strictEqual(document.activeElement, port);
  assert.strictEqual(svg.querySelector('[data-port="0"]'), port);
  assert.strictEqual(port.querySelector('[data-arm-ring]'), arm);
  assert.equal(arm.getAttribute('r'), '10');
  assert.equal(arm.getAttribute('stroke'), '#08795f');
  const ports = flat.projectPortObstacles();
  assert.equal(ports.length, next.board.ports.length);
  const label = port.querySelector('[data-port-label]').getBoundingClientRect();
  assert.deepEqual(ports[0], {x: label.left - 12, y: label.top - 20, width: 60, height: 29});

  flat.set(next, 'robber');
  assert.strictEqual(svg.querySelector('[data-tile="1"]'), tile);
  assert.equal(tile.getAttribute('tabindex'), '0');
  tile.focus();
  next.robber = 2;
  next.legal.robber = [0, 1];
  flat.set(next, 'robber');
  assert.strictEqual(document.activeElement, tile);
  assert.strictEqual(svg.querySelector('[data-tile="1"]'), tile);
  assert.equal(svg.querySelector('[data-tile="2"]').onclick, null);
  for (const rects of [ports, flat.projectLegalObstacles()]) {
    assert.ok(rects.length);
    for (const {x,y,width,height} of rects) {
      assert.ok([x,y,width,height].every(Number.isFinite));
      assert.ok(width > 0 && height > 0);
    }
  }

  container.clientWidth = 500;
  flat.resize();
  const rebuilt = svg.querySelector('[data-tile="1"]');
  assert.notStrictEqual(rebuilt, tile);
  assert.strictEqual(document.activeElement, rebuilt);
  assert.strictEqual(svg.querySelector('[data-port="0"]'), port);
  flat.set(next, '');
  assert.strictEqual(svg.querySelector('[data-tile="1"]'), rebuilt);
  assert.equal(rebuilt.getAttribute('role'), 'img');
  assert.equal(rebuilt.getAttribute('tabindex'), null);
  assert.equal(rebuilt.onclick, null);
  assert.strictEqual(document.activeElement, svg);
  assert.deepEqual(flat.projectLegalObstacles(), []);
  flat.dispose();
});

test('2D setup keyboard focus moves from settlement to road and then returns to the SVG', t => {
  const document = installDOM(t), container = document.createElement('div');
  document.body.append(container);
  const flat = new FlatBoard(container, () => {}, () => {});
  let game = fixture(3, {setup: true});
  const actor = game.players[game.turn].id;
  const settlement = viewFor(game, actor).legal.settlement[0];
  flat.set(viewFor(game, actor), 'settlement');
  const svg = container.querySelector('svg');
  const vertex = svg.querySelector(`[data-id="${settlement}"]`);
  const checkFocusOnRemoval = node => {
    const remove = node.remove.bind(node);
    node.remove = () => {
      assert.ok(svg.contains(document.activeElement) && !node.contains(document.activeElement));
      remove();
    };
  };
  checkFocusOnRemoval(vertex);
  vertex.focus();

  game = act(game, actor, {type: 'buildSettlement', vertex: settlement});
  assert.equal(game.phase, 'setup-road');
  flat.set(viewFor(game, actor), 'road');
  const road = svg.querySelector('[data-site-shape="road"]');
  assert.ok(road);
  assert.equal(vertex.isConnected, false);
  assert.strictEqual(document.activeElement, road);

  checkFocusOnRemoval(road);
  game = act(game, actor, {type: 'buildRoad', edge: Number(road.dataset.id)});
  assert.notEqual(game.players[game.turn].id, actor);
  flat.set(viewFor(game, actor), '');
  assert.equal(road.isConnected, false);
  assert.strictEqual(document.activeElement, svg);
  flat.dispose();
});

test('3D obstacle projections cover visible labels and legal sites', async t => {
  const {b, state, dispose} = boardScene(27);
  t.after(dispose);
  b.container = {getBoundingClientRect: () => ({left: -12, top: -20, width: b.width + 12, height: b.height + 20})};
  state.legal.road = [0, 1, 2];
  b.set(state, 'road');
  assert.equal(b.projectPortObstacles().length, state.board.ports.length);
  assert.equal(b.projectLegalObstacles().length, state.legal.road.length);
  b.portTargets[0].visible = false;
  assert.equal(b.projectPortObstacles().length, state.board.ports.length - 1);
  for (const {x,y,width,height} of b.projectLegalObstacles()) {
    assert.ok([x,y,width,height].every(Number.isFinite));
    assert.ok(width > 0 && height > 0);
  }
  function assertCovers(rect, mesh, index) {
    const positions = mesh.geometry.attributes.position;
    const instance = new Matrix4();
    if (index != null) mesh.getMatrixAt(index, instance);
    for (let i = 0; i < positions.count; i++) {
      const point = new Vector3().fromBufferAttribute(positions, i).applyMatrix4(instance)
        .applyMatrix4(mesh.matrixWorld).project(b.camera);
      const x = 12 + (point.x + 1) * b.width / 2, y = 20 + (1 - point.y) * b.height / 2;
      assert.ok(x >= rect.x - .001 && x <= rect.x + rect.width + .001, 'marker protrudes horizontally');
      assert.ok(y >= rect.y - .001 && y <= rect.y + rect.height + .001, 'marker protrudes vertically');
    }
  }
  b.selectSite({kind: 'edge', id: state.legal.road[0]});
  const [road] = b.projectLegalObstacles();
  for (const mesh of b.selectionLayer.children) assertCovers(road, mesh);

  state.legal.city = [state.legal.settlement[0]];
  for (const mode of ['settlement', 'city']) {
    b.set(state, mode);
    b.selectSite({kind: 'vertex', id: state.legal[mode][0]});
    b.siteOccluders = () => [];
    b.siteOcclusion = point => point.y < .4 ? 'surface' : '';
    b.refreshSiteHints();
    const [site] = b.projectLegalObstacles();
    for (const mesh of b.selectionLayer.children.filter(mesh => mesh.userData.marker)) assertCovers(site, mesh);
    assert.equal(b.hintMeshes.length, 2);
    for (const mesh of b.hintMeshes) assertCovers(site, mesh, 0);
  }
  state.legal.robber = [1, 2];
  b.set(state, 'robber');
  assert.equal(b.projectLegalObstacles().length, 2);
  b.set(state, '');
  assert.deepEqual(b.projectLegalObstacles(), []);
});

test('non-blocking startup and one React commit per WebSocket snapshot', async t => {
  t.after(async () => { await new Promise(setImmediate); });
  const document = installDOM(t);
  const app = document.createElement('div');
  app.id = 'app';
  document.body.append(app);

  mockGlobal(t, 'WebGL2RenderingContext', class {});
  const location = new URL('http://localhost/');
  mockGlobal(t, 'location', location);
  mockGlobal(t, 'history', {replaceState() {}, pushState() {}, back() {}});
  const storage = () => {
    const items = new Map();
    return {getItem: key => items.get(key) ?? null, setItem: (key,value) => items.set(key,value)};
  };
  mockGlobal(t, 'localStorage', storage());
  mockGlobal(t, 'sessionStorage', storage());
  const sockets = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    constructor() { sockets.push(this); }
    send() {}
    close() { this.readyState = 3; this.onclose?.(); }
    receive(revision, state) { this.onmessage({data: JSON.stringify({type: 'state', revision, state})}); }
  }
  mockGlobal(t, 'WebSocket', Socket);
  // Keep animation and retry timers from introducing unrelated UI commits.
  mockGlobal(t, 'setTimeout', () => 1);
  mockGlobal(t, 'setInterval', () => 1);

  const deployment = Promise.withResolvers(), requests = [];
  mockGlobal(t, 'fetch', async url => {
    requests.push(url);
    if (url === '/api/deployment') return deployment.promise;
    assert.equal(url, '/api/rooms');
    return {ok: true, json: async () => ({rooms: []})};
  });
  const result = await build({
    entryPoints: ['src/main.js'], bundle: true, platform: 'node', format: 'cjs',
    packages: 'external', write: false, jsx: 'automatic',
    loader: {'.css': 'empty'},
    plugins: [{
      name: 'headless-scene',
      setup(builder) {
        builder.onLoad({filter: /\/src\/main\.js$/}, ({path}) => ({
          contents: readFileSync(path, 'utf8') +
            '\nexport {connect, connection, board}; export {getUICommitCount} from "./ui/root";',
        }));
        builder.onLoad({filter: /\/src\/(board3d|flat-board)\.js$/}, () => ({contents: `
          export class Board {
            static mounts = 0;
            constructor() { this.constructor.mounts++; }
            dispose() { this.disposed = true; }
            set() {}
            setViewportPadding() {}
            projectFeedbackTarget() { return null; }
            importView(view) { if (!view) return false; document.getElementById("board").dataset.view = view.kind; return true; }
            playDiceRoll(dice) { document.getElementById("board").dataset.rolled = dice.join(","); }
          }
          export class FlatBoard extends Board {}
        `}));
      },
    }],
  });
  const module = {exports: {}};
  runInThisContext(`(function(require,module,exports){${result.outputFiles[0].text}\n})`)(createRequire(import.meta.url), module, module.exports);
  const {connect, getUICommitCount} = module.exports;
  assert.ok(document.querySelector('#home-welcome h1'));
  assert.equal(module.exports.board,null,'the UI is ready before the 3D import resolves');
  const toggle = () => {
    const click = new Event('click');
    Object.defineProperty(click,'target',{value: document.getElementById('flat-toggle')});
    document.dispatchEvent(click);
  };
  toggle();
  const firstFlat = module.exports.board;
  assert.ok(firstFlat,'2D mounts synchronously');
  toggle();
  assert.equal(firstFlat.disposed,true);
  assert.equal(module.exports.board,null);
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
  assert.equal(document.getElementById('create-room').disabled, true);
  assert.deepEqual(requests, ['/api/deployment']);
  document.getElementById('create-form').onsubmit({preventDefault() {}});
  assert.deepEqual(requests, ['/api/deployment']);

  deployment.resolve({ok: true, json: async () => ({backendId: 'local', game: 'catan-friends', siteEdition: 'global'})});
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.deepEqual(requests, ['/api/deployment', '/api/rooms']);
  assert.equal(document.getElementById('create-room').disabled, false);
  assert.ok(module.exports.board,'3D scene initialized asynchronously');
  assert.equal(module.exports.board.constructor.mounts,1,'stale imports never construct a board');

  sessionStorage.setItem('catan:view:local:ABC234:p0:false', JSON.stringify({kind: '3d', followPaused: true}));
  connect('ABC234', 'secret', '玩家');
  const game = fixture(3);
  game.phase = 'roll';
  const project = (state, chat = []) => ({...viewFor(state, 'p0'), chat});
  function snapshot(revision, state) {
    const count = getUICommitCount();
    sockets.at(-1).receive(revision, state);
    assert.equal(getUICommitCount() - count, 1, `snapshot ${revision}`);
  }
  snapshot(1, project(game));
  assert.equal(document.getElementById('board').dataset.view, '3d');
  assert.equal(document.getElementById('camera-reset'), null, 'restoring a view does not show manual reset');
  const rolled = act(game, 'p0', {type: 'roll'}, () => .3);
  snapshot(2, project(rolled));
  assert.ok(document.querySelector('.dice-rolling'));
  assert.equal(document.getElementById('board').dataset.rolled, rolled.dice.join(','));
  snapshot(3, project(rolled, [{id: 'chat-1', seq: 1, playerId: 'p1', name: '朋友', text: '你好', sentAt: 1}]));
  const socket = sockets.at(-1);
  socket.close();
  module.exports.connection.connect();
  snapshot(4, project(rolled));
  const trigger = document.getElementById('stage-menu-toggle');
  const click = new Event('click');
  Object.defineProperty(click, 'target', {value: trigger});
  document.dispatchEvent(click);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  snapshot(5, {...project(rolled), room: {paused: true, hostId: 'p0'}});
  assert.equal(document.getElementById('stage-dialog').open, false);
  assert.match(document.querySelector('.turn-hub').textContent, /对局已暂停/);
  assert.ok(document.querySelector('.turn-hub [data-action="resumeGame"]'));
  const lost = module.exports.board;
  lost.onContextLostFallback();
  assert.equal(lost.disposed,true);
  assert.ok(module.exports.board instanceof firstFlat.constructor);
  const replacement = module.exports.board;
  lost.onContextLostFallback();
  assert.equal(module.exports.board,replacement);
  module.exports.connection.close();
});
