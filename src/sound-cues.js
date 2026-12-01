const turnPhases = new Set(['setup-settlement', 'setup-road', 'roll', 'action', 'robber', 'steal', 'road-building']);

function activePlayer(state) {
  return state?.players.find(player => player.id === state.me && player.online);
}

export function isPlayableTurn(state) {
  return Boolean(state?.board && !state.room?.paused && activePlayer(state) &&
    state.players[state.turn]?.id === state.me && turnPhases.has(state.phase));
}

function buildKey(state, roomKey) {
  if (!state?.board) return null;
  const {edges, vertices} = state.board;
  return JSON.stringify([roomKey, state.robber,
    edges.filter(edge => edge.owner).map(({id, owner}) => [id, owner]),
    vertices.filter(vertex => vertex.owner).map(({id, owner, level}) => [id, owner, level])]);
}

export function evaluateAudioCues(prev, next, ctx) {
  const {roomKey, connected, hidden, soundEnabled} = ctx;
  const turnKey = next ? JSON.stringify([roomKey, next.turnNo, next.phase, next.pairStep, next.turn]) : null;
  const diceKey = next?.dice ? JSON.stringify([roomKey, next.turnNo, next.dice]) : null;
  const nextBuildKey = buildKey(next, roomKey);
  const result = {
    turn: false, dice: false, place: false, pulse: false,
    lastTurnKey: turnKey, lastDiceKey: diceKey, lastBuildKey: nextBuildKey,
  };
  if (!prev || !next || !connected || hidden || next.room?.paused || next.phase === 'finished' || !activePlayer(next)) return result;

  const enteringTurn = !isPlayableTurn(prev) || prev.turnNo !== next.turnNo ||
    prev.pairStep !== next.pairStep || prev.turn !== next.turn ||
    (prev.phase === 'setup-road' && next.phase === 'setup-settlement');
  result.pulse = isPlayableTurn(next) && enteringTurn && turnKey !== ctx.lastTurnKey;
  if (!soundEnabled) return result;
  result.turn = result.pulse;
  result.dice = Boolean(diceKey && diceKey !== ctx.lastDiceKey && next.dice.join(',') !== prev.dice?.join(','));
  result.place = Boolean(prev.board && nextBuildKey && nextBuildKey !== ctx.lastBuildKey && nextBuildKey !== buildKey(prev, roomKey));
  return result;
}

export function createSoundPlayer() {
  let context, noise;
  function unlock() {
    try {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) return;
      context ||= new Audio();
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch {}
  }
  function strike(source, signal, time, duration, volume) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    signal.connect(gain);
    gain.connect(context.destination);
    source.start(time);
    source.stop(time + duration);
  }
  function tone(time, type, frequency, duration, volume, endFrequency = frequency) {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, time + duration);
    strike(oscillator, oscillator, time, duration, volume);
  }
  function play(schedule) {
    unlock();
    if (context?.state === 'running') schedule(context.currentTime);
  }
  return {
    unlock,
    playTurn() {
      play(time => {
        tone(time, 'triangle', 290, 0.09, 0.11);
        tone(time + 0.12, 'sine', 410, 0.11, 0.11);
      });
    },
    playDice() {
      play(time => {
        if (!noise) {
          noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.06), context.sampleRate);
          const samples = noise.getChannelData(0);
          for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        }
        // Cadence aligns with the 3D dice tray's 3 damped bounces (~720ms).
        for (const [offset, frequency, volume] of [
          [0, 1180, 0.075],
          [0.32, 1620, 0.095],
          [0.53, 1340, 0.068],
          [0.66, 980, 0.045],
        ]) {
          const source = context.createBufferSource(), filter = context.createBiquadFilter();
          source.buffer = noise;
          filter.type = 'bandpass';
          filter.frequency.value = frequency;
          filter.Q.value = 1.25;
          source.connect(filter);
          strike(source, filter, time + offset, 0.05, volume);
        }
      });
    },
    playPlace() {
      play(time => tone(time, 'triangle', 220, 0.11, 0.11, 115));
    },
  };
}
