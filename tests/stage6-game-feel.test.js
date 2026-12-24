import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createBoard, longestRoad, longestRoadEdges, emptyHand, RESOURCES } from '../shared/board.js';
import { act, viewFor } from '../shared/game.js';
import { fixture } from '../scripts/map-first-fixture.js';
import { ActionFeedbackCursor, mergeFeedbackEvents, planHarvestFlights } from '../src/action-feedback.js';
import { feedbackAnchor } from '../src/map-feedback.js';
import { feedbackPoints } from '../src/action-camera.js';
import { portGeometry } from '../src/ports.js';
import {
  dieFaceNormal,
  dieFaceQuaternion,
  chooseDiceSeaZone,
  DiceTray3D,
  ROLL_DURATION,
  REST_DURATION,
  FADE_DURATION,
} from '../src/visuals/dice3d.js';
import {
  buildingDropTransform,
  robberHopPose,
  blockedTileShakeOffset,
  ROAD_STRETCH_DURATION,
  buildingDropDuration,
  ROBBER_HOP_DURATION,
  BLOCKED_SHAKE_DURATION,
} from '../src/visuals/piece-animations.js';
import { buildArcKeyframes, createHarvestFx } from '../src/ui/harvest-fx.js';
import { boardScene } from './fixtures/board-scene.js';

function setHand(g, id, hand) {
  const p = g.players.find(player => player.id === id);
  for (const r of RESOURCES) {
    g.bank[r] += p.hand[r];
    p.hand[r] = hand[r] || 0;
    g.bank[r] -= p.hand[r];
  }
}

test('3D dice face quaternions orient every server value 1..6 strictly upward for arbitrary yaws', () => {
  const worldUp = new THREE.Vector3(0, 1, 0);
  for (let value = 1; value <= 6; value++) {
    for (const yaw of [-2.4, -0.7, 0, 0.55, 1.9, Math.PI]) {
      const q = dieFaceQuaternion(value, yaw);
      const rotated = dieFaceNormal(value).applyQuaternion(q);
      assert.ok(
        rotated.distanceTo(worldUp) < 1e-6,
        `value ${value} at yaw ${yaw} should align with +Y, got (${rotated.x}, ${rotated.y}, ${rotated.z})`,
      );
    }
  }
});

test('3D dice sea zone clears land and ports on 19-hex and 30-hex boards, and DiceTray3D settles cleanly with zero hold RAF', () => {
  for (const options of [{}, { playerExpansion: 'five-six-2025' }]) {
    const board = createBoard(() => 0.41, options);
    const boardScale = board.tiles.length > 19 ? Math.max(...board.tiles.map(t => Math.hypot(t.x, t.z) + 1.5)) / 5.8 : 1;
    const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 150);
    for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 3]) {
      camera.position.set(Math.cos(angle) * 14 * boardScale, 9 * boardScale, Math.sin(angle) * 14 * boardScale);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      const zone = chooseDiceSeaZone(board, camera, new THREE.Vector3(), boardScale);
      assert.ok(Number.isFinite(zone.x) && Number.isFinite(zone.z));
      assert.ok(Math.hypot(zone.x, zone.z) <= 5.26 * boardScale);
      for (const v of board.vertices) {
        assert.ok(Math.hypot(zone.x - v.x, zone.z - v.z) >= 0.72, 'dice zone must clear land vertices');
      }
      for (const port of board.ports) {
        const g = portGeometry(board, port);
        assert.ok(Math.hypot(zone.x - g.label3d.x, zone.z - g.label3d.z) >= 0.65, 'dice zone must clear port labels');
      }
    }
  }

  // Lifecycle & non-blocking check
  assert.ok(ROLL_DURATION >= 600 && ROLL_DURATION <= 800);
  const scene = new THREE.Scene();
  let wakes = 0;
  const tray = new DiceTray3D({ assets: { createCanvas: () => null }, scene, onWake: () => wakes++ });
  const board = createBoard(() => 0.41);
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 150);
  camera.position.set(14, 9, 2);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  assert.equal(tray.roll([3, 6], { board, camera, target: new THREE.Vector3(), boardScale: 1, now: 1000, rollId: 7 }), true);
  assert.equal(tray.group.visible, true);
  assert.equal(tray.phase, 'rolling');
  for (const { mesh, shadow } of tray.dice) {
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.userData.ignoreOcclusion, true);
    assert.equal(shadow.userData.ignoreOcclusion, true);
    assert.equal(mesh.raycast(), undefined);
  }

  // Mid-roll still rolling
  assert.equal(tray.tick(1000 + ROLL_DURATION / 2), true);
  assert.equal(tray.phase, 'rolling');

  // Settled at exact authoritative top faces during hold
  assert.equal(tray.tick(1000 + ROLL_DURATION + 20), true);
  assert.equal(tray.phase, 'resting');
  const up = new THREE.Vector3(0, 1, 0);
  assert.ok(dieFaceNormal(3).applyQuaternion(tray.dice[0].mesh.quaternion).distanceTo(up) < 1e-6);
  assert.ok(dieFaceNormal(6).applyQuaternion(tray.dice[1].mesh.quaternion).distanceTo(up) < 1e-6);

  // Fade out and complete cleanly
  assert.equal(tray.tick(1000 + ROLL_DURATION + REST_DURATION + FADE_DURATION / 2), true);
  assert.equal(tray.phase, 'fading');
  assert.equal(tray.tick(1000 + ROLL_DURATION + REST_DURATION + FADE_DURATION + 10), false);
  assert.equal(tray.active, false);
  assert.equal(tray.group.visible, false);
  assert.equal(tray.phase, 'idle');
  tray.dispose();
});

