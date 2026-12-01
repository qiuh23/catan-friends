import {readFile} from 'node:fs/promises';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Board} from '../../src/board3d.js';
import {BoardAssets,clearLayer} from '../../src/terrain.js';
import {BoardModels} from '../../src/visuals/board-models.js';
import {ProgressiveTerrain} from '../../src/visuals/progressive-terrain.js';
import {createRandomStream} from '../../shared/random.js';
import {createBoard} from '../../shared/board.js';

class FileLoader {
  async loadAsync(url) {
    const bytes=await readFile(new URL('../../public'+url,import.meta.url));
    return new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  }
}

// Use the production Board.set, terrain, fitting and picking paths without a WebGL context.
export function boardScene(seed,expanded=false) {
  const map=createBoard(createRandomStream(Array(11).fill(seed)),expanded?{playerExpansion:'five-six-2025'}:{});
  const state={board:map,players:[{id:'p0',color:'#ec8652'}],robber:null,
    legal:{settlement:map.vertices.map(v=>v.id),road:map.edges.map(e=>e.id)}};
  const b=Object.create(Board.prototype),assets=new BoardAssets(),scene=new THREE.Scene();
  const rect={left:0,top:0,width:1366,height:768};
  Object.assign(b,{width:rect.width,height:rect.height,scene,assets,models:new BoardModels({Loader:FileLoader}),
    renderer:{domElement:{dataset:{},getBoundingClientRect:()=>rect},shadowMap:{}},
    camera:new THREE.PerspectiveCamera(34,rect.width/rect.height,.1,150),raycaster:new THREE.Raycaster(),pointer:new THREE.Vector2(),
    controls:{target:new THREE.Vector3(),update(){b.camera.lookAt(this.target);b.camera.updateMatrixWorld();}},
    sceneClock:{receive(){}},nightLights:{setBoard(){}},roadLights:{setBoard(){}},
    environment:{setRadius(){},lighting:{markDirty(){}}},seaBase:new THREE.Object3D(),
    invalidate(){},syncScene(){},updateModelStatus(){},requestModels(){},
    label(){return new THREE.Sprite(assets.materials.get('label'));},
    metrics:{landBuilds:0,pieceBuilds:0,markerBuilds:0,roadBuilds:0,buildingBuilds:0,robberBuilds:0,robberMoves:0}});
  for(const name of ['land','pieces','markers','selectionLayer','feedbackLayer']){b[name]=new THREE.Group();scene.add(b[name]);}
  for(const name of ['roadPieces','buildingPieces','robberPieces']){b[name]=new THREE.Group();b.pieces.add(b[name]);}
  assets.materials.set('label',new THREE.SpriteMaterial());
  b.createSiteAssets();
  b.terrainPresentation=new ProgressiveTerrain(b.models,assets,b.land);
  return {b,state,async dispose(){
    b.terrainPresentation.dispose();await b.models.dispose();
    for(const layer of [b.land,b.pieces,b.markers,b.selectionLayer,b.feedbackLayer])clearLayer(layer);
    assets.dispose();scene.clear();
  }};
}
