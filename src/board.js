import {boardInteraction} from './board-interaction.js';
import {portGeometry} from './ports.js';
export { Board } from './board3d.js';
import { LABELS } from '../shared/board.js';
import { resourceIllustration } from './icons.js';
import { terrain } from './terrain.js';
import { boardFrame } from './board-frame.js';
import { feedbackPoints } from './action-camera.js';
import { feedbackAnchor, mapViewKey } from './map-feedback.js';

const SVG_NS='http://www.w3.org/2000/svg';
const tileLabel=tile=>LABELS[tile.resource]+(tile.number?'，'+tile.number+' 点生产':'，不生产资源');

const buildingPath=(kind,x,y,scale=1)=>{
  const points=kind==='city'?[[-12,9],[12,9],[12,-2],[4,-2],[4,-13],[-5,-13],[-5,-5],[-12,-5]]:[[-9,8],[9,8],[9,-1],[0,-10],[-9,-1]];
  return points.map(([px,py],i)=>`${i?'L':'M'}${x+px*scale} ${y+py*scale}`).join('')+'Z';
};

export class FlatBoard {
  constructor(container,onSelect,onHover){
    this.container=container;this.onSelect=onSelect;this.onHover=onHover;
    this.zoom=1;this.pan={x:0,y:0};this.pointers=new Map();this.events=new AbortController();
    this.interaction=boardInteraction(this);
    const options={signal:this.events.signal};
    container.addEventListener('pointerdown',e=>{
      if(!e.target.closest('svg'))return;
      this.cancelFocus();
      if(!this.pointers.size){this.suppressClick=false;this.pointerManual=false;}
      this.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(this.pointers.size===1){this.gesture={kind:'pan',x:e.clientX,y:e.clientY,pan:{...this.pan}};const candidates=this.siteCandidates(e.clientX,e.clientY,e.pointerType==='touch');this.selectSite(candidates[0]&&(!candidates[1]||candidates[1].distance-candidates[0].distance>=6)?candidates[0].el:null);}
      else {const [a,b]=[...this.pointers.values()];this.gesture={kind:'pinch',distance:Math.hypot(a.x-b.x,a.y-b.y),zoom:this.zoom};this.suppressClick=true;this.pointerManual=true;this.selectSite(null);this.interaction.startPointer();this.manualInput();}
    },options);
    window.addEventListener('pointermove',e=>{
      if(!this.pointers.has(e.pointerId))return;
      this.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});const g=this.gesture;
      if(this.pointers.size===2&&g?.kind==='pinch') {
        const [a,b]=[...this.pointers.values()],distance=Math.hypot(a.x-b.x,a.y-b.y),next=g.zoom*distance/(g.distance||1);
        this.zoomAt(next/this.zoom,(a.x+b.x)/2,(a.y+b.y)/2);
      } else if(this.pointers.size===1&&g?.kind==='pan') {
        const dx=e.clientX-g.x,dy=e.clientY-g.y;
        if(Math.hypot(dx,dy)>3&&!this.pointerManual){this.suppressClick=true;this.pointerManual=true;this.selectSite(null);this.interaction.startPointer();this.manualInput();}
        if(this.suppressClick){this.pan={x:g.pan.x+dx/this.scale,y:g.pan.y+dy/this.scale};this.resize();}
      }
    },options);
    const release=e=>{
      if(!this.pointers.delete(e.pointerId))return;
      if(e.type==='pointercancel'){this.suppressClick=true;this.selectSite(null);}
      if(!this.pointers.size){this.gesture=null;this.interaction.endPointer();}
    };
    window.addEventListener('pointerup',release,options);window.addEventListener('pointercancel',release,options);
    container.addEventListener('wheel',e=>{e.preventDefault();this.interaction.wheel();this.manualInput();this.zoomAt(Math.exp(-e.deltaY*.0015),e.clientX,e.clientY);},{...options,passive:false});
    container.addEventListener('keydown',e=>{
      if(['+','=','-','0'].includes(e.key)){e.preventDefault();if(e.key==='0'){this.reset();this.onReset?.();}else this.zoomBy(e.key==='-'?.8:1.25);}
    },options);
    this.observer=new ResizeObserver(()=>{this.cancelFocus();this.resize();});this.observer.observe(container);
  }
  reset(){this.cancelFocus();this.followZoomBaseline=null;this.zoom=1;this.pan={x:0,y:0};this.resize();}
  zoomBy(factor){if(Number.isFinite(factor)&&factor>0){this.manualInput();this.zoomAt(factor);}}
  manualInput(){this.cancelFocus();this.followZoomBaseline=null;this.onManual?.();}
  cancelFocus(){cancelAnimationFrame(this.focusFrame);this.focusFrame=0;}
  selectSite(el){
    this.selectedSite=el;
    if(!el?.hasAttribute('data-id')&&!el?.hasAttribute('data-port'))el=null;
    const port=el?.hasAttribute('data-port')?Number(el.dataset.port):el&&this.mode!=='road'?this.state.board.ports.find(p=>p.vertices.includes(Number(el.dataset.id)))?.id:null;
    for(const entry of this.container.querySelectorAll('[data-port]'))entry.dataset.selected=String(Number(entry.dataset.port)===port);
    for(const site of this.container.querySelectorAll('[data-id]')){
      const selected=site===el;site.dataset.selected=String(selected);
      site.querySelector('[data-marker-fill]')?.setAttribute(this.mode==='road'?'fill':'stroke',selected?'#687f63':'#9d8c55');
      site.querySelector('[data-marker-rim]')?.setAttribute('opacity',selected?'1':'0');
    }
    if(this.svg){
      this.svg.dataset.selectedSite=el?.hasAttribute('data-id')?`${this.mode==='road'?'edge':'vertex'}:${el.dataset.id}`:'';
    }
  }
  siteCandidates(clientX,clientY,touch=false) {
    return [...this.container.querySelectorAll('[data-id]')].map(el=>{
      const center=new DOMPoint(Number(el.getAttribute('cx')),Number(el.getAttribute('cy'))).matrixTransform(el.getScreenCTM());
      return {el,distance:Math.hypot(center.x-clientX,center.y-clientY)};
    }).filter(p=>p.distance<=(touch?22:11)).sort((a,b)=>a.distance-b.distance);
  }
  point(x,z){return this.landscape?{x:z*50+300,y:-x*50+290}:{x:x*50+300,y:z*50+290};}
  projectFeedbackTarget(target) {
    const anchor=feedbackAnchor(this.state?.board,target),svg=this.container.querySelector('svg'),matrix=svg?.getScreenCTM();
    if(!anchor||!matrix)return null;
    const local=this.point(anchor.x,anchor.z),screen=new DOMPoint(local.x,local.y).matrixTransform(matrix),rect=this.container.getBoundingClientRect();
    const x=screen.x-rect.left,y=screen.y-rect.top;
    return {x,y,visible:Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&y>=0&&x<=rect.width&&y<=rect.height};
  }
  projectNumberObstacles() {
    const matrix=this.container.querySelector('svg')?.getScreenCTM(),rect=this.container.getBoundingClientRect();
    if(!matrix||!this.state?.board)return [];
    const rx=18*Math.hypot(matrix.a,matrix.c)+2,ry=18*Math.hypot(matrix.b,matrix.d)+2;
    return this.state.board.tiles.filter(tile=>tile.number).map(tile=>{
      const p=this.point(tile.x,tile.z),center=new DOMPoint(p.x,p.y+3).matrixTransform(matrix);
      return {x:center.x-rect.left-rx,y:center.y-rect.top-ry,width:rx*2,height:ry*2};
    });
  }
  projectObstacles(elements){
    const bounds=this.container.getBoundingClientRect(),rects=[];
    for(const el of elements){
      const {left,top,width,height}=el.getBoundingClientRect();
      const x=left-bounds.left,y=top-bounds.top;
      if([x,y,width,height].every(Number.isFinite)&&width>0&&height>0&&x<bounds.width&&y<bounds.height&&x+width>0&&y+height>0){
        rects.push({x,y,width,height});
      }
    }
    return rects;
  }
  projectPortObstacles(){
    return this.projectObstacles(this.layers?.ports.querySelectorAll('[data-port-label]')||[]);
  }
  projectLegalObstacles(){
    if(!this.layers)return [];
    if(this.mode==='robber')return this.projectObstacles(this.layers.terrain.querySelectorAll('[data-tile][tabindex] > polygon:first-of-type'));
    const markers=[...this.layers.legal.children].map(el=>el.querySelector(el.dataset.selected==='true'?'[data-marker-rim]':'[data-marker-fill]'));
    return this.projectObstacles(markers);
  }
  exportView(){return {kind:'2d',mapKey:mapViewKey(this.state?.board),zoom:this.zoom,pan:{...this.pan},landscape:this.landscape};}
  importView(view) {
    if(view?.kind!=='2d'||view.mapKey!==mapViewKey(this.state?.board)||!Number.isFinite(view.zoom)||view.zoom<1||view.zoom>4||!Number.isFinite(view.pan?.x)||!Number.isFinite(view.pan?.y))return false;
    this.cancelFocus();this.followZoomBaseline=null;this.zoom=view.zoom;this.pan={...view.pan};
    if(view.landscape!==this.landscape)this.pan=this.landscape?{x:this.pan.y,y:-this.pan.x}:{x:-this.pan.y,y:this.pan.x};
    this.resize();return true;
  }
  setFeedback(event,{reducedMotion=this.reducedMotion??false}={}) {
    this.feedback=event;this.reducedMotion=reducedMotion;
    const svg=this.svg;if(!svg||!this.state?.board)return;
    const layer=svg.querySelector('[data-feedback-layer]');
    const b=this.state.board;
    layer.innerHTML=(event?.targets||[]).map(target=>{
      const points=feedbackPoints(b,{targets:[target]});if(!points.length)return '';
      if(target.kind==='edge') {const a=this.point(points[0].x,points[0].z),c=this.point(points[1].x,points[1].z),length=Math.hypot(c.x-a.x,c.y-a.y),angle=Math.atan2(c.y-a.y,c.x-a.x)*180/Math.PI;return `<g transform="translate(${(a.x+c.x)/2} ${(a.y+c.y)/2}) rotate(${angle})"><rect x="${-length*.34}" y="-7" width="${length*.68}" height="14" rx="2" fill="none" stroke="#628f7c" stroke-width="1.6" stroke-dasharray="6 3"/></g>`;}
      if(target.kind==='tile'){const tile=b.tiles[target.id],path=tile.vertices.map(id=>{const v=b.vertices[id],p=this.point(tile.x+(v.x-tile.x)*.94,tile.z+(v.z-tile.z)*.94);return `${p.x},${p.y}`;}).join(' ');return `<polygon class="${['robber','steal','blocked'].includes(event.targetKinds?.[`${target.kind}:${target.id}`]||event.kind)?'robber-outline':'production-outline'}" points="${path}" fill="none" stroke="#d3ac54" stroke-width="4"/>`;}
      if(target.kind==='port'){
        const port=b.ports.find(port=>port.id===target.id),{landmark}=portGeometry(b,port),p=this.point(landmark.x,landmark.z);
        return `<circle cx="${p.x}" cy="${p.y}" r="17" fill="none" stroke="#628f7c" stroke-width="3"/><circle cx="${p.x}" cy="${p.y}" r="17" fill="none" stroke="#c99b3f" stroke-width="2" stroke-dasharray="5 3"/>`;
      }
      const p=this.point(points[0].x,points[0].z);return `<circle cx="${p.x}" cy="${p.y}" r="14" fill="none" stroke="#628f7c" stroke-width="1.8" stroke-dasharray="5 3"/>`;
    }).join('');
    svg.dataset.feedbackTargets=JSON.stringify(event?.targets||[]);
  }
  focusFeedback(event,{reducedMotion=false,manual=false}={}) {
    if(this.pointers.size||reducedMotion&&!manual)return false;
    const points=feedbackPoints(this.state?.board,event).map(p=>this.point(p.x,p.z)),bounds=this.contentBounds;if(!points.length||!bounds)return false;
    const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x)),minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
    const f=boardFrame(this.container.clientWidth,this.container.clientHeight,this.padding),baseScale=Math.min(f.width/bounds.width,f.height/bounds.height)*.96;
    this.followZoomBaseline??=this.zoom;
    const zoom=Math.max(1,Math.min(2.5,this.followZoomBaseline*1.16,f.width/(maxX-minX+100)/baseScale,f.height/(maxY-minY+100)/baseScale));
    const pan={x:bounds.x+bounds.width/2-(minX+maxX)/2,y:bounds.y+bounds.height/2-(minY+maxY)/2},from={pan:{...this.pan},zoom:this.zoom};
    this.cancelFocus();
    if(reducedMotion){this.pan=pan;this.zoom=zoom;this.resize();return true;}
    const start=performance.now(),step=now=>{const t=Math.min(1,(now-start)/450),ease=t*t*(3-2*t);this.pan={x:from.pan.x+(pan.x-from.pan.x)*ease,y:from.pan.y+(pan.y-from.pan.y)*ease};this.zoom=from.zoom+(zoom-from.zoom)*ease;this.resize();this.focusFrame=t<1?requestAnimationFrame(step):0;};
    this.focusFrame=requestAnimationFrame(step);return true;
  }
  zoomAt(factor,clientX,clientY) {
    const svg=this.container.querySelector('svg');if(!svg)return;
    const rect=svg.getBoundingClientRect(),x=clientX==null ? .5 : (clientX-rect.left)/rect.width,y=clientY==null ? .5 : (clientY-rect.top)/rect.height;
    const before={x:svg.viewBox.baseVal.x+x*svg.viewBox.baseVal.width,y:svg.viewBox.baseVal.y+y*svg.viewBox.baseVal.height};
    this.zoom=Math.max(1,Math.min(4,this.zoom*factor));this.resize();
    this.pan.x+=svg.viewBox.baseVal.x+x*svg.viewBox.baseVal.width-before.x;
    this.pan.y+=svg.viewBox.baseVal.y+y*svg.viewBox.baseVal.height-before.y;this.resize();
  }
  setViewportPadding(padding={}) {
    const key=JSON.stringify([padding.top||0,padding.right||0,padding.bottom||0,padding.left||0]);
    if(key===this.paddingKey)return;this.paddingKey=key;this.padding=padding;this.cancelFocus();this.resize();
  }
  resize() {
    const svg=this.container.querySelector('svg'),bounds=this.contentBounds,w=this.container.clientWidth,h=this.container.clientHeight;
    if(!svg||!bounds||!w||!h)return;
    if(this.landscape!==(w>h)&&this.state){this.set(this.state,this.mode);return;}
    const f=boardFrame(w,h,this.padding),scale=this.scale=Math.min(f.width/bounds.width,f.height/bounds.height)*.96*this.zoom;
    const x=bounds.x-f.left/scale-(f.width/scale-bounds.width)/2-this.pan.x,y=bounds.y-f.top/scale-(f.height/scale-bounds.height)/2-this.pan.y;
    svg.setAttribute('viewBox',`${x} ${y} ${w/scale} ${h/scale}`);
    this.onProjectionChange?.();
  }
  set(state,mode){
    const b=state.board;if(!b)return;
    const sceneChanged=Boolean(state.homeDemo)!==Boolean(this.homeShowcase);
    if(sceneChanged){this.zoom=1;this.pan={x:0,y:0};this.homeShowcase=Boolean(state.homeDemo);}
    this.state=state;this.mode=mode;
    const mapKey=mapViewKey(b);if(mapKey!==this.mapKey){this.mapKey=mapKey;this.followZoomBaseline=null;}
    const landscape=this.container.clientWidth>this.container.clientHeight;
    if(this.landscape!==undefined&&this.landscape!==landscape)this.pan=landscape?{x:this.pan.y,y:-this.pan.x}:{x:-this.pan.y,y:this.pan.x};
    this.landscape=landscape;
    const svg=this.svg??=this.mountSVG();
    const active=svg.contains(document.activeElement)?document.activeElement:null;
    const activeTile=active?.closest('[data-tile]')?.dataset.tile;
    const point=(x,z)=>this.point(x,z);

    const terrainKey=JSON.stringify([landscape,b.vertices.map(v=>[v.x,v.z]),b.tiles]);
    const terrainChanged=terrainKey!==this.terrainKey;
    if(terrainChanged){
      this.terrainKey=terrainKey;
      this.layers.terrain.innerHTML=this.terrainMarkup(b,point);
    }
    const robberKey=JSON.stringify([landscape,state.robber,b.tiles[state.robber]?.x,b.tiles[state.robber]?.z]);
    if(robberKey!==this.robberKey){
      this.robberKey=robberKey;
      const tile=b.tiles[state.robber];
      const {x,y}=tile?point(tile.x,tile.z):{};
      this.layers.robber.innerHTML=tile?`<rect x="${x-21}" y="${y+22}" width="42" height="17" rx="6" fill="#283e39"/><text x="${x}" y="${y+34}" text-anchor="middle" font-size="11" fill="#fff7e4">强盗</text>`:'';
    }

    const geometryKey=JSON.stringify([landscape,mapKey,b.edges.map(e=>[e.a,e.b])]);
    const geometryChanged=geometryKey!==this.geometryKey;
    this.geometryKey=geometryKey;
    const colors=new Map(state.players.map(p=>[p.id,p.color]));
    const color=id=>colors.get(id)||'#173b3d';
    const portKey=JSON.stringify([geometryKey,b.ports.map(p=>p.vertices.map(id=>{
      const {level,owner}=b.vertices[id];
      return level>0&&owner?[owner,colors.get(owner)]:null;
    }))]);
    if(portKey!==this.portKey){
      this.portKey=portKey;
      this.updatePorts(b,point,colors,geometryChanged);
    }
    const piecesKey=JSON.stringify([geometryKey,b.edges.map(e=>e.owner&&color(e.owner)),b.vertices.map(v=>v.owner&&[color(v.owner),v.level])]);
    if(piecesKey!==this.piecesKey){
      this.piecesKey=piecesKey;
      this.updatePieces(b,point,color);
    }
    const legalKey=JSON.stringify([geometryKey,mode,state.legal?.[mode]]);
    const legalChanged=legalKey!==this.legalKey;
    if(terrainChanged||legalChanged){
      this.legalKey=legalKey;
      const obsolete=this.updateLegal(state,mode,point,geometryChanged);
      if(active){
        const replacement=activeTile==null?active:this.layers.terrain.querySelector(`[data-tile="${activeTile}"][tabindex="0"]`);
        const next=replacement?.isConnected&&!obsolete.some(node=>node.contains(replacement))
          ?replacement
          :this.legalNodes.values().next().value||this.layers.terrain.querySelector('[data-tile][tabindex="0"]')||svg;
        if(next!==document.activeElement)next.focus({preventScroll:true});
      }
      for(const node of obsolete)node.remove();
    }

    if(geometryChanged)this.updateBounds(b,point);
    if(geometryChanged||sceneChanged)this.resize();
    if(terrainChanged||geometryChanged){
      this.setFeedback(this.feedback,{reducedMotion:this.reducedMotion});
    }
    if((geometryChanged||legalChanged||terrainChanged)&&this.selectedSite){
      const selected=this.selectedSite;
      this.selectSite(selected.isConnected&&selected.hasAttribute('tabindex')?selected:null);
    }
  }
  mountSVG(){
    const svg=document.createElementNS(SVG_NS,'svg');
    svg.setAttribute('role','group');
    svg.setAttribute('tabindex','0');
    svg.setAttribute('aria-label','卡坦岛二维棋盘，拖动平移，双指或加减键缩放；Tab 选择位置，回车落子，0 复位');
    svg.style.touchAction='none';
    svg.innerHTML=`<defs><pattern id="terrain-wood" width="14" height="14" patternUnits="userSpaceOnUse"><path d="m3 2 4 8H0ZM10 8l3 5H7Z" fill="#244e3c" opacity=".14"/></pattern><pattern id="terrain-brick" width="18" height="12" patternUnits="userSpaceOnUse"><path d="M0 6h18M9 0v6M4 6v6M14 6v6" stroke="#754d35" opacity=".16" fill="none"/></pattern><pattern id="terrain-wheat" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M6 12V1M6 5 2 2M6 8l4-4" stroke="#917126" opacity=".22" fill="none"/></pattern><pattern id="terrain-sheep" width="18" height="16" patternUnits="userSpaceOnUse"><path d="M2 13q4-4 8 0M8 5q3-3 6 0" stroke="#456d35" opacity=".17" fill="none"/></pattern><pattern id="terrain-ore" width="18" height="16" patternUnits="userSpaceOnUse"><path d="m1 15 6-11 7 11M5 8l2-4 3 5" stroke="#405c68" opacity=".19" fill="none"/></pattern><pattern id="terrain-desert" width="22" height="14" patternUnits="userSpaceOnUse"><path d="M1 9q5-6 10 0t10 0" stroke="#9d8452" opacity=".18" fill="none"/></pattern></defs>`;
    this.layers={};
    for(const name of ['terrain','robber','ports','pieces','legal']){
      const layer=this.layers[name]=document.createElementNS(SVG_NS,'g');
      layer.setAttribute('data-layer',name);
      if(name==='robber')layer.setAttribute('pointer-events','none');
      svg.append(layer);
    }
    const feedback=document.createElementNS(SVG_NS,'g');
    feedback.setAttribute('data-feedback-layer','');
    feedback.setAttribute('pointer-events','none');
    feedback.setAttribute('aria-hidden','true');
    svg.append(feedback);
    svg.onclick=e=>{
      if(e.detail===0||this.suppressClick)return;
      const candidates=this.siteCandidates(e.clientX,e.clientY,e.pointerType==='touch');
      if(!candidates.length){if(!this.pointerManual&&!e.target.closest('[role="button"]'))this.onBlankTap?.();return;}
      if(e.pointerType==='touch'&&candidates[1]&&candidates[1].distance-candidates[0].distance<6){this.onHover('相邻落点较近，请放大棋盘后再点选。');return;}
      this.selectSite(candidates[0].el);this.onSelect({kind:this.mode==='road'?'edge':'vertex',id:Number(candidates[0].el.dataset.id)});
    };
    this.container.append(svg);
    return svg;
  }
  activate(el,kind,id,name){
    el.setAttribute('role','button');
    el.setAttribute('tabindex','0');
    el.setAttribute('aria-label',name);
    el.onclick=e=>{
      if(kind==='port'||kind==='tile')e?.stopPropagation();
      if(e?.detail&&this.suppressClick)return;
      this.selectSite(el);
      if(kind==='tile'||kind==='port'||!e?.detail)this.onSelect({kind,id});
    };
    el.onfocus=()=>this.selectSite(el);
    el.onblur=()=>this.selectSite(null);
    el.onpointerenter=()=>this.selectSite(el);
    el.onpointerleave=()=>{if(document.activeElement!==el)this.selectSite(null);};
    el.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();el.onclick();}};
  }
  updateLegal(state,mode,point,geometryChanged){
    const b=state.board,legal=state.legal?.[mode]||[];
    const keys=['road','settlement','city'].includes(mode)?legal.map(id=>[`${mode}:${id}`,id]):[];
    const nodes=this.legalNodes??=new Map();
    const wanted=new Set(keys.map(([key])=>key));
    const obsolete=[];
    for(const [key,el] of nodes)if(!wanted.has(key)){obsolete.push(el);nodes.delete(key);}
    for(const [key,id] of keys){
      let el=nodes.get(key);
      const added=!el;
      if(added){
        el=document.createElementNS(SVG_NS,'g');
        el.setAttribute('data-id',id);
        el.setAttribute('data-site-shape',mode);
        el.setAttribute('data-selected','false');
        this.activate(el,mode==='road'?'edge':'vertex',id,`${mode==='road'?'铺设道路':mode==='city'?'升级城市':'建造村庄'} · 位置 ${id+1}`);
        this.layers.legal.append(el);
        nodes.set(key,el);
      }
      if(added||geometryChanged){
        const {center:{x,y},shape}=this.legalShape(b,mode,id,point);
        el.setAttribute('cx',x);
        el.setAttribute('cy',y);
        el.innerHTML=`<circle cx="${x}" cy="${y}" r="13" fill="transparent"/>${shape}`;
      }
    }
    const robberSites=new Set(mode==='robber'?legal:[]);
    for(const el of this.layers.terrain.querySelectorAll('[data-tile]')){
      const id=Number(el.dataset.tile),tile=b.tiles[id],wasActive=el.hasAttribute('tabindex');
      if(robberSites.has(id)){
        if(!wasActive)this.activate(el,'tile',id,`将强盗移动至 ${LABELS[tile.resource]}地块 ${id+1}`);
      }else if(wasActive){
        el.setAttribute('role','img');
        el.removeAttribute('tabindex');
        el.setAttribute('aria-label',tileLabel(tile));
        el.onclick=el.onfocus=el.onblur=el.onpointerenter=el.onpointerleave=el.onkeydown=null;
      }
    }
    return obsolete;
  }
  updatePorts(b,point,colors,geometryChanged){
    const nodes=this.portNodes??=new Map(),wanted=new Set(b.ports.map(p=>p.id));
    for(const [id,el] of nodes)if(!wanted.has(id)){el.remove();nodes.delete(id);}
    for(const p of b.ports){
      let el=nodes.get(p.id);
      if(!el){
        el=document.createElementNS(SVG_NS,'g');
        el.setAttribute('data-port',p.id);
        this.layers.ports.append(el);
        nodes.set(p.id,el);
      }
      const {label,arms}=portGeometry(b,p);
      if(geometryChanged){
        this.drawPortLabel(el,p,point(label.x,label.z));
        el.querySelector('[data-port-arms]').innerHTML=arms.map(arm=>{
          const a=point(arm.from.x,arm.from.z),c=point(arm.to.x,arm.to.z);
          const v=b.vertices[arm.vertex],center=point(v.x,v.z);
          const segment=`x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}"`;
          return `<line ${segment} stroke="#725b40" stroke-width="9"/><line ${segment} stroke-width="5" data-arm/><circle cx="${center.x}" cy="${center.y}" fill="none" stroke-width="2" data-arm-ring/>`;
        }).join('');
      }
      const innerLines=el.querySelectorAll('[data-arm]'),rings=el.querySelectorAll('[data-arm-ring]');
      arms.forEach((arm,index)=>{
        const color=colors.get(arm.owner)||'#ab8d62';
        innerLines[index].setAttribute('stroke',color);
        rings[index].setAttribute('stroke',color);
        rings[index].setAttribute('r',arm.owner?10:7);
      });
    }
  }
  drawPortLabel(el,p,{x:px,y:py}){
    const name=p.resource==='any'?'普通港口 3:1':LABELS[p.resource]+'港口 2:1';
    this.activate(el,'port',p.id,`${name}，落点 ${p.vertices.map(id=>id+1).join('、')}`);
    el.innerHTML=`<title>${name}</title><g data-port-arms></g><rect data-port-label x="${px-30}" y="${py-14}" width="60" height="29" rx="6" fill="#dfd4bc" stroke="#6e5a3a" stroke-width="1.3"/><rect x="${px-30}" y="${py-14}" width="60" height="27" rx="6" fill="#f5f0e3" stroke="#6e5a3a" stroke-width="1.2"/><rect x="${px-27.5}" y="${py-11.5}" width="55" height="22" rx="4" fill="none" stroke="#b8914b" stroke-width=".85"/>${p.resource!=='any'?resourceIllustration(p.resource).replace('<svg ',`<svg x="${px-27}" y="${py-13}" width="25" height="25" `):''}<text x="${p.resource==='any'?px:px+12}" y="${py+5}" text-anchor="middle" font-family="&quot;Noto Serif SC&quot;,&quot;Songti SC&quot;,Georgia,serif" font-size="14" font-weight="700" fill="#173b3d">${p.resource==='any'?'3:1':'2:1'}</text>`;
  }
  terrainMarkup(b,point){
    const pos=v=>{const p=point(v.x,v.z);return `${p.x},${p.y}`;};
    return b.tiles.map(t=>{const {x,y}=point(t.x,t.z),hot=[6,8].includes(t.number),dots=t.number?6-Math.abs(7-t.number):0;return `<g data-tile="${t.id}" role="img" aria-label="${tileLabel(t)}"><title>${LABELS[t.resource]}${t.number?' · '+t.number+' 点':''}</title><polygon points="${t.vertices.map(id=>pos(b.vertices[id])).join(' ')}" fill="#${terrain[t.resource].toString(16)}" stroke="#f2f0df" stroke-width="2"/><polygon points="${t.vertices.map(id=>pos(b.vertices[id])).join(' ')}" fill="url(#terrain-${t.resource})"/>${t.resource!=='desert'?resourceIllustration(t.resource).replace('<svg ',`<svg x="${x-13}" y="${y-42}" width="26" height="26" `):''}${t.number?`<circle cx="${x}" cy="${y+3}" r="18" fill="#fbf3df" stroke="${hot?'#c45b33':'#b8914b'}" stroke-width="1.6"/><circle cx="${x}" cy="${y+3}" r="15.4" fill="none" stroke="${hot?'#d4826e':'#cbb88f'}" stroke-width=".8"/><text x="${x}" y="${y+8}" text-anchor="middle" font-family="&quot;Noto Serif SC&quot;,&quot;Songti SC&quot;,Georgia,serif" font-size="19" font-weight="700" fill="${hot?'#a93f28':'#173b3d'}">${t.number}</text>${Array.from({length:dots},(_,i)=>`<circle cx="${x+(i-(dots-1)/2)*4}" cy="${y+15}" r="1.1" fill="${hot?'#a93f28':'#173b3d'}"/>`).join('')}`:''}</g>`;}).join('');
  }
  updatePieces(b,point,color){
    const roads=b.edges.filter(e=>e.owner).map(e=>{const a=point(b.vertices[e.a].x,b.vertices[e.a].z),c=point(b.vertices[e.b].x,b.vertices[e.b].z),path=`M${a.x+(c.x-a.x)*.10} ${a.y+(c.y-a.y)*.10}L${c.x+(a.x-c.x)*.10} ${c.y+(a.y-c.y)*.10}`;return `<g role="img" aria-label="道路"><path d="${path}" stroke="#203a3e" stroke-width="12" stroke-linecap="round"/><path d="${path}" stroke="#fff5da" stroke-width="9" stroke-linecap="round"/><path d="${path}" stroke="${color(e.owner)}" stroke-width="6" stroke-linecap="round"/></g>`;}).join('');
    const buildings=b.vertices.filter(v=>v.owner).map(v=>{const {x,y}=point(v.x,v.z),kind=v.level===2?'city':'settlement',path=buildingPath(kind,x,y);return `<g data-building="${kind}" role="img" aria-label="${kind==='city'?'城市':'村庄'}"><path d="${path}" fill="#fff5da" stroke="#203a3e" stroke-width="5" stroke-linejoin="round"/><path d="${path}" fill="${color(v.owner)}" stroke="#fff5da" stroke-width="1.8" stroke-linejoin="round"/>${kind==='settlement'?`<path d="M${x-8} ${y-1}L${x} ${y-9}L${x+8} ${y-1}" fill="none" stroke="#203a3e" stroke-width="2"/>`:`<path d="M${x-4} ${y-5}V${y-11}M${x+3} ${y-2}H${x+10}" fill="none" stroke="#fff5da" stroke-width="2"/>`}<path d="M${x-2} ${y+7}V${y+1}H${x+2}V${y+7}" fill="#203a3e"/></g>`;}).join('');
    this.layers.pieces.innerHTML=roads+buildings;
  }
  legalShape(b,mode,id,point){
    if(mode==='road'){
      const edge=b.edges[id],a=b.vertices[edge.a],v=b.vertices[edge.b];
      const start=point(a.x,a.z),end=point(v.x,v.z);
      const center={x:(start.x+end.x)/2,y:(start.y+end.y)/2};
      const {x,y}=center,angle=Math.atan2(end.y-start.y,end.x-start.x)*180/Math.PI;
      const shape=`<g transform="rotate(${angle} ${x} ${y})"><rect x="${x-14}" y="${y-3.5}" width="28" height="7" rx="1.5" fill="none" stroke="#687f63" stroke-width="1.2" opacity="0" data-marker-rim/><rect x="${x-13}" y="${y-.7}" width="26" height="1.4" rx=".7" fill="#9d8c55" data-marker-fill/></g>`;
      return {center,shape};
    }
    const vertex=b.vertices[id],center=point(vertex.x,vertex.z),{x,y}=center;
    const shape=`<circle cx="${x}" cy="${y}" r="${mode==='city'?15:10}" fill="none" stroke="#687f63" stroke-width="1.3" opacity="0" data-marker-rim/><circle cx="${x}" cy="${y}" r="${mode==='city'?12:5.8}" fill="none" stroke="#9d8c55" stroke-width="1.4" data-marker-fill/>`;
    return {center,shape};
  }
  updateBounds(b,point){
    const extents=b.vertices.map(v=>point(v.x,v.z));
    for(const p of b.ports){const g=portGeometry(b,p),{x:px,y:py}=point(g.label.x,g.label.z);extents.push({x:px-32,y:py-16},{x:px+32,y:py+16});}
    const minX=Math.min(...extents.map(p=>p.x))-8,minY=Math.min(...extents.map(p=>p.y))-8,maxX=Math.max(...extents.map(p=>p.x))+8,maxY=Math.max(...extents.map(p=>p.y))+8;
    this.contentBounds={x:minX,y:minY,width:maxX-minX,height:maxY-minY};
  }
  dispose(){this.onProjectionChange=null;this.cancelFocus();this.events.abort();this.interaction.dispose();this.observer.disconnect();this.container.innerHTML='';}
}