test('in-game road stretch, building elastic drop, robber parabolic hop and blocked shake animate in place and stop RAF cleanly', async () => {
  const { b, state, dispose } = boardScene(3);
  const { board } = state;
  b.stutter = { suspend() {} };
  b.resize = () => {};
  b.diceTray = new DiceTray3D({ assets: b.assets, scene: b.scene, onWake: () => b.invalidate() });
  try {
    const v0 = board.vertices[0];
    const e0 = board.edges[v0.edges[0]];
    v0.owner = 'p0';
    v0.level = 1;
    e0.owner = 'p0';
    state.robber = 0;
    b.set(state, '');

    // Road stretch restores exact matrix at completion
    const roadBase = b.roadPieces.children.map(m => m.instanceMatrix.array.slice());
    assert.equal(b.animateNewRoad(e0.id), true);
    assert.equal(b.hasActiveGameFeel(), true);
    assert.notDeepEqual(b.roadPieces.children[0].instanceMatrix.array, roadBase[0]);
    const roadEnd = b.pieceAnimations[0].start + ROAD_STRETCH_DURATION + 5;
    assert.equal(b.tickGameFeel(roadEnd), false);
    b.roadPieces.children.forEach((m, i) => assert.deepEqual(m.instanceMatrix.array, roadBase[i]));

    // Building drop & city upgrade restore exact matrix without rebuilding buildingPieces and refresh shadows on settle
    let shadowMarks = 0;
    b.environment.lighting.markDirty = () => shadowMarks++;
    const buildingSnapshot = b.buildingPieces.children.map(m => m.instanceMatrix.array.slice());
    const priorBuildingBuilds = b.metrics.buildingBuilds;
    assert.equal(b.animateNewBuilding(v0.id, { isCity: false }), true);
    assert.equal(b.metrics.buildingBuilds, priorBuildingBuilds);
    const dropEnd = b.pieceAnimations[0].start + buildingDropDuration(false) + 5;
    assert.equal(b.tickGameFeel(dropEnd), false);
    assert.equal(shadowMarks, 1, 'settling building should mark shadows dirty once');
    b.buildingPieces.children.forEach((m, i) => assert.deepEqual(m.instanceMatrix.array, buildingSnapshot[i]));

    // Verify buildingDropTransform peaks elevated early and settles to identity at t=1
    const mat = new THREE.Matrix4();
    buildingDropTransform(0, { isCity: true }, mat);
    assert.ok(mat.elements[13] > 0.4, 'city drop should start elevated');
    buildingDropTransform(1, { isCity: true }, mat);
    assert.ok(Math.abs(mat.elements[13]) < 1e-6, 'city drop should settle to y=0');

    // Robber parabolic hop updates existing robber meshes in place (zero robberBuilds increment!)
    const robberMeshes = [...b.robberPieces.children];
    const priorBuilds = { ...b.metrics };
    state.robber = 2;
    b.set(state, '');
    assert.equal(b.metrics.robberBuilds, priorBuilds.robberBuilds);
    assert.equal(b.metrics.pieceBuilds, priorBuilds.pieceBuilds);
    assert.equal(b.animateRobberHop(0, 2), true);
    assert.deepEqual(b.robberPieces.children, robberMeshes);
    const hopMid = robberHopPose(board.tiles[0], b.models.robberPose(board, board.tiles[0]), board.tiles[2], b.robberPose, 0.5);
    assert.ok(hopMid.y > b.robberPose.y + 0.5, 'robber hop should arc smoothly above board');
    assert.equal(b.tickGameFeel(b.robberHop.start + ROBBER_HOP_DURATION + 5), false);
    assert.equal(b.metrics.robberBuilds, priorBuilds.robberBuilds);

    // Blocked tile dark-purple tremor stays bounded and cleans up material/rings
    assert.ok(Math.abs(blockedTileShakeOffset(0.1).dx) <= 0.04);
    assert.equal(b.animateBlockedTiles([2]), true);
    assert.ok(b.blockedFxLayer.children.length > 0);
    assert.equal(b.tickGameFeel(b.blockedShake.start + BLOCKED_SHAKE_DURATION + 5), false);
    assert.equal(b.blockedFxLayer.children.length, 0);

    // Harvest tile highlight pulses and cleans up completely
    assert.equal(b.animateHarvestTiles([1, 2]), true);
    assert.equal(b.harvestFxLayer.children.length, 2);
    const {start,sweep,disc}=b.harvestGlow;
    let released=0;
    for(const resource of [sweep,disc])resource.addEventListener('dispose',()=>released++);
    assert.equal(b.tickGameFeel(start + 325), true);
    assert.ok(Math.abs(sweep.uniforms.progress.value-.5)<1e-9);
    assert.equal(b.tickGameFeel(start + 650), false);
    assert.equal(released,2);
    assert.equal(b.harvestFxLayer.children.length, 0);
    assert.equal(b.hasActiveGameFeel(), false);
  } finally {
    b.diceTray?.dispose();
    await dispose();
  }
});

