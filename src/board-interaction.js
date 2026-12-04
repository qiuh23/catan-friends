// A wheel burst and a pointer gesture can overlap. Keep the HUD faded until both end.
export function boardInteraction(board) {
  let dragging = false;
  let wheelTimer = 0;
  let active = false;
  function sync() {
    const next = dragging || Boolean(wheelTimer);
    if (active === next) return;
    active = next;
    if (active) board.onInteractStart?.();
    else board.onInteractEnd?.();
  }
  return {
    startPointer() {
      dragging = true;
      sync();
    },
    endPointer() {
      dragging = false;
      sync();
    },
    wheel() {
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        wheelTimer = 0;
        sync();
      }, 260);
      sync();
    },
    dispose() {
      dragging = false;
      clearTimeout(wheelTimer);
      wheelTimer = 0;
      sync();
    },
  };
}
