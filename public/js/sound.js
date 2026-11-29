// All sounds are synthesised with WebAudio — no audio files to ship.
let ctx = null;
let master = null;
let muted = localStorage.getItem('xmas-muted') === '1';

export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  localStorage.setItem('xmas-muted', v ? '1' : '0');
  if (master) master.gain.value = v ? 0 : 0.8;
}

/** Browsers only allow audio after a user gesture — call this from a click/keypress. */
export function unlockAudio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx.state !== 'suspended';
}
export const audioReady = () => !!ctx && ctx.state === 'running';

const N = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392, A4: 440, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880, B5: 987.77, C6: 1046.5, E6: 1318.5, G6: 1568 };

function tone(freq, start, dur, { type = 'sine', gain = 0.3, attack = 0.01, release = 0.25, filter } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + attack);
  g.gain.setValueAtTime(gain, start + Math.max(attack, dur - release));
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  let node = o;
  if (filter) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filter;
    o.connect(f);
    node = f;
  }
  node.connect(g).connect(master);
  o.start(start);
  o.stop(start + dur + 0.05);
}

function bell(freq, start, gain = 0.25, dur = 1.2) {
  tone(freq, start, dur, { gain, attack: 0.003, release: dur * 0.9 });
  tone(freq * 2.01, start, dur * 0.6, { gain: gain * 0.35, attack: 0.003, release: dur * 0.5 });
  tone(freq * 3.0, start, dur * 0.35, { gain: gain * 0.15, attack: 0.002, release: dur * 0.3 });
}

let noiseBuf = null;
function noise(start, dur, { gain = 0.3, hp = 6000, lp = null, attack = 0.002 } = {}) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  let node = src;
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = hp;
  node.connect(hpf);
  node = hpf;
  if (lp) {
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = lp;
    node.connect(lpf);
    node = lpf;
  }
  node.connect(g).connect(master);
  src.start(start, Math.random());
  src.stop(start + dur + 0.05);
}

const sleighShake = (t, gain = 0.12) => noise(t, 0.12, { gain, hp: 7000 });
const ok = () => ctx && ctx.state === 'running';

/** Match-result jingle: the opening of "Jingle Bells" on bells, with sleigh bells. */
export function playJingle() {
  if (!ok()) return;
  const t = ctx.currentTime + 0.05, b = 0.17;
  const tune = [
    ['E5', 1], ['E5', 1], ['E5', 2],
    ['E5', 1], ['E5', 1], ['E5', 2],
    ['E5', 1], ['G5', 1], ['C5', 1.5], ['D5', 0.5], ['E5', 3],
  ];
  let x = t;
  for (const [n, d] of tune) {
    bell(N[n], x, 0.22, Math.max(0.5, d * b * 2));
    x += d * b;
  }
  for (let i = 0; i < 16; i++) sleighShake(t + i * b, i % 2 ? 0.06 : 0.11);
}

/** Lead change: quick rising arpeggio with a sparkle on top. */
export function playLeadChange() {
  if (!ok()) return;
  const t = ctx.currentTime + 0.05;
  ['C5', 'E5', 'G5', 'C6', 'E6', 'G6'].forEach((n, i) => {
    tone(N[n], t + i * 0.07, 0.35, { type: 'triangle', gain: 0.18 });
  });
  bell(N.C6 * 2, t + 0.45, 0.12, 1.2);
  for (let i = 0; i < 8; i++) sleighShake(t + 0.4 + i * 0.06, 0.07);
}

/** Drumroll that builds for `seconds`, ending in a cymbal crash. Resolves at the crash. */
export function playDrumroll(seconds = 2.6) {
  if (!ok()) return new Promise((r) => setTimeout(r, seconds * 1000));
  const t = ctx.currentTime + 0.03;
  const hits = Math.floor(seconds / 0.045);
  for (let i = 0; i < hits; i++) {
    const p = i / hits;
    noise(t + i * 0.045 + Math.random() * 0.006, 0.07, { gain: 0.05 + p * 0.22, hp: 180, lp: 2600 });
  }
  const end = t + seconds;
  tone(70, end, 0.5, { type: 'sine', gain: 0.6, attack: 0.002, release: 0.45 }); // kick
  noise(end, 1.6, { gain: 0.32, hp: 4500 }); // crash
  return new Promise((r) => setTimeout(r, seconds * 1000));
}

/** Fanfare for the winner. */
export function playFanfare() {
  if (!ok()) return;
  const t = ctx.currentTime + 0.05;
  const brass = (f, s, d, g = 0.13) => {
    tone(f, s, d, { type: 'sawtooth', gain: g, attack: 0.04, release: 0.2, filter: 2200 });
    tone(f * 1.003, s, d, { type: 'sawtooth', gain: g * 0.6, attack: 0.05, release: 0.2, filter: 1800 });
  };
  const seq = [['G4', 0, 0.16], ['G4', 0.18, 0.16], ['G4', 0.36, 0.16], ['C5', 0.54, 0.5], ['G4', 1.08, 0.2], ['C5', 1.3, 0.2], ['E5', 1.52, 1.4]];
  for (const [n, s, d] of seq) brass(N[n], t + s, d);
  // Final chord
  for (const n of ['C4', 'E4', 'G4', 'C5']) brass(N[n], t + 1.52, 1.6, 0.08);
  bell(N.C6, t + 1.52, 0.14, 2);
  for (let i = 0; i < 20; i++) sleighShake(t + 1.5 + i * 0.08, 0.06);
}

/** Small "ta-da" for 3rd/2nd place and the white-elephant reveal. */
export function playReveal() {
  if (!ok()) return;
  const t = ctx.currentTime + 0.02;
  ['C5', 'E5', 'G5'].forEach((n) => bell(N[n], t, 0.14, 1.6));
  bell(N.C6, t + 0.12, 0.16, 1.8);
}

/** Card-shuffle tick. */
export function playTick(pitch = 1) {
  if (!ok()) return;
  const t = ctx.currentTime;
  tone(1400 * pitch, t, 0.04, { type: 'square', gain: 0.05, attack: 0.001, release: 0.03 });
}
