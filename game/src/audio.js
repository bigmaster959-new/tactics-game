// Bannerfall Tactics — tiny WebAudio synth. No audio files, everything is
// oscillators and filtered noise, created lazily on the first user gesture.

let ctx = null;
let master = null;

export function unlockAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.32;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
}

function tone(freq, dur, type = 'sine', vol = 0.5, slideTo = null, delay = 0) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(dur, vol = 0.4, freq = 900, delay = 0) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 0.8;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(t0);
}

export const sfx = {
  select() { tone(660, 0.09, 'triangle', 0.35, 880); },
  move() { noise(0.16, 0.16, 500); tone(220, 0.12, 'sine', 0.12, 180); },
  swing() { noise(0.14, 0.3, 1800); },
  shoot() { tone(1200, 0.16, 'sawtooth', 0.14, 300); noise(0.1, 0.18, 2400); },
  hit() { noise(0.18, 0.45, 700); tone(140, 0.18, 'square', 0.22, 70); },
  miss() { noise(0.2, 0.2, 2600); },
  heal() { tone(523, 0.22, 'sine', 0.3); tone(784, 0.3, 'sine', 0.3, null, 0.1); },
  fire() { noise(0.45, 0.5, 420); tone(90, 0.4, 'sawtooth', 0.25, 45); },
  die() { tone(320, 0.4, 'triangle', 0.35, 60); },
  turn() { tone(392, 0.16, 'triangle', 0.3); tone(523, 0.2, 'triangle', 0.3, null, 0.12); },
  enemyTurn() { tone(262, 0.18, 'triangle', 0.3); tone(196, 0.24, 'triangle', 0.3, null, 0.13); },
  victory() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.34, 'triangle', 0.34, null, i * 0.14)); },
  defeat() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.36, 'triangle', 0.3, null, i * 0.16)); },
  click() { tone(520, 0.06, 'triangle', 0.25); },
  denied() { tone(180, 0.14, 'square', 0.16, 140); },
};
