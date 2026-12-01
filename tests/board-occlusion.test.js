import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {spriteOpaqueAt} from '../src/visuals/sprite-hit.js';
import {boardScene} from './fixtures/board-scene.js';

// Independent canvas outline oracle, including the half-stroke at each boundary.
function painted({object,uv}) {
  if(object.userData.port===undefined)return Math.hypot(128*uv.x-64,128*uv.y-64)<=60.5;
  const x=256*uv.x,y=128*(1-uv.y);
  return Math.hypot(x-Math.max(20,Math.min(236,x)),y-Math.max(20,Math.min(108,y)))<=19.5;
}
test('production GLB site visibility at 1366x768 across seeded islands and pitches',async()=>{
  const rows={};
  for(const expanded of [false,true])for(const seed of [1,2,3,4]){
    const {b,state,dispose}=boardScene(seed,expanded);
    try{
      const load=await b.models.prepare(state.board);assert.deepEqual(load.failed,[]);
      for(const mode of ['settlement','road']){
        b.set(state,mode);
        for(const pitch of ['default',38]){
          b.reset({defaultOrientation:true});
          if(pitch==='default'){
            b.camera.position.set(14,8,.3);b.updateProjection();b.fit();
          }else assert.ok(Math.abs(Math.atan2(b.camera.position.y,Math.hypot(b.camera.position.x,b.camera.position.z))*180/Math.PI-38)<1e-8);
          b.siteHintsDirty=true;b.refreshSiteHints();
          assert.ok(b.markers.children.every(mesh=>mesh.material.depthTest));
          b.scene.updateMatrixWorld(true);
          const sprites=b.land.children.filter(o=>o.isSprite);
          const terrain=b.land.children.filter(o=>o.visible&&o.isMesh);
          const key=state.board.tiles.length+'/'+pitch;
          const row=rows[key]??={sites:0,beforeCorners:0,opaque:0,terrain:0,afterCorners:0,raised:0,coveredTips:0,groundPriority:0,pickable:0};
          for(const marker of b.markerTargets){
            const ray=b.raycaster,d=marker.position.clone().sub(b.camera.position),distance=d.length();
            ray.set(b.camera.position,d.normalize());ray.camera=b.camera;
            const labels=ray.intersectObjects(sprites,false);
            const opaque=labels.some(painted);
            const blocked=ray.intersectObjects(terrain,false).some(h=>h.distance<distance-.035);
            row.sites++;if(opaque)row.opaque++;else if(blocked)row.terrain++;
            const visible=b.siteVisible(marker);
            assert.equal(visible,!opaque&&!blocked);
            assert.equal(Boolean(marker.elevatedPosition),blocked&&!opaque);
            if(marker.elevatedPosition){
              row.raised++;
              assert.ok(marker.elevatedPosition.y>=.86&&marker.elevatedPosition.y<=.92);
              const p=marker.elevatedPosition.clone().project(b.camera);
              const picked=b.pick({clientX:(p.x+1)*683,clientY:(1-p.y)*384},false,false);
              if(!b.siteVisible(marker,marker.elevatedPosition)){row.coveredTips++;assert.notEqual(picked,marker.userData);}
              else if(picked===marker.userData)row.pickable++;
              else{
                const ground=b.markerTargets.find(m=>m.userData===picked);
                assert.ok(ground&&b.siteVisible(ground),'only a visible ground site can take priority over a visible ring centre');
                row.groundPriority++;
              }
            }
            if(labels.length&&!opaque&&!blocked){
              row.beforeCorners++;
              if(!visible)row.afterCorners++;
            }
          }
        }
      }
    }finally{await dispose();}
  }
  for(const size of [19,30]){
    const baseline=rows[size+'/default'],steeper=rows[size+'/38'];
    assert.ok(baseline.beforeCorners>0&&baseline.opaque>0);
    assert.equal(baseline.afterCorners,0);assert.equal(steeper.afterCorners,0);
    assert.ok(steeper.terrain<baseline.terrain*.85);
    for(const row of [baseline,steeper]){assert.equal(row.raised,row.terrain);assert.ok(row.pickable>0);}
  }
  console.log('GLB occlusion',rows);
});

