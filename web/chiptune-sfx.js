const STORAGE_KEY_MUTED = 'agy_lens_sfx_muted';

function readStoredMuted() {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY_MUTED);
    if (val === 'false') return false;
  } catch {
    // Ignore storage restriction.
  }
  return true;
}

function writeStoredMuted(muted) {
  try {
    window.localStorage.setItem(STORAGE_KEY_MUTED, muted ? 'true' : 'false');
  } catch {
    // Ignore storage restriction.
  }
}

export function createChiptuneSfx() {
  let muted = readStoredMuted();
  let audioCtx = null;

  function ensureContext() {
    if (muted) return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playNotes(notes) {
    if (muted) return;
    const ctx = ensureContext();
    if (!ctx) return;

    let offset = ctx.currentTime + 0.01;
    for (const { freq, dur, gain = 0.05, type = 'square' } of notes) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, offset);

      amp.gain.setValueAtTime(0.0001, offset);
      amp.gain.exponentialRampToValueAtTime(gain, offset + 0.008);
      amp.gain.exponentialRampToValueAtTime(0.0001, offset + dur);

      osc.connect(amp);
      amp.connect(ctx.destination);

      osc.start(offset);
      osc.stop(offset + dur + 0.01);
      offset += dur * 0.92;
    }
  }

  return {
    isMuted() {
      return muted;
    },
    setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      writeStoredMuted(muted);
      if (!muted) {
        ensureContext();
      }
      return muted;
    },
    toggleMute() {
      return this.setMuted(!muted);
    },
    playCompactionAlert() {
      playNotes([
        { freq: 587.33, dur: 0.08, gain: 0.05 },
        { freq: 880.0, dur: 0.09, gain: 0.06 },
        { freq: 587.33, dur: 0.08, gain: 0.05 },
        { freq: 880.0, dur: 0.14, gain: 0.06 },
      ]);
    },
    playSubagentMessage() {
      playNotes([
        { freq: 523.25, dur: 0.07, gain: 0.04 },
        { freq: 659.25, dur: 0.07, gain: 0.04 },
        { freq: 783.99, dur: 0.11, gain: 0.05 },
      ]);
    },
    playErrorCue() {
      playNotes([
        { freq: 329.63, dur: 0.09, gain: 0.05 },
        { freq: 246.94, dur: 0.14, gain: 0.06 },
      ]);
    },
    playSelectCue() {
      playNotes([{ freq: 659.25, dur: 0.04, gain: 0.025 }]);
    },
  };
}
