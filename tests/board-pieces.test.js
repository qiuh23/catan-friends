import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {boardScene} from './fixtures/board-scene.js';
import {ROBBER_URL} from '../src/visuals/robber.js';
import {ARCHITECTURE_URL,buildingAsset} from '../src/visuals/board-models.js';

test('fallback and hooded robber move in place, while asset arrivals replace only affected pieces',async()=>{
  const {b,state,dispose}=boardScene(3),{board}=state;
  const vertex=board.vertices[0];vertex.owner=board.edges[0].owner='p0';vertex.level=1;
  let shadows=0;b.environment.lighting.markDirty=()=>shadows++;
  const same=(layer,children)=>{
    assert.equal(layer.children.length,children.length);children.forEach((mesh,i)=>assert.equal(layer.children[i],mesh));
  };
  try{
    state.robber=0;b.set(state,'');
    const roads=[...b.roadPieces.children];let buildings=[...b.buildingPieces.children];
    assert.ok(roads.length&&buildings.length);
    for(const loaded of [false,true]){
      if(loaded){
        await b.models.load(ROBBER_URL);b.modelsDirty=b.robberModelDirty=true;b.flushModels();
        assert.ok(b.robberPieces.children.some(m=>m.userData.robberOutline));
      }
      const prior={...b.metrics},robber=[...b.robberPieces.children],previousShadows=shadows;
      const matrices=robber.filter(m=>m.isInstancedMesh).map(m=>m.instanceMatrix.array.slice());
      const halo=robber.find(m=>m.userData.robberHighlight),previousPosition=halo.position.clone();
      state.robber++;b.set(state,'');
      same(b.roadPieces,roads);same(b.buildingPieces,buildings);same(b.robberPieces,robber);
      for(const k of ['roadBuilds','buildingBuilds','pieceBuilds','robberBuilds'])assert.equal(b.metrics[k],prior[k]);
      assert.equal(b.metrics.robberMoves,prior.robberMoves+1);assert.ok(shadows>previousShadows);
      assert.ok(previousPosition.distanceTo(halo.position)>.1);
      const diagnostic=JSON.parse(b.renderer.domElement.dataset.robber);
      assert.equal(diagnostic.tile,state.robber);assert.equal(diagnostic.model,loaded?'hooded':'fallback');
      robber.filter(m=>m.isInstancedMesh).forEach((mesh,i)=>{
        assert.notDeepEqual(mesh.instanceMatrix.array,matrices[i]);
        assert.ok(mesh.boundingSphere.center.distanceTo(new THREE.Vector3(diagnostic.x,diagnostic.y,diagnostic.z))<1);
      });
    }
    const robber=[...b.robberPieces.children],before=b.metrics.robberBuilds;
    const group=b.terrainPresentation.groups.find(g=>g.instances.some(t=>t.tileId===state.robber));
    await b.models.load(group.url);b.modelsDirty=b.robberModelDirty=true;b.flushModels();
    same(b.robberPieces,robber);same(b.roadPieces,roads);same(b.buildingPieces,buildings);
    const pose=b.models.robberPose(board,board.tiles[state.robber]);assert.equal(JSON.parse(b.renderer.domElement.dataset.robber).y,pose.y);
    await b.models.load(ARCHITECTURE_URL+buildingAsset(vertex)+'.glb');
    b.modelsDirty=b.buildingModelsDirty=true;b.flushModels();
    assert.ok(buildings.every(mesh=>!mesh.parent));buildings=[...b.buildingPieces.children];
    same(b.robberPieces,robber);same(b.roadPieces,roads);
    state.robber=null;b.set(state,'');same(b.roadPieces,roads);same(b.buildingPieces,buildings);
    assert.equal(b.metrics.robberBuilds,before+1);assert.equal(b.robberPieces.children.length,0);
    assert.equal(b.renderer.domElement.dataset.robber,undefined);
    board.edges[1].owner='p0';b.set(state,'');assert.ok(roads.every(mesh=>!mesh.parent));same(b.buildingPieces,buildings);
  }finally{await dispose();}
});

test('normal progressive model callbacks leave roads intact and invalidate only the changed building',async()=>{
  const {b,state,dispose}=boardScene(4),{board}=state;
  const vertex=board.vertices[0];vertex.owner=board.edges[0].owner='p0';vertex.level=1;state.robber=1;
  const prepare=b.models.prepare.bind(b.models);let loading;
  b.models.prepare=(...args)=>loading=prepare(...args);
  delete b.requestModels;
  try{
    b.set(state,'settlement');const road=b.roadPieces.children[0];
    await loading;b.flushModels();const body=b.robberPieces.children[0],prior={...b.metrics};
    assert.equal(road,b.roadPieces.children[0]);assert.equal(prior.roadBuilds,1);
    assert.equal(prior.buildingBuilds,2);assert.equal(prior.robberBuilds,2);
    vertex.level=2;b.set(state,'city');
    await loading;b.flushModels();assert.equal(b.metrics.buildingBuilds,prior.buildingBuilds+2);
    assert.equal(b.roadPieces.children[0],road);assert.equal(b.robberPieces.children[0],body);
    assert.equal(b.metrics.roadBuilds,prior.roadBuilds);assert.equal(b.metrics.robberBuilds,prior.robberBuilds);
    const village=b.buildingPieces.children[0];
    board.tiles[0].number=10+board.tiles[0].number;b.set(state,'city');
    assert.ok([road,village,body].every(mesh=>!mesh.parent));
    await loading;b.flushModels();assert.deepEqual(JSON.parse(b.renderer.domElement.dataset.modelLoad).failed,[]);
  }finally{await dispose();}
});
