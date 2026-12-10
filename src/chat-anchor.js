export function resolveChatTrigger(chatButton, menuToggle) {
  return chatButton?.getClientRects().length ? chatButton : menuToggle;
}

function chatViewportBounds(viewport, safe) {
  return {
    left: viewport.offsetLeft + Math.max(8, safe.left),
    top: viewport.offsetTop + Math.max(8, safe.top),
    right: viewport.offsetLeft + viewport.width - Math.max(8, safe.right),
    bottom: viewport.offsetTop + viewport.height - Math.max(8, safe.bottom),
  };
}

function chatSafeArea(element) {
  const style = getComputedStyle(element);
  return Object.fromEntries(['left', 'top', 'right', 'bottom'].map(edge =>
    [edge, parseFloat(style.getPropertyValue(`--chat-safe-${edge}`)) || 0]));
}

const chatViewport = () => window.visualViewport ?? {
  offsetLeft: 0, offsetTop: 0, width: innerWidth, height: innerHeight, scale: 1,
};

export function chatPanelPlacement(anchor, panelWidth, viewport, layoutHeight, safe) {
  const {left, top, right, bottom} = chatViewportBounds(viewport, safe);
  const compact = viewport.scale === 1 && layoutHeight - viewport.height > 80;
  const availableHeight = Math.max(0, bottom - top);
  const width = Math.max(0, right - left);
  const x = Math.max(left, Math.min(anchor.right, right) - Math.min(panelWidth, width));
  // Keep enough room for the composer even when a panned viewport clips the trigger.
  const y = compact ? top : Math.max(top, Math.min(anchor.bottom + 8, bottom - Math.min(160, availableHeight)));
  return {
    x, y, width, height: Math.max(0, bottom - y), compact,
    keyboardOffset: compact ? Math.max(0, layoutHeight - viewport.offsetTop - viewport.height) : 0,
  };
}

export function anchorChatPanel(panel, trigger) {
  if (!panel || !trigger?.getClientRects().length) return;
  const viewport = chatViewport(), safe = chatSafeArea(panel);
  const {left, right} = chatViewportBounds(viewport, safe);
  panel.style.maxWidth = `${Math.max(0, right - left)}px`;
  const placement = chatPanelPlacement(trigger.getBoundingClientRect(), panel.getBoundingClientRect().width, viewport, innerHeight, safe);
  panel.dataset.compact = String(placement.compact);
  panel.style.left = `${placement.x}px`;
  panel.style.top = placement.compact ? 'auto' : `${placement.y}px`;
  panel.style.setProperty('--chat-available-height', `${placement.height}px`);
  panel.style.setProperty('--chat-keyboard-offset', `${placement.keyboardOffset}px`);
}

// Place a bounded preview beside its actual trigger, avoiding public status
// and action controls. Compact docks may use a narrower single-line preview.
export function anchorChatPreview(preview, trigger, blocked=[]) {
  if(!preview?.firstElementChild)return;
  if(!trigger?.isConnected || !trigger.getClientRects().length){preview.style.visibility='hidden';return;}
  const {left,top,right,bottom}=chatViewportBounds(chatViewport(),chatSafeArea(preview));
  const anchor=trigger.getBoundingClientRect(),gap=10;
  for(const desired of [236,196,156,104]) {
    preview.dataset.compact=String(desired<150);
    preview.style.width=`${Math.min(desired,right-left)}px`;
    const {width,height}=preview.getBoundingClientRect();
    const clampX=x=>Math.max(left,Math.min(right-width,x));
    const candidates=[
      [anchor.left-width-gap,anchor.top],[anchor.right+gap,anchor.top],
      [clampX(anchor.right-width),anchor.bottom+gap],[clampX(anchor.left),anchor.bottom+gap],
      [right-width,anchor.bottom+gap],[anchor.left-width-gap,anchor.bottom+gap],
      [clampX(anchor.right-width),anchor.top-height-gap],[clampX(anchor.left),anchor.top-height-gap],
    ];
    for(const r of blocked)if(r.bottom>=anchor.bottom&&r.bottom<anchor.bottom+100) {
      candidates.push([clampX(anchor.right-width),r.bottom+gap],[clampX(anchor.left),r.bottom+gap]);
    }
    const chosen=candidates.find(([x,y])=>x>=left&&x+width<=right&&y>=top&&y+height<=bottom && !blocked.some(r=>x<r.right+4&&x+width>r.left-4&&y<r.bottom+4&&y+height>r.top-4));
    if(chosen){preview.style.visibility='visible';preview.style.left=`${chosen[0]}px`;preview.style.top=`${chosen[1]}px`;return;}
  }
  preview.style.visibility='hidden';
}