test('award transfers emit precise anchors: longest road edges, largest army player badge, harbormaster ports', () => {
  // 1. Longest Road highlights the continuous road edges (with preferred new edge on tie)
  let g = fixture(4);
  g.board.edges.forEach(e => { e.owner = null; });
  g.board.vertices.forEach(v => { v.owner = null; v.level = 0; });
  g.longest = null;
  g.phase = 'action';
  setHand(g, 'p0', { wood: 10, brick: 10, sheep: 0, wheat: 0, ore: 0 });

  // Build a simple chain of 5 edges for p0
  const chain = [];
  let cur = g.board.vertices[0].id;
  const visitedV = new Set([cur]);
  while (chain.length < 5) {
    const nextEdge = g.board.vertices[cur].edges
      .map(id => g.board.edges[id])
      .find(e => !chain.includes(e.id) && !visitedV.has(e.a === cur ? e.b : e.a));
    assert.ok(nextEdge);
    chain.push(nextEdge.id);
    cur = nextEdge.a === cur ? nextEdge.b : nextEdge.a;
    visitedV.add(cur);
  }
  // Seed first vertex + 4 roads, then build 5th road through act()
  g.board.vertices[0].owner = 'p0';
  g.board.vertices[0].level = 1;
  for (let i = 0; i < 4; i++) g.board.edges[chain[i]].owner = 'p0';
  g = act(g, 'p0', { type: 'buildRoad', edge: chain[4] });
  assert.equal(g.longest, 'p0');
  assert.equal(longestRoad(g.board, 'p0'), 5);
  assert.deepEqual(new Set(longestRoadEdges(g.board, 'p0', chain[4])), new Set(chain));

  const roadAward = g.presentation.events.at(-1);
  assert.equal(roadAward.kind, 'award');
  assert.equal(roadAward.targets.length, 5);
  assert.ok(roadAward.targets.every(t => t.kind === 'edge'));
  assert.deepEqual(new Set(roadAward.targets.map(t => t.id)), new Set(chain));
  const mergedRoad = mergeFeedbackEvents([roadAward]);
  assert.deepEqual(mergedRoad.bubbleTarget, roadAward.targets[2]);

  // 2. Largest Army emits empty targets so UI anchors to [data-player="<actorId>"]
  g.players[0].knights = 2;
  g.players[0].dev = [{ id: 'k3', type: 'knight', bought: 0 }];
  g.playedDev = false;
  g.turnNo = 5;
  g = act(g, 'p0', { type: 'playDevelopment', cardId: 'k3' });
  const armyAward = g.presentation.events.find(e => e.kind === 'award' && e.text.includes('最大军队'));
  assert.ok(armyAward);
  assert.deepEqual(armyAward.targets, []);
  assert.equal(mergeFeedbackEvents([armyAward]).bubbleTarget, null);

  // 3. Harbormaster emits port targets, placing triggering port last as bubbleTarget
  let hg = fixture(4);
  hg.options = { ...hg.options, harbormaster: true };
  hg.board.vertices.forEach(v => { v.owner = null; v.level = 0; });
  hg.board.edges.forEach(e => { e.owner = null; });
  hg.harbormaster = null;
  hg.phase = 'action';
  const [portA, portB] = hg.board.ports;
  const vA = portA.vertices[0];
  const vB = portB.vertices.find(id => id !== vA && !hg.board.vertices[vA].edges.some(eid => {
    const e = hg.board.edges[eid];
    return e.a === id || e.b === id;
  }));
  Object.assign(hg.board.vertices[vA], { owner: 'p0', level: 2 }); // 2 harbor pts
  Object.assign(hg.board.vertices[vB], { owner: null, level: 0 });
  hg.board.edges[hg.board.vertices[vB].edges[0]].owner = 'p0';
  setHand(hg, 'p0', { wood: 2, brick: 2, sheep: 2, wheat: 2, ore: 0 });
  hg = act(hg, 'p0', { type: 'buildSettlement', vertex: vB });
  assert.equal(hg.harbormaster, 'p0');
  const portAward = hg.presentation.events.at(-1);
  assert.equal(portAward.kind, 'award');
  assert.ok(portAward.targets.every(t => t.kind === 'port'));
  assert.deepEqual(portAward.targets.at(-1), { kind: 'port', id: portB.id });

  // Award burst after production + blocked keeps the award anchor (not overridden by pairedRoll)
  const mixedAwardBurst = mergeFeedbackEvents([
    { id: 1, actorId: 'p0', kind: 'production', text: 'p0 掷出 8 · p0 收获，1 处地块产出。', targets: [{ kind: 'tile', id: 0 }] },
    { id: 2, actorId: 'p0', kind: 'blocked', text: '强盗阻断 · 此处没有产出。', targets: [{ kind: 'tile', id: 1 }] },
    { ...portAward, id: 3 },
  ]);
  assert.deepEqual(mixedAwardBurst.bubbleTarget, { kind: 'port', id: portB.id });
  const mixedArmyBurst = mergeFeedbackEvents([
    { id: 1, actorId: 'p0', kind: 'production', text: 'p0 掷出 8 · p0 收获，1 处地块产出。', targets: [{ kind: 'tile', id: 0 }] },
    { id: 2, actorId: 'p0', kind: 'blocked', text: '强盗阻断 · 此处没有产出。', targets: [{ kind: 'tile', id: 1 }] },
    { ...armyAward, id: 3 },
  ]);
  assert.equal(mixedArmyBurst.bubbleTarget, null);

  // Cursor & map-feedback & action-camera all support port targets
  const view = viewFor(hg, 'p0');
  const cursor = new ActionFeedbackCursor();
  cursor.consume({ ...view, presentation: { ...view.presentation, sequence: portAward.id - 1, events: [] } });
  const streamed = cursor.consume(view);
  assert.equal(streamed.length, 1);
  assert.deepEqual(streamed[0].targets.at(-1), { kind: 'port', id: portB.id });
  const anchor = feedbackAnchor(hg.board, { kind: 'port', id: portB.id });
  const expectedLandmark = portGeometry(hg.board, portB).landmark;
  assert.ok(Math.abs(anchor.x - expectedLandmark.x) < 1e-9);
  assert.ok(Math.abs(anchor.z - expectedLandmark.z) < 1e-9);
  assert.ok(feedbackPoints(hg.board, portAward).length >= 3);
});

