import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {numberHitShape,portHitShape,spriteOpaqueAt} from '../src/visuals/sprite-hit.js';
import {Board} from '../src/board3d.js';
import {orientNumberTokens} from '../src/visuals/number-tokens.js';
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
    const number=new THREE.Sprite(),port=b.portTargets[0];
    number.userData.hitShape=numberHitShape;number.scale.set(.61,.61,1);
    assert.equal(port.userData.kind,'port');assert.equal(port.userData.id,0);
    assert.equal(port.userData.hitShape,portHitShape);
    assert.deepEqual(port.scale.toArray(),[.56,.29,1]);assert.equal(port.position.y,.36);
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
    // Small labels need no naturally coincident placement in this layout.
    // Aim a synthetic site through the actual opaque centre and clear corner.
    b.scene.updateMatrixWorld(true);
    const right=new THREE.Vector3().setFromMatrixColumn(b.camera.matrixWorld,0),up=new THREE.Vector3().setFromMatrixColumn(b.camera.matrixWorld,1);
    for(const [u,v,blocked]of [[.5,.5,true],[.01,.01,false]]){
      const point=port.position.clone().addScaledVector(right,(u-.5)*.56).addScaledVector(up,(v-.5)*.29);
      const site=point.clone().lerp(b.camera.position,-.1);
      assert.equal(b.siteOcclusion(site,{sprites:[port],surfaces:[]}),blocked?'sprite':null);
      assert.equal(b.raycaster.intersectObject(port).length,1,'a transparent corner still lies inside the sprite quad');
    }
    const surface=b.tiles[0];
    for(const [uv,expected] of [[new THREE.Vector2(0,0),surface],[new THREE.Vector2(.5,.5),port]]){
      b.raycaster.intersectObjects=()=>[{object:port,uv},{object:surface}];
      assert.equal(b.hit({clientX:683,clientY:384}).object,expected);
    }
  }finally{await dispose();}
});

test('solid tokens and landmark boats never intercept legal settlement, road, city or robber picks',async()=>{
  const {b,state,dispose}=boardScene(1);
  try{
    await b.models.prepare(state.board);
    state.legal.city=state.legal.settlement;
    state.legal.robber=state.board.tiles.map(t=>t.id);
    for(const mode of ['settlement','road','city','robber']){
      b.set(state,mode);b.scene.updateMatrixWorld(true);b.refreshSiteHints();
      const tokens=b.land.children.filter(object=>object.name.startsWith('number-'));
      const landmarks=b.land.children.filter(object=>object.name.startsWith('PortLandmark:'));
      assert.ok(tokens.length&&landmarks.length);
      const art=[...tokens,...landmarks],occluders=b.siteOccluders();
      assert.ok(art.every(mesh=>mesh.userData.ignoreOcclusion&&!occluders.surfaces.includes(mesh)&&!occluders.sprites.includes(mesh)));
      const tiles=state.board.tiles.filter(t=>t.number);
      const points=mode==='robber'?tiles.map(t=>new THREE.Vector3(t.x,.2675,t.z))
        :b.markerTargets.flatMap(marker=>[marker.position,...(marker.elevatedPosition?[marker.elevatedPosition]:[])]);
      const events=points.map(point=>point.clone().project(b.camera)).map(p=>({clientX:(p.x+1)*683,clientY:(1-p.y)*384}));
      const picks=events.map(e=>b.pick(e,false,false));
      assert.ok(picks.some(p=>p?.kind===({settlement:'vertex',road:'edge',city:'vertex',robber:'tile'})[mode]));
      if(mode==='robber')for(const [i,tile]of tiles.entries())assert.deepEqual(picks[i],{tile:tile.id,kind:'tile',id:tile.id});
      for(const mesh of art)mesh.visible=false;
      assert.deepEqual(events.map(e=>b.pick(e,false,false)),picks);
      for(const mesh of art)mesh.visible=true;
    }
  }finally{await dispose();}
});

