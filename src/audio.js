/**
 * Scripted 4-Phase Tsunami Audio Synthesizer (pure Web Audio API, zero external assets).
 * Instantiates AudioContext only on explicit user gesture (Bắt đầu / Xem lại / Âm thanh).
 */
export function createAudioSystem() {
  let ctx = null;
  let noiseBuffer = null;
  let masterGain = null;

  // Continuous scripted channels
  let surfFilter = null;
  let surfGain = null;
  let windFilter = null;
  let windGain = null;
  let rumbleFilter = null;
  let rumbleGain = null;
  let subOsc = null;
  let subGain = null;

  let enabled = true;
  let initialized = false;

  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  function ensureContext() {
    if (initialized) {
      if (ctx && ctx.state === 'suspended' && enabled) {
        ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();
      const sampleRate = ctx.sampleRate;
      const length = sampleRate * 3;
      noiseBuffer = ctx.createBuffer(2, length, sampleRate);

      for (let ch = 0; ch < 2; ch++) {
        const data = noiseBuffer.getChannelData(ch);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + white * 0.029;
          b1 = 0.985 * b1 + white * 0.032;
          b2 = 0.950 * b2 + white * 0.048;
          data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.4));
        }
      }

      masterGain = ctx.createGain();
      masterGain.gain.value = enabled ? 0.52 : 0.0;
      masterGain.connect(ctx.destination);

      // 1. Gentle shoreline surf (Phase 4 & calm baseline)
      const surfSrc = ctx.createBufferSource();
      surfSrc.buffer = noiseBuffer;
      surfSrc.loop = true;
      surfFilter = ctx.createBiquadFilter();
      surfFilter.type = 'lowpass';
      surfFilter.frequency.value = 320;
      surfGain = ctx.createGain();
      surfGain.gain.value = 0.14;
      surfSrc.connect(surfFilter);
      surfFilter.connect(surfGain);
      surfGain.connect(masterGain);
      surfSrc.start();

      // 2. Bandpass howling wind (Phase 1 -> Phase 3)
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuffer;
      windSrc.loop = true;
      windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 260;
      windFilter.Q.value = 2.6;
      windGain = ctx.createGain();
      windGain.gain.value = 0.0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(masterGain);
      windSrc.start();

      // 3. Heavy tsunami water rumble (Phase 2 -> Phase 3)
      const rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = noiseBuffer;
      rumbleSrc.loop = true;
      rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 180;
      rumbleFilter.Q.value = 0.85;
      rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.0;
      rumbleSrc.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(masterGain);
      rumbleSrc.start();

      // 4. Deep sub-bass pressure wave (44 Hz)
      subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.value = 44;
      subGain = ctx.createGain();
      subGain.gain.value = 0.0;
      subOsc.connect(subGain);
      subGain.connect(masterGain);
      subOsc.start();

      initialized = true;
    } catch {
      // Ignore Web Audio restriction errors in headless browsers
    }
  }

  /**
   * Synchronized with applyImpulse structural collapse:
   * low impact thud + sharp water splash burst + staggered wood-cracking snaps.
   */
  function triggerCrashImpulse(strength = 1.0, buildingName = '') {
    if (!initialized || !ctx || !enabled || ctx.state !== 'running') return;
    try {
      const now = ctx.currentTime;
      const amp = Math.min(1.3, Math.max(0.4, strength));

      // Low water-wall slam thud (95 -> 26 Hz)
      const thudOsc = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thudOsc.type = 'triangle';
      thudOsc.frequency.setValueAtTime(95, now);
      thudOsc.frequency.exponentialRampToValueAtTime(26, now + 0.65);
      thudGain.gain.setValueAtTime(0.48 * amp, now);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      thudOsc.connect(thudGain);
      thudGain.connect(masterGain);
      thudOsc.start(now);
      thudOsc.stop(now + 0.75);

      if (!noiseBuffer) return;

      // Heavy splash burst
      const splashSrc = ctx.createBufferSource();
      splashSrc.buffer = noiseBuffer;
      const splashFilter = ctx.createBiquadFilter();
      splashFilter.type = 'bandpass';
      splashFilter.frequency.setValueAtTime(620, now);
      splashFilter.Q.value = 0.7;
      const splashGain = ctx.createGain();
      splashGain.gain.setValueAtTime(0.42 * amp, now);
      splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      splashSrc.connect(splashFilter);
      splashFilter.connect(splashGain);
      splashGain.connect(masterGain);
      splashSrc.start(now, Math.random() * 1.5, 0.9);

      // 3-4 staggered wood-cracking snaps (1100-2400 Hz, 45-85ms)
      const crackCount = buildingName === 'watchtower' ? 4 : 3;
      for (let i = 0; i < crackCount; i++) {
        const t0 = now + i * 0.085 + Math.random() * 0.04;
        const dur = 0.045 + Math.random() * 0.04;
        const crackSrc = ctx.createBufferSource();
        crackSrc.buffer = noiseBuffer;
        const crackFilter = ctx.createBiquadFilter();
        crackFilter.type = 'bandpass';
        crackFilter.frequency.setValueAtTime(1100 + Math.random() * 1300, t0);
        crackFilter.Q.value = 2.8;
        const crackGain = ctx.createGain();
        crackGain.gain.setValueAtTime(0.32 * amp, t0);
        crackGain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        crackSrc.connect(crackFilter);
        crackFilter.connect(crackGain);
        crackGain.connect(masterGain);
        crackSrc.start(t0, Math.random() * 2.0, dur + 0.02);
      }
    } catch {
      // no-op
    }
  }

  function update(elapsedTime, timeline = 0, mode = 'idle') {
    if (!initialized || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const waveSwell = 0.11 + 0.05 * Math.sin(elapsedTime * 0.72);

    if (mode !== 'playing') {
      surfGain.gain.setTargetAtTime(waveSwell, now, 0.25);
      surfFilter.frequency.setTargetAtTime(320, now, 0.25);
      windGain.gain.setTargetAtTime(0.02, now, 0.25);
      rumbleGain.gain.setTargetAtTime(0.0, now, 0.25);
      subGain.gain.setTargetAtTime(0.0, now, 0.25);
      return;
    }

    let surfAmt = waveSwell;
    let windAmt = 0;
    let windFreq = 260;
    let rumbleAmt = 0;
    let rumbleFreq = 180;
    let subAmt = 0;

    if (timeline < 4.0) {
      // Phase 1 (0-4s): ominous howling wind sweeping up
      const p = clamp01(timeline / 4.0);
      surfAmt = waveSwell * (1.0 - 0.35 * p);
      windAmt = 0.06 + 0.22 * p;
      windFreq = 260 + 620 * p;
      rumbleAmt = 0.04 * p;
      subAmt = 0.03 * p;
    } else if (timeline < 11.0) {
      // Phase 2 (4-11s): deep approaching ocean rumble + rising sub-bass
      const p = clamp01((timeline - 4.0) / 7.0);
      surfAmt = 0.12 + 0.14 * p;
      windAmt = 0.28 - 0.06 * p;
      windFreq = 860 - 140 * p;
      rumbleAmt = 0.08 + 0.48 * p * p;
      rumbleFreq = 180 + 240 * p;
      subAmt = 0.04 + 0.22 * p;
    } else if (timeline < 18.0) {
      // Phase 3 (11-18s): peak roar & surging turbulence
      const p = clamp01((timeline - 11.0) / 7.0);
      const decay = 1.0 - Math.max(0, (p - 0.45) / 0.55) * 0.45;
      surfAmt = 0.28 * decay;
      windAmt = 0.20 * decay;
      windFreq = 680;
      rumbleAmt = 0.58 * decay;
      rumbleFreq = 440 - 140 * p;
      subAmt = 0.24 * decay;
    } else {
      // Phase 4 (18-24s): receding drain fading back to calm shoreline surf
      const p = clamp01((timeline - 18.0) / 6.0);
      surfAmt = waveSwell + 0.12 * (1.0 - p);
      windAmt = 0.10 * (1.0 - p);
      windFreq = 360;
      rumbleAmt = 0.28 * Math.pow(1.0 - p, 1.5);
      rumbleFreq = 240;
      subAmt = 0.10 * (1.0 - p);
    }

    surfGain.gain.setTargetAtTime(surfAmt, now, 0.12);
    surfFilter.frequency.setTargetAtTime(320 + rumbleAmt * 220, now, 0.15);
    windGain.gain.setTargetAtTime(windAmt, now, 0.12);
    windFilter.frequency.setTargetAtTime(windFreq, now, 0.15);
    rumbleGain.gain.setTargetAtTime(rumbleAmt, now, 0.12);
    rumbleFilter.frequency.setTargetAtTime(rumbleFreq, now, 0.15);
    subGain.gain.setTargetAtTime(subAmt, now, 0.12);
  }

  function reset() {
    if (!initialized || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    surfGain.gain.setTargetAtTime(0.14, now, 0.08);
    surfFilter.frequency.setTargetAtTime(320, now, 0.08);
    windGain.gain.setTargetAtTime(0.0, now, 0.08);
    rumbleGain.gain.setTargetAtTime(0.0, now, 0.08);
    subGain.gain.setTargetAtTime(0.0, now, 0.08);
  }

  function setEnabled(flag) {
    enabled = Boolean(flag);
    if (enabled) ensureContext();
    if (initialized && ctx && masterGain) {
      masterGain.gain.setTargetAtTime(enabled ? 0.52 : 0.0, ctx.currentTime, 0.08);
    }
    return enabled;
  }

  return {
    ensureContext,
    triggerCrashImpulse,
    update,
    reset,
    setEnabled,
    isEnabled: () => enabled,
  };
}