test('number and port edges, including UV-less intersections and transparent port picking',async()=>{
  const {b,state,dispose}=boardScene(1);
  try{
    b.set(state,'settlement');
    const number=b.land.children.find(o=>o.isSprite&&!o.userData.port),port=b.portTargets[0];
    assert.equal(port.userData.kind,'port');assert.equal(port.userData.id,0);
    for(const [sprite,inside,outside] of [[number,[124.5,64],[125,64]],[port,[20,.5],[2,2]]]){
      const {width,height}=sprite.userData.hitShape;
      for(const [pixel,expected] of [[inside,true],[outside,false],[[width/2,height/2],true]]){
        const uv=new THREE.Vector2(pixel[0]/width,1-pixel[1]/height);
        assert.equal(spriteOpaqueAt({object:sprite,uv},b.camera),expected);
      }
      b.scene.updateMatrixWorld(true);
      for(const u of [.02,.5]){
        const point=sprite.position.clone();
        point.addScaledVector(new THREE.Vector3().setFromMatrixColumn(b.camera.matrixWorld,0),(u-.5)*sprite.scale.x);
        point.addScaledVector(new THREE.Vector3().setFromMatrixColumn(b.camera.matrixWorld,1),(u-.5)*sprite.scale.y);
        assert.equal(spriteOpaqueAt({object:sprite,point},b.camera),u===.5);
      }
    }
    assert.equal(spriteOpaqueAt({object:new THREE.Sprite()},b.camera),true);
    const surface=b.tiles[0];
    for(const [uv,expected] of [[new THREE.Vector2(0,0),surface],[new THREE.Vector2(.5,.5),port]]){
      b.raycaster.intersectObjects=()=>[{object:port,uv},{object:surface}];
      assert.equal(b.hit({clientX:683,clientY:384}).object,expected);
    }
  }finally{await dispose();}
});

test('selection pitch restores overview and preserves a manual camera and an imported view',async()=>{
  const {b,state,dispose}=boardScene(2);
  try{
    b.set(state,'');const initial=b.exportView();
    b.set(state,'settlement');const raised=b.exportView();
    b.set(state,'city');assert.deepEqual(b.exportView(),raised);
    b.set(state,'');assert.ok(b.camera.position.distanceTo(new THREE.Vector3(...initial.position))<.02);
    assert.ok(b.importView(raised));assert.deepEqual(b.exportView(),raised);
    b.manualInput();const manual=b.exportView();
    for(const mode of ['road','','settlement']){b.set(state,mode);assert.deepEqual(b.exportView(),manual);}
  }finally{await dispose();}
});

test('city upgrades support a nested building layer and a clickable raised ring behind foreground terrain',async()=>{
  const {b,state,dispose}=boardScene(1);
  try{
    const vertex=state.board.vertices[0];vertex.owner='p0';vertex.level=1;state.legal.city=[vertex.id];
    b.set(state,'city');
    const marker=b.markerTargets[0];
    // Isolate the building's own footprint, then insert a foreground obstruction.
    for(const object of b.land.children)object.visible=false;
    const blocker=new THREE.Mesh(b.assets.geometries.box,b.assets.material());
    blocker.position.copy(marker.position).lerp(b.camera.position,.04);blocker.scale.set(.18,.18,.18);
    b.scene.updateMatrixWorld(true);
    assert.equal(b.siteVisible(marker),true);
    b.land.add(blocker);b.refreshSiteHints();
    assert.equal(b.siteVisible(marker),false);assert.ok(marker.elevatedPosition);
    const [leader,ring]=b.hintMeshes;
    assert.ok(leader.material.depthTest&&ring.material.depthTest);
    const matrix=new THREE.Matrix4();ring.getMatrixAt(0,matrix);
    assert.ok(new THREE.Vector3().setFromMatrixPosition(matrix).distanceTo(marker.elevatedPosition)<1e-6);
    const p=marker.elevatedPosition.clone().project(b.camera);
    for(const touch of [false,true])assert.deepEqual(b.pick({clientX:(p.x+1)*683,clientY:(1-p.y)*384},touch),marker.userData);
  }finally{await dispose();}
});
