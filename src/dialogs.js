// Native dialogs keep focus, Escape and nested-modal semantics. One temporary
// history entry lets the system Back button dismiss the current overlay.
export function installDialogDismissal({beforeOpen=()=>{},beforeClose=()=>{},onStageClose=()=>{},isPopoverOpen=()=>false,onPopoverClose=()=>{},onChange=()=>{},canDismiss=()=>true}={}) {
  const dialogs=[...document.querySelectorAll('dialog')],order=[];
  let clickedTrigger;
  document.addEventListener('click',event=>{
    clickedTrigger=event.target.closest('button, a, summary');
    queueMicrotask(()=>{clickedTrigger=null;});
  },true);
  const marker=`catan-overlay-${Date.now()}`;let ownBack=false,scheduled=false,routeURL=location.href;
  const top=()=>order.filter(dialog=>dialog.open).at(-1);
  function sync(){
    scheduled=false;onChange();
    const open=top()||isPopoverOpen();
    if(open&&!ownBack&&history.state?.catanOverlay!==marker)history.pushState({...history.state,catanOverlay:marker},'',location.href);
    else if(!open&&!ownBack&&history.state?.catanOverlay===marker){ownBack=true;history.back();}
  }
  const schedule=()=>{if(!scheduled){scheduled=true;queueMicrotask(sync);}};
  function dismiss(dialog){beforeClose();if(dialog.id==='stage-dialog')onStageClose();else dialog.close();}
  for(const dialog of dialogs){
    const show=dialog.showModal.bind(dialog);
    let opener,previousFocus;
    dialog.showModal=(trigger)=>{
      if(dialog.open)return;
      beforeOpen(dialog);
      previousFocus=document.activeElement;
      opener=trigger||(clickedTrigger?.closest('#stage-menu[hidden]') ? previousFocus : clickedTrigger)||previousFocus;
      show();
      const index=order.indexOf(dialog);
      if(index>=0)order.splice(index,1);
      order.push(dialog);
      if(dialog.id==='join-dialog')dialog.querySelector('#join-code')?.focus();
      schedule();
    };
    let startedOutside=false;
    const outside=event=>{const r=dialog.getBoundingClientRect();return event.target===dialog&&(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom);};
    dialog.addEventListener('pointerdown',event=>{startedOutside=outside(event);});
    dialog.addEventListener('click',event=>{if(dialog.closedBy!=='any'&&startedOutside&&outside(event)&&top()===dialog&&canDismiss(dialog))dismiss(dialog);startedOutside=false;});
    dialog.addEventListener('cancel',beforeClose);
    dialog.addEventListener('close',()=>{
      if(dialog.open)return;
      beforeClose();
      const focused=document.activeElement,remaining=top();
      if(opener?.isConnected&&opener!==focused&&(!remaining||remaining.contains(opener))&&
        (focused===previousFocus||focused===document.body||dialog.contains(focused)))opener.focus({preventScroll:true});
      opener=previousFocus=null;
      schedule();
    });
  }
  window.addEventListener('popstate',()=>{
    if(ownBack){ownBack=false;history.replaceState(history.state,'',routeURL);schedule();return;}
    const dialog=top();
    if(dialog||isPopoverOpen()){
      history.replaceState(history.state,'',routeURL);
      if(dialog)dismiss(dialog);
      else onPopoverClose();
    }
    schedule();
  });
  return {schedule,replaceURL(url){routeURL=new URL(url,location.href).href;history.replaceState(history.state,'',routeURL);schedule();}};
}