test('number chips match the ceramic profile and readable canvas art and reuse assets over eight land rebuilds',async()=>{
  const {b,state,dispose}=boardScene(2);
  b.renderer.capabilities={getMaxAnisotropy:()=>16};
  try{
    await b.models.prepare(state.board);
    b.set(state,'');
    const body=b.land.getObjectByName('number-disk'),rim=b.land.getObjectByName('number-rim'),brass=b.land.getObjectByName('number-brass'),shadow=b.land.getObjectByName('number-shadow');
    const numbered=state.board.tiles.filter(t=>t.number),hot=numbered.filter(t=>t.number===6||t.number===8);
    assert.equal(b.land.children.filter(m=>m.name==='number-disk').length,1);
    assert.equal(body.count,numbered.length);assert.equal(rim.count,hot.length);assert.equal(shadow.count,numbered.length);
    assert.equal(body.geometry.parameters.segments,28);
    assert.ok(body.material.vertexColors&&body.castShadow&&body.receiveShadow);
    assert.ok(body.material.isMeshPhysicalMaterial&&rim.material.isMeshPhysicalMaterial);
    assert.deepEqual([body.material.clearcoat,body.material.clearcoatRoughness,body.material.roughness,body.material.metalness],[.58,.16,.34,.02]);
    assert.equal(rim.material.clearcoat,.65);assert.equal(rim.material.roughness,.22);
    assert.ok(shadow.userData.gtaoIgnore);
    const positions=body.geometry.attributes.position,colors=body.geometry.attributes.color,tint=new THREE.Color();
    for(let i=0;i<positions.count;i++){
      const y=positions.getY(i),expected=y<=.02400001?0x8d6b46:y<=.06200001?0xf5ebd2:0xf6ebd1;
      assert.equal(tint.fromBufferAttribute(colors,i).getHex(),expected);
    }
    body.geometry.computeBoundingBox();assert.equal(body.geometry.boundingBox.min.y,0);
    assert.ok(Math.abs(body.geometry.boundingBox.max.y-.078)<1e-6);
    assert.ok(Math.abs(body.geometry.boundingBox.max.x-.32)<1e-6);
    assert.deepEqual(rim.geometry.parameters,{innerRadius:.274,outerRadius:.296,thetaSegments:28,phiSegments:1,thetaStart:0,thetaLength:2*Math.PI});
    assert.equal(rim.material.color.getHex(),0xb52a1b);
    assert.equal(brass.count,numbered.length);
    assert.equal(brass.geometry.parameters.segments,28);
    assert.equal(brass.material.color.getHex(),0xcfa552);
    assert.equal(brass.material.roughness,.26);assert.equal(brass.material.metalness,.78);
    assert.ok(brass.material.depthTest&&brass.material.depthWrite&&brass.castShadow&&brass.receiveShadow);
    assert.deepEqual([shadow.geometry.parameters.width,shadow.geometry.parameters.height],[.76,.76]);
    assert.ok(shadow.material.transparent&&shadow.material.polygonOffset&&shadow.material.depthTest);
    assert.equal(shadow.material.depthWrite,false);
    assert.deepEqual(shadow.material.map.image.calls.filter(c=>c.method==='addColorStop').map(c=>c.args),[
      [0,'rgba(26, 20, 14, 0.30)'],[.65,'rgba(26, 20, 14, 0.14)'],[1,'rgba(26, 20, 14, 0)'],
    ]);
    const matrix=new THREE.Matrix4();
    for(const [mesh,tiles,y]of [[body,numbered,.2675],[brass,numbered,.2675],[shadow,numbered,.269],[rim,hot,.3465]])tiles.forEach((tile,i)=>{
      mesh.getMatrixAt(i,matrix);
      assert.ok(new THREE.Vector3().setFromMatrixPosition(matrix).distanceTo(new THREE.Vector3(tile.x,y,tile.z))<1e-6);
    });
    const primaryFaces=b.numberFaces.filter(m=>m.name==='number-face');
    const throughFaces=b.numberFaces.filter(m=>m.name==='number-face-through');
    assert.equal(primaryFaces.length,numbered.length);
    assert.equal(throughFaces.length,numbered.length);
    for(const [i,face]of primaryFaces.entries()){
      const {number,x,z}=numbered[i],red=number===6||number===8,ink=red?'#b52a1b':'#173b3d',map=face.material.map;
      assert.deepEqual(face.position.toArray(),[x,.3485,z]);assert.equal(face.userData.number,number);
      assert.equal(face.geometry.parameters.radius,.272);assert.equal(face.geometry.parameters.segments,28);
      assert.equal(face.material.toneMapped,true);
      assert.equal(face.material.bumpMap.colorSpace,THREE.NoColorSpace);
      assert.equal(face.material.bumpScale,.008);
      assert.ok(face.material.bumpMap.image.calls.some(c=>c.method==='fillText'&&c.args[0]===String(number)));
      assert.ok(throughFaces[i].userData.gtaoIgnore);
      assert.ok(face.material.isMeshPhysicalMaterial&&face.material.depthWrite&&face.material.depthTest&&face.material.polygonOffset);
      assert.equal(face.material.polygonOffsetFactor,-1);assert.equal(face.material.polygonOffsetUnits,-1);
      assert.deepEqual([map.image.width,map.image.height,map.anisotropy,map.colorSpace],[256,256,8,THREE.SRGBColorSpace]);
      assert.ok(map.image.calls.some(c=>c.method==='fillRect'&&c.fill==='#f5ebd2'));
      assert.ok(map.image.calls.some(c=>c.method==='stroke'&&c.width===4&&c.stroke===(red?'#b52a1b':'#cbb88f')));
      const innerRing=map.image.calls.findIndex(c=>c.method==='arc'&&c.args[2]===108);
      assert.notEqual(innerRing,-1);
      assert.deepEqual(map.image.calls[innerRing].args,[128,128,108,0,2*Math.PI]);
      const innerStroke=map.image.calls[innerRing+1];
      assert.equal(innerStroke.method,'stroke');
      assert.equal(innerStroke.width,1.8);
      assert.equal(innerStroke.stroke,red?'#c45b33':'rgba(184, 145, 75, 0.48)');
      const sealDots=map.image.calls.filter(c=>c.method==='arc'&&Math.abs(Math.hypot(c.args[0]-128,c.args[1]-128)-113)<1e-9);
      assert.equal(sealDots.length,red?24:0);
      for(const [j,dot]of sealDots.entries())assert.equal(dot.args[2],j%3?1.2:2.6);
      const text=map.image.calls.find(c=>c.method==='fillText');
      assert.deepEqual(text.args,[String(number),128,108]);assert.equal(text.fill,ink);
      assert.equal(text.font,'800 124px "Noto Serif SC","Songti SC",Georgia,serif');
      const pips=map.image.calls.filter(c=>c.method==='arc'&&c.args[1]===194);
      assert.equal(pips.length,6-Math.abs(7-number));
      assert.ok(pips.every((pip,j)=>pip.fill===ink&&pip.args[2]===9.5&&pip.args[0]===128+(j-(pips.length-1)/2)*28));
      const through=throughFaces[i],tMap=through.material.map;
      assert.deepEqual(through.position.toArray(),[x,.3485,z]);assert.equal(through.userData.number,number);
      assert.equal(through.geometry,face.geometry);assert.equal(through.renderOrder,25);
      assert.ok(through.material.transparent&&through.material.depthTest&&!through.material.depthWrite&&through.material.depthFunc===THREE.GreaterDepth);
      assert.ok(through.material.polygonOffset&&through.material.polygonOffsetFactor===-1&&through.material.polygonOffsetUnits===-1);
      assert.ok(tMap.image.calls.some(c=>c.method==='strokeText'&&c.args[0]===String(number)));
      assert.ok(tMap.image.calls.some(c=>c.method==='fillText'&&c.args[0]===String(number)&&c.fill===ink&&c.font===text.font));
    }
    const ray=new THREE.Raycaster(new THREE.Vector3(numbered[0].x,3,numbered[0].z),new THREE.Vector3(0,-1,0));
    b.scene.updateMatrixWorld(true);
    assert.deepEqual(ray.intersectObjects([body,brass,rim,shadow,...b.numberFaces]),[]);
    const top=b.numberFaces[0];
    for(let i=0;i<16;i++){
      const angle=i*Math.PI/8,camera=new THREE.Vector3(Math.sin(angle)*5,4,Math.cos(angle)*5),target=new THREE.Vector3();
      orientNumberTokens(b.numberFaces,camera,target);
      assert.ok(b.numberFaces.every(face=>face.rotation.y===top.rotation.y));
      const up=new THREE.Vector3(0,0,-1).applyEuler(top.rotation);
      assert.ok(up.dot(new THREE.Vector3(-camera.x,0,-camera.z).normalize())>1-1e-9);
    }
    b.label=Board.prototype.label;
    const label=b.portToken('any'),portArt=label.material.map.image;
    assert.deepEqual([portArt.width,portArt.height],[256,128]);
    assert.deepEqual(portArt.calls.filter(c=>c.method==='fill').map(c=>c.fill),['#dfd4bc','#f5f0e3']);
    assert.deepEqual(portArt.calls.filter(c=>c.method==='stroke').map(c=>[c.stroke,c.width]),[
      ['#6e5a3a',5],['#b8914b',2.5],
    ]);
    const ratio=portArt.calls.find(c=>c.method==='fillText');
    assert.deepEqual(ratio.args,['3:1',128,63]);
    assert.equal(ratio.font,'800 60px "Noto Serif SC","Songti SC",Georgia,serif');
    assert.equal(ratio.fill,'#173b3d');
    b.label=()=>new THREE.Sprite(b.assets.materials.get('label'));
    const resourceSnapshot=()=>[
      ...Object.entries(b.assets.geometries).filter(([key])=>key.startsWith('number-')).map(([,value])=>value),
      ...[...b.assets.materials,...b.assets.textures].filter(([key])=>key.startsWith('number-')).map(([,value])=>value),
    ];
    const resources=resourceSnapshot();
    let disposed=0,instances=0;
    for(const resource of resources)resource.addEventListener('dispose',()=>disposed++);
    for(let i=0;i<8;i++){
      for(const name of ['number-disk','number-brass'])b.land.getObjectByName(name).addEventListener('dispose',()=>instances++);
      b.refreshModels=true;b.set(state,'');
      resourceSnapshot().forEach((resource,j)=>assert.equal(resource,resources[j]));
      assert.equal(resourceSnapshot().length,resources.length);assert.equal(disposed,0);
    }
    assert.equal(instances,16);
    await dispose();assert.equal(disposed,resources.length);
  }finally{if(!b.assets.disposed)await dispose();}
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
