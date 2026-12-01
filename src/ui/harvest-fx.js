import { resourceIllustration } from '../icons.js';

const MAX_FLIGHT_BADGES = 12;
const SAMPLES = 12;

function escapeAttr(value) {
  const text = String(value ?? '');
  return typeof globalThis.CSS?.escape === 'function'
    ? globalThis.CSS.escape(text)
    : text.replace(/["\\]/g, '\\$&');
}

// Pure quadratic Bezier keyframe generator using compositor-only transform/opacity.
export function buildArcKeyframes(start, end, { arcLift, maxTilt = 5 } = {}) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  const lift = Number.isFinite(arcLift) ? arcLift : Math.min(112, Math.max(38, dist * 0.28));
  const ctrlX = (start.x + end.x) / 2 + Math.max(-28, Math.min(28, dx * 0.08));
  const ctrlY = Math.min(start.y, end.y) - lift;
  const tiltDir = dx >= 0 ? 1 : -1;
  const frames = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    const inv = 1 - t;
    const x = inv * inv * start.x + 2 * inv * t * ctrlX + t * t * end.x;
    const y = inv * inv * start.y + 2 * inv * t * ctrlY + t * t * end.y;
    const scale =
      t < 0.16
        ? 0.68 + (t / 0.16) * 0.38
        : t < 0.78
          ? 1.06 - ((t - 0.16) / 0.62) * 0.06
          : 1.0 - ((t - 0.78) / 0.22) * 0.24;
    const opacity =
      t < 0.12
        ? t / 0.12
        : t < 0.84
          ? 1
          : Math.max(0.12, 1 - ((t - 0.84) / 0.16) * 0.88);
    const tilt = Math.sin(Math.PI * t) * maxTilt * tiltDir;
    frames.push({
      offset: t,
      transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)}) rotate(${tilt.toFixed(2)}deg)`,
      opacity: Number(opacity.toFixed(3)),
    });
  }
  return frames;
}

export function createHarvestFx({
  getLayer = () => document.getElementById('fx-layer'),
  getBoardEl = () => document.getElementById('board'),
  query = selector => document.querySelector(selector),
} = {}) {
  const timers = new Set();
  const animations = new Set();
  const nodes = new Set();
  const pulseTimers = new Map();

  function scheduleTimer(fn, delay) {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, delay);
    timers.add(id);
    return id;
  }

  function clearPulse(el, className) {
    const key = `${className}`;
    const map = pulseTimers.get(el);
    if (!map) return;
    const existing = map.get(key);
    if (existing) {
      clearTimeout(existing);
      map.delete(key);
    }
    if (!map.size) pulseTimers.delete(el);
    el?.classList?.remove(className);
  }

  function pulse(el, className, durationMs = 460) {
    if (!el?.classList) return;
    clearPulse(el, className);
    el.classList.add(className);
    let map = pulseTimers.get(el);
    if (!map) {
      map = new Map();
      pulseTimers.set(el, map);
    }
    const id = setTimeout(() => {
      clearPulse(el, className);
    }, durationMs);
    map.set(className, id);
  }

  function clear() {
    for (const id of timers) clearTimeout(id);
    timers.clear();
    for (const anim of [...animations]) {
      try { anim.cancel(); } catch {}
    }
    animations.clear();
    for (const node of [...nodes]) node.remove();
    nodes.clear();
    for (const [el, map] of [...pulseTimers.entries()]) {
      for (const [className, id] of map.entries()) {
        clearTimeout(id);
        el?.classList?.remove(className);
      }
    }
    pulseTimers.clear();
  }

  function visibleCenter(el, layerRect) {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: rect.left + rect.width / 2 - layerRect.left,
      y: rect.top + rect.height / 2 - layerRect.top,
    };
  }

  function launchFlights(flights, { canRun, projectTile, meId }) {
    if (!canRun() || !Array.isArray(flights) || !flights.length) return;
    const layer = getLayer();
    const boardEl = getBoardEl();
    if (!layer || !boardEl) return;
    const layerRect = layer.getBoundingClientRect();
    const boardRect = boardEl.getBoundingClientRect();
    if (!layerRect.width || !layerRect.height) return;

    // Prioritize own gains if a large 6-player jackpot exceeds the visual cap.
    const prioritized = [...flights]
      .sort((a, b) => Number(b.playerId === meId) - Number(a.playerId === meId))
      .slice(0, MAX_FLIGHT_BADGES);

    const offsetX = boardRect.left - layerRect.left;
    const offsetY = boardRect.top - layerRect.top;

    prioritized.forEach((flight, index) => {
      const projected = projectTile?.(flight.tileId);
      if (!projected || !Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return;
      const start = { x: projected.x + offsetX, y: projected.y + offsetY };

      const handCard = flight.playerId === meId ? query(`#hand .resource-card.${flight.resource}`) : null;
      const playerBadge = query(`#player-orbit [data-player="${escapeAttr(flight.playerId)}"]`);
      const targetEl = visibleCenter(handCard, layerRect) ? handCard : playerBadge;
      const end = visibleCenter(targetEl, layerRect);
      if (!end) return;

      const badge = document.createElement('div');
      badge.className = `harvest-flight ${flight.resource}`;
      badge.dataset.resource = flight.resource;
      badge.dataset.playerId = flight.playerId;
      badge.innerHTML = `<span class="harvest-flight-art">${resourceIllustration(flight.resource)}</span><b>+${flight.count}</b>`;
      layer.append(badge);
      nodes.add(badge);

      if (typeof badge.animate !== 'function') {
        badge.remove();
        nodes.delete(badge);
        return;
      }

      const dist = Math.hypot(end.x - start.x, end.y - start.y);
      const duration = Math.round(Math.max(440, Math.min(580, 380 + dist * 0.28)));
      const delay = index * 55;
      const keyframes = buildArcKeyframes(start, end);
      const anim = badge.animate(keyframes, {
        duration,
        delay,
        easing: 'cubic-bezier(0.22, 0.72, 0.28, 1)',
        fill: 'both',
      });
      animations.add(anim);

      const cleanup = () => {
        animations.delete(anim);
        if (nodes.has(badge)) {
          badge.remove();
          nodes.delete(badge);
        }
      };

      anim.oncancel = cleanup;
      anim.onfinish = () => {
        cleanup();
        if (!canRun()) return;
        if (flight.playerId === meId) {
          const freshCard = query(`#hand .resource-card.${flight.resource}`);
          if (freshCard) pulse(freshCard, 'count-pop', 420);
          const freshMe = query(`#player-orbit [data-player="${escapeAttr(meId)}"]`);
          if (freshMe) pulse(freshMe, 'harvest-pop', 460);
        } else {
          const freshBadge = query(`#player-orbit [data-player="${escapeAttr(flight.playerId)}"]`);
          if (freshBadge) pulse(freshBadge, 'harvest-pop', 460);
        }
      };
    });
  }

  function scheduleRoll({
    flights = [],
    highlightDelayMs = 380,
    launchDelayMs = 540,
    canRun = () => true,
    onHighlight,
    projectTile,
    meId,
  }) {
    clear();
    if (!canRun()) return;
    if (onHighlight) {
      scheduleTimer(() => {
        if (canRun()) onHighlight();
      }, highlightDelayMs);
    }
    if (flights.length) {
      scheduleTimer(() => {
        launchFlights(flights, { canRun, projectTile, meId });
      }, launchDelayMs);
    }
  }

  function pulseAwardPlayer(playerId) {
    if (!playerId) return;
    const badge = query(`#player-orbit [data-player="${escapeAttr(playerId)}"]`);
    if (badge) pulse(badge, 'award-pop', 680);
  }

  return {
    scheduleRoll,
    pulseAwardPlayer,
    clear,
    activeCount: () => nodes.size + timers.size,
  };
}