test('planHarvestFlights attributes public payouts to exact yielding tiles without private hands, and harvest-fx builds compositor-only arcs', () => {
  const g = fixture(4);
  g.board.vertices.forEach(v => { v.owner = null; v.level = 0; });
  for (const t of g.board.tiles) if (t.number) t.number = 2;
  const woodTiles = g.board.tiles.filter(t => t.resource === 'wood');
  const wheatTile = g.board.tiles.find(t => t.resource === 'wheat');
  woodTiles[0].number = 8;
  woodTiles[1].number = 8;
  wheatTile.number = 8;
  // Block woodTiles[1] with robber
  g.robber = woodTiles[1].id;
  const vWood = woodTiles[0].vertices.find(id => !woodTiles[1].vertices.includes(id) && !wheatTile.vertices.includes(id));
  const vBlocked = woodTiles[1].vertices.find(id => !woodTiles[0].vertices.includes(id) && !wheatTile.vertices.includes(id));
  const vWheat = wheatTile.vertices.find(id => !woodTiles[0].vertices.includes(id) && !woodTiles[1].vertices.includes(id));
  Object.assign(g.board.vertices[vWood], { owner: 'p0', level: 2 });
  Object.assign(g.board.vertices[vBlocked], { owner: 'p1', level: 1 });
  Object.assign(g.board.vertices[vWheat], { owner: 'p2', level: 1 });

  const roll = {
    id: 12,
    sum: 8,
    payouts: [
      { playerId: 'p0', resources: { wood: 2 } },
      { playerId: 'p2', resources: { wheat: 1 } },
    ],
    blocked: [{ tileId: woodTiles[1].id, resource: 'wood', number: 8 }],
  };
  const flights = planHarvestFlights(viewFor(g, 'p1'), roll);
  assert.deepEqual(flights, [
    { tileId: woodTiles[0].id, resource: 'wood', playerId: 'p0', count: 2 },
    { tileId: wheatTile.id, resource: 'wheat', playerId: 'p2', count: 1 },
  ]);

  const keyframes = buildArcKeyframes({ x: 300, y: 260 }, { x: 480, y: 580 });
  assert.ok(keyframes.length >= 10);
  for (const frame of keyframes) {
    assert.deepEqual(Object.keys(frame).sort(), ['offset', 'opacity', 'transform']);
    assert.match(frame.transform, /^translate3d\(/);
  }

  // Timers clear cleanly on interruption
  const fx = createHarvestFx({ getLayer: () => null, getBoardEl: () => null, query: () => null });
  fx.scheduleRoll({ flights, highlightDelayMs: 500, launchDelayMs: 700, onHighlight: () => {} });
  assert.equal(fx.activeCount(), 2);
  fx.clear();
  assert.equal(fx.activeCount(), 0);
});

test('reducedMotion, low quality, paused and clearTransientAnimations enforce immediate final state and zero theme backdrop-filter', async () => {
  const { b, state, dispose } = boardScene(3);
  const { board } = state;
  b.stutter = { suspend() {} };
  b.resize = () => {};
  b.diceTray = new DiceTray3D({ assets: b.assets, scene: b.scene, onWake: () => b.invalidate() });
  try {
    const v0 = board.vertices[0];
    const e0 = board.edges[v0.edges[0]];
    v0.owner = 'p0';
    v0.level = 1;
    e0.owner = 'p0';
    state.robber = 0;
    b.set(state, '');

    // Reduced motion blocks all transient game-feel animations
    b.setFeedback(null, { reducedMotion: true });
    assert.equal(b.playDiceRoll([2, 5]), false);
    assert.equal(b.animateNewRoad(e0.id), false);
    assert.equal(b.animateNewBuilding(v0.id), false);
    assert.equal(b.animateBlockedTiles([0]), false);
    assert.equal(b.animateHarvestTiles([1]), false);
    assert.equal(b.hasActiveGameFeel(), false);

    // Low quality blocks all transient game-feel animations
    b.setFeedback(null, { reducedMotion: false });
    b.setQuality({ quality: 'low' });
    assert.equal(b.playDiceRoll([2, 5]), false);
    assert.equal(b.animateNewRoad(e0.id), false);
    assert.equal(b.hasActiveGameFeel(), false);

    // Switching mid-animation snaps all matrices to final state immediately
    b.setQuality({ quality: 'high' });
    const roadBase = b.roadPieces.children.map(m => m.instanceMatrix.array.slice());
    assert.equal(b.playDiceRoll([4, 4]), true);
    assert.equal(b.animateNewRoad(e0.id), true);
    assert.equal(b.animateHarvestTiles([1]), true);
    assert.equal(b.hasActiveGameFeel(), true);
    b.setQuality({ quality: 'low' });
    assert.equal(b.hasActiveGameFeel(), false);
    assert.equal(b.diceTray.group.visible, false);
    assert.equal(b.harvestFxLayer.children.length, 0);
    b.roadPieces.children.forEach((m, i) => assert.deepEqual(m.instanceMatrix.array, roadBase[i]));
  } finally {
    b.diceTray?.dispose();
    await dispose();
  }

  const overlaysCss = readFileSync(new URL('../src/styles/overlays.css', import.meta.url), 'utf8');
  assert.doesNotMatch(overlaysCss, /backdrop-filter/i);
  assert.match(overlaysCss, /\.fx-layer/);
  assert.match(overlaysCss, /prefers-reduced-motion:\s*reduce/);
  const tableCss = readFileSync(new URL('../src/styles/table.css', import.meta.url), 'utf8');
  assert.match(tableCss, /\.dice-pair\.dice-rolling/);
  assert.match(tableCss, /\.dice-pair\.dice-settled/);
});
