import { anchorChatPreview, resolveChatTrigger } from './chat-anchor.js';
export { resolveChatTrigger };

const PREVIEW_MS = 8000;
const EXIT_MS = 220;
// Only the fresh live tail produces a preview. History and reconnect hydration
// stay in the drawer; message IDs and transport acknowledgements are unchanged.
export class ChatPreview {
  constructor(open,obstacleRects=()=>[],reducedMotion=()=>false) {
    this.obstacleRects=obstacleRects;
    this.reducedMotion=reducedMotion;
    this.root=document.createElement('div');this.root.className='chat-preview';this.root.hidden=true;
    this.root.setAttribute('aria-live','polite');this.root.setAttribute('aria-label','新聊天消息');
    this.button=document.createElement('button');this.button.type='button';
    this.name=document.createElement('strong');this.text=document.createElement('span');
    this.button.append(this.name,this.text);this.root.append(this.button);document.body.append(this.root);
    this.button.onclick=open;
    this.button.addEventListener('pointerenter',()=>this.pause());
    this.button.addEventListener('focus',()=>this.pause());
    this.button.addEventListener('pointerleave',()=>this.resume());
    this.button.addEventListener('blur',()=>this.resume());
    const position=()=>this.position();
    window.addEventListener('resize',position);window.visualViewport?.addEventListener('resize',position);window.visualViewport?.addEventListener('scroll',position);
    document.addEventListener('visibilitychange',()=>{this.hydrated=false;this.clear();});
  }
  clear(){
    clearTimeout(this.timer);this.deadline=0;this.message=null;
    this.root.hidden=true;this.root.classList.remove('is-leaving');this.button.inert=false;
  }
  pause(){
    if(!this.deadline)return;
    this.remaining=Math.max(0,this.deadline-Date.now());
    clearTimeout(this.timer);this.deadline=0;
  }
  resume(){
    if(!this.message||this.deadline||this.button.inert||this.button.matches(':hover, :focus'))return;
    this.deadline=Date.now()+this.remaining;
    this.timer=setTimeout(()=>{
      this.deadline=0;
      if(this.reducedMotion()||getComputedStyle(this.root).visibility==='hidden')return this.clear();
      this.root.classList.add('is-leaving');this.button.inert=true;
      this.timer=setTimeout(()=>this.clear(),EXIT_MS);
    },this.remaining);
  }
  update(state,{connected,room,open=false}={}) {
    if(this.room!==room){this.room=room;this.latest=0;this.snapshot=null;this.hydrated=false;this.clear();}
    if(!state){this.hydrated=false;this.clear();return;}
    // Status callbacks precede the first restored snapshot. Re-rendering the
    // old object must not arm live notices for the reconnect backlog.
    const changed=state!==this.snapshot;this.snapshot=state;
    const messages=state.chat||[], latest=Math.max(this.latest||0,0,...messages.map(m=>m.seq));
    const fresh=this.hydrated&&connected&&changed?messages.filter(m=>m.seq>(this.latest||0)&&m.playerId!==state.me):[];
    this.latest=latest;if(changed||!connected||document.hidden)this.hydrated=connected&&!document.hidden;
    if(!connected||open||document.hidden){if(!this.root.hidden)this.clear();return;}
    if(this.message&&!messages.some(m=>m.id===this.message.id))this.clear();
    const newest=fresh.at(-1);
    if(newest){
      clearTimeout(this.timer);this.deadline=0;this.remaining=PREVIEW_MS;
      this.message=newest;this.root.classList.remove('is-leaving');this.button.inert=false;this.root.hidden=false;
    }
    if(this.message){
      const current=messages.find(m=>m.id===this.message.id)||this.message;
      this.name.textContent=current.name;this.text.textContent=current.text;
      this.button.setAttribute('aria-label',`查看聊天记录，${current.name}：${current.text}`);
      this.position();
      this.resume();
    }
  }
  position(){
    if(this.root.hidden)return;
    if(document.querySelector('dialog[open]')){this.clear();return;}
    const trigger=resolveChatTrigger(document.querySelector('[data-action="openChat"]'),document.querySelector('#stage-menu-toggle'));
    anchorChatPreview(this.root,trigger,this.obstacleRects());
  }
}
