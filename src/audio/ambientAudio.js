// Bright Andalusian Marian sanctuary cast bronze partials (hum, prime, tierce, quint, nominal, upper modes)
const BELL_PARTIALS = [
  { ratio: 0.5, amp: 0.34, decay: 5.9, detuneHz: 0.32 },
  { ratio: 1.0, amp: 0.44, decay: 5.4, detuneHz: 0.5 },
  { ratio: 1.189, amp: 0.33, decay: 4.5, detuneHz: 0.68 },
  { ratio: 1.504, amp: 0.26, decay: 3.6, detuneHz: 0.88 },
  { ratio: 2.0, amp: 0.24, decay: 2.8, detuneHz: 1.1 },
  { ratio: 2.518, amp: 0.15, decay: 1.95, detuneHz: 1.42 },
  { ratio: 3.014, amp: 0.11, decay: 1.35, detuneHz: 1.75 },
];

const BELL_DURATION_SEC = 6.0;

export function createAmbientAudio() {
  let ctx = null;
  let masterGain = null;
  let bedGain = null;
  let bedFilter = null;
  let bedHighShelf = null;
  let bedSource = null;
  let lfoOsc = null;
  let lfoGain = null;
  let bellBus = null;
  let noiseBuffer = null;

  let enabled = false;
  let currentWeather = 'clear';
  let lastBellTimestamp = -Infinity;
  let bellPeak = 0;
  let dropletTimer = null;

  function createNoiseBuffer(audioCtx) {
    const sampleRate = audioCtx.sampleRate;
    const length = sampleRate * 4;
    const buffer = audioCtx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    // Pink + subtle brown noise blend for Sierra Nevada pines and Genil valley breeze
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      data[i] = Math.max(-1, Math.min(1, pink * 0.075));
    }

    // Crossfade loop seam
    const fadeSamples = Math.floor(sampleRate * 0.05);
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      const endIdx = length - fadeSamples + i;
      data[i] = data[i] * t + data[endIdx] * (1 - t);
    }

    return buffer;
  }

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();

      masterGain = ctx.createGain();
      masterGain.gain.value = 0.85;
      masterGain.connect(ctx.destination);

      bellBus = ctx.createGain();
      bellBus.gain.value = 0.56;
      bellBus.connect(masterGain);

      bedGain = ctx.createGain();
      bedGain.gain.value = 0.0;
      bedGain.connect(masterGain);

      bedFilter = ctx.createBiquadFilter();
      bedFilter.type = 'lowpass';
      bedFilter.frequency.value = 410;
      bedFilter.Q.value = 0.68;

      bedHighShelf = ctx.createBiquadFilter();
      bedHighShelf.type = 'highshelf';
      bedHighShelf.frequency.value = 1850;
      bedHighShelf.gain.value = -9;

      noiseBuffer = createNoiseBuffer(ctx);
      bedSource = ctx.createBufferSource();
      bedSource.buffer = noiseBuffer;
      bedSource.loop = true;

      lfoOsc = ctx.createOscillator();
      lfoOsc.type = 'sine';
      lfoOsc.frequency.value = 0.11;
      lfoGain = ctx.createGain();
      lfoGain.gain.value = 120;

      lfoOsc.connect(lfoGain);
      lfoGain.connect(bedFilter.frequency);

      bedSource.connect(bedFilter);
      bedFilter.connect(bedHighShelf);
      bedHighShelf.connect(bedGain);

      bedSource.start();
      lfoOsc.start();

      applyWeatherProfile(currentWeather, true);
    }

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    return ctx;
  }

  function applyWeatherProfile(mode, immediate = false) {
    if (!ctx || !bedFilter || !bedGain || !bedHighShelf) return;
    const now = ctx.currentTime;
    const ramp = immediate ? 0.02 : 0.9;

    // Default 'clear': gentle Sierra breeze through Aleppo pines
    let targetFreq = 410;
    let targetQ = 0.68;
    let targetShelf = -9;
    let targetGain = 0.15;
    let lfoDepth = 120;

    if (mode === 'calima') {
      // Hushed, warm valley dusk air with dusty Andalusian stillness
      targetFreq = 260;
      targetQ = 0.55;
      targetShelf = -15;
      targetGain = 0.13;
      lfoDepth = 65;
    } else if (mode === 'rain') {
      // Brisk Sierra rainfall across Arabic roof tiles
      targetFreq = 2600;
      targetQ = 0.65;
      targetShelf = 3.8;
      targetGain = 0.24;
      lfoDepth = 270;
    }

    bedFilter.frequency.setTargetAtTime(targetFreq, now, ramp * 0.35);
    bedFilter.Q.setTargetAtTime(targetQ, now, ramp * 0.35);
    bedHighShelf.gain.setTargetAtTime(targetShelf, now, ramp * 0.35);
    lfoGain.gain.setTargetAtTime(lfoDepth, now, ramp * 0.35);

    if (enabled) {
      bedGain.gain.setTargetAtTime(targetGain, now, ramp * 0.3);
    } else {
      bedGain.gain.setTargetAtTime(0.0, now, 0.18);
    }
  }

  function spawnDropletPing() {
    if (!ctx || !enabled || currentWeather !== 'rain') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const baseFreq = 1050 + Math.random() * 1250;

    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.42, now + 0.05);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.024 + Math.random() * 0.02, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(masterGain);

    osc.start(now);
    osc.stop(now + 0.095);
  }

  function scheduleDroplets() {
    if (dropletTimer !== null) {
      clearTimeout(dropletTimer);
      dropletTimer = null;
    }
    if (!enabled || currentWeather !== 'rain') return;

    const delayMs = 300 + Math.random() * 900;
    dropletTimer = setTimeout(() => {
      spawnDropletPing();
      scheduleDroplets();
    }, delayMs);
  }

  function setEnabled(nextState) {
    const target = Boolean(nextState);
    if (target) {
      ensureContext();
    }
    enabled = target;
    if (ctx) {
      applyWeatherProfile(currentWeather, false);
    }
    if (enabled && currentWeather === 'rain') {
      scheduleDroplets();
    } else if (dropletTimer !== null) {
      clearTimeout(dropletTimer);
      dropletTimer = null;
    }
    return enabled;
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  function setWeather(mode) {
    if (mode !== 'clear' && mode !== 'calima' && mode !== 'rain') return;
    currentWeather = mode;
    if (ctx) {
      applyWeatherProfile(mode, false);
    }
    if (enabled && currentWeather === 'rain') {
      scheduleDroplets();
    } else if (dropletTimer !== null) {
      clearTimeout(dropletTimer);
      dropletTimer = null;
    }
  }

  function triggerSingleBell(fundamentalHz, timeOffsetSec, level = 1.0) {
    const audioCtx = ensureContext();
    if (!audioCtx || !bellBus) return;

    const t0 = audioCtx.currentTime + timeOffsetSec;

    // Clapper strike transient (bright metallic impulse)
    if (noiseBuffer) {
      const strikeSrc = audioCtx.createBufferSource();
      strikeSrc.buffer = noiseBuffer;
      const strikeFilter = audioCtx.createBiquadFilter();
      strikeFilter.type = 'bandpass';
      strikeFilter.frequency.setValueAtTime(fundamentalHz * 3.5, t0);
      strikeFilter.Q.setValueAtTime(3.4, t0);

      const strikeGain = audioCtx.createGain();
      strikeGain.gain.setValueAtTime(0.0001, t0);
      strikeGain.gain.linearRampToValueAtTime(0.46 * level, t0 + 0.004);
      strikeGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);

      strikeSrc.connect(strikeFilter);
      strikeFilter.connect(strikeGain);
      strikeGain.connect(bellBus);
      strikeSrc.start(t0);
      strikeSrc.stop(t0 + 0.06);
    }

    // Cast bronze additive partials with subtle paired beating
    for (let i = 0; i < BELL_PARTIALS.length; i++) {
      const p = BELL_PARTIALS[i];
      const freq = fundamentalHz * p.ratio;
      const oscA = audioCtx.createOscillator();
      const oscB = audioCtx.createOscillator();
      const partialGain = audioCtx.createGain();

      oscA.type = 'sine';
      oscB.type = 'sine';
      oscA.frequency.setValueAtTime(freq, t0);
      oscB.frequency.setValueAtTime(freq + p.detuneHz, t0);

      const peakAmp = p.amp * level * 0.42;
      partialGain.gain.setValueAtTime(0.0001, t0);
      partialGain.gain.linearRampToValueAtTime(peakAmp, t0 + 0.008);
      partialGain.gain.exponentialRampToValueAtTime(0.0001, t0 + p.decay);

      oscA.connect(partialGain);
      oscB.connect(partialGain);
      partialGain.connect(bellBus);

      oscA.start(t0);
      oscB.start(t0);
      oscA.stop(t0 + p.decay + 0.05);
      oscB.stop(t0 + p.decay + 0.05);
    }
  }

  function ringBell() {
    ensureContext();
    // 2-tone bright Marian sanctuary carillon (E4 + G#4)
    triggerSingleBell(329.63, 0.0, 1.0);
    triggerSingleBell(415.3, 0.38, 0.72);
    lastBellTimestamp = performance.now();
    bellPeak = 1.0;
  }

  function getBellEnergy() {
    if (bellPeak <= 0 || !Number.isFinite(lastBellTimestamp)) return 0;
    const elapsedSec = (performance.now() - lastBellTimestamp) * 0.001;
    if (elapsedSec < 0 || elapsedSec >= BELL_DURATION_SEC) {
      bellPeak = 0;
      return 0;
    }
    const envelope = Math.exp(-elapsedSec / 1.9) * (1 - elapsedSec / BELL_DURATION_SEC);
    return Math.max(0, Math.min(1, bellPeak * envelope));
  }

  function isEnabled() {
    return enabled;
  }

  return {
    toggle,
    setEnabled,
    setWeather,
    ringBell,
    isEnabled,
    getBellEnergy,
  };
}
