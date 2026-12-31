// Sound. Recorded samples for the dice and checkers (cut from Kenney's CC0 "Casino Audio" pack by
// scripts/sounds.py into public/sounds/) and synthesized sounds for the rest, all through one Web
// Audio graph: master volume -> a little room reverb -> a compressor (so a burst of dice impacts
// stays punchy without clipping) -> speakers. Everything is scheduled on the audio clock, so a
// die's impacts sound at the exact moments its physics throw has it hit something.
//
// Browsers only allow audio after a user gesture, so the audio context starts on the first tap or
// key press. Sound can be switched off from the menu (remembered per browser).
import { pref, setPref } from './store.js';

const SAMPLES = {
  'die-hard': 5,
  'die-soft': 4,
  'dice-clack': 2,
  'chip-lay': 3,
  'chip-stack': 3,
  'chip-collide': 2,
  'dice-shake': 3,
};
const VOLUME = 0.9;

let ctx = null;
let master = null;
let noise = null; // a second of white noise, for the dice rumble
const buffers = {}; // name -> [{ buffer, offset }]
const lastPick = {};
let enabled = pref('sound', true);

// A synced change from another device (sync.js) may have switched sound on or off.
window.addEventListener('radgammon:synced', () => {
  enabled = pref('sound', true);
  if (master) master.gain.setTargetAtTime(enabled ? VOLUME : 0, ctx.currentTime, 0.02);
});

/** Whether sound is on. */
export const soundOn = () => enabled;

/** Switch sound on or off (remembered). */
export function setSound(on) {
  enabled = on;
  setPref('sound', on);
  if (master) master.gain.setTargetAtTime(on ? VOLUME : 0, ctx.currentTime, 0.02);
}

/** Start the audio context (from a user gesture) and load the samples. */
function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC({ latencyHint: 'interactive' });
    build();
    load();
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}
for (const ev of ['pointerdown', 'keydown', 'touchend']) {
  window.addEventListener(ev, unlock, { capture: true, passive: true });
}

/** The graph: master -> (dry + short room reverb) -> compressor -> speakers. */
function build() {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 8;
  comp.ratio.value = 4;
  comp.attack.value = 0.002;
  comp.release.value = 0.15;
  comp.connect(ctx.destination);
  master = ctx.createGain();
  master.gain.value = enabled ? VOLUME : 0;
  master.connect(comp);
  // A small room: a burst of decaying stereo noise as the reverb's impulse.
  const len = Math.floor(ctx.sampleRate * 0.35);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.5);
  }
  const verb = ctx.createConvolver();
  verb.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = 0.12;
  master.connect(verb);
  verb.connect(wet);
  wet.connect(comp);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const n = noise.getChannelData(0);
  for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
}

/**
 * Load every sample. Each one records where its attack starts (MP3 decoding can add a few ms of
 * silence in front), so it plays from exactly there.
 */
function load() {
  for (const [name, count] of Object.entries(SAMPLES)) loadSet(name, `/sounds/${name}`, count);
}

/** Load the samples `${path}-1.mp3` .. `${path}-${count}.mp3` as the set `name`. Resolves when done. */
function loadSet(name, path, count) {
  if (buffers[name]) return buffers[name].ready;
  buffers[name] = [];
  const all = [];
  for (let k = 1; k <= count; k++) {
    all.push(
      fetch(`${path}-${k}.mp3`)
        .then((r) => r.arrayBuffer())
        .then((data) => ctx.decodeAudioData(data))
        .then((buffer) => {
          const d = buffer.getChannelData(0);
          let peak = 0;
          for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
          let i = 0;
          while (i < d.length && Math.abs(d[i]) < peak * 0.08) i++;
          buffers[name].push({ buffer, offset: Math.max(0, i / buffer.sampleRate - 0.0005) });
        })
        .catch(() => {}),
    );
  }
  buffers[name].ready = Promise.all(all);
  return buffers[name].ready;
}

/** Whether sounds can play right now. */
const live = () => ctx && enabled && ctx.state === 'running';

/** A stereo panner (or a plain gain where there's none) at `pan` (-1 left .. 1 right). */
function panner(pan) {
  if (!ctx.createStereoPanner) return ctx.createGain();
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  return p;
}

/**
 * Play a sample from the set `name`: a different take each time, its pitch nudged a little.
 * { gain, rate, pan, at (seconds from now), lowpass (Hz) }.
 */
export function play(name, { gain = 1, rate = 1, pan = 0, at = 0, lowpass = 0 } = {}) {
  if (!live()) return;
  const set = buffers[name];
  if (!set?.length) return;
  let k = Math.floor(Math.random() * set.length);
  if (set.length > 1 && k === lastPick[name]) k = (k + 1) % set.length;
  lastPick[name] = k;
  const { buffer, offset } = set[k];
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate * (0.96 + Math.random() * 0.08);
  const g = ctx.createGain();
  g.gain.value = gain;
  let node = src;
  if (lowpass) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = lowpass;
    node.connect(f);
    node = f;
  }
  const p = panner(pan);
  node.connect(g);
  g.connect(p);
  p.connect(master);
  src.start(ctx.currentTime + Math.max(0, at), offset);
}

// ---- Dice ----

/**
 * Play the sounds of a recorded dice throw (dice3d.js): each impact at its moment, by what the
 * die hit and how hard, plus a quiet rumble while it rolls along the board. `panAt(step)` gives
 * the stereo position for a step; `stepsPerSecond` converts steps to seconds.
 */
export function diceTrack(track, panAt, stepsPerSecond) {
  if (!live()) return;
  for (const e of track.events ?? []) {
    const at = e.step / stepsPerSecond;
    const pan = panAt(e.step);
    const level = Math.min(1, Math.pow(e.s / 9, 0.85));
    if (level < 0.05) continue;
    if (e.kind === 'dice') play('dice-clack', { at, pan, gain: 0.25 + 0.75 * level });
    else if (e.kind === 'checker') play('chip-collide', { at, pan, gain: 0.6 * level, rate: 1.25 });
    else if (e.kind === 'wall') play('die-hard', { at, pan, gain: 0.8 * level, rate: 0.82, lowpass: 2200 });
    else if (e.kind === 'slide') play('die-soft', { at, pan, gain: 0.175 * (e.s ?? 2), rate: 0.9 });
    else {
      // A little lower than recorded, so the dice sound heavier; hard landings get a low thump.
      play(e.s > 4 ? 'die-hard' : 'die-soft', { at, pan, gain: 0.18 + 0.82 * level, rate: 0.88 });
      if (level > 0.45) tone(95, { at, pan, len: 0.09, gain: 0.22 * level, glide: 0.6 });
    }
  }
  if (track.roll) rumble(track.roll, panAt(Math.floor(track.roll.length / 2)), stepsPerSecond);
}

/** The soft rumble of a die rolling and sliding on the board, following its speed envelope. */
function rumble(env, pan, stepsPerSecond) {
  let loud = 0;
  for (const v of env) loud = Math.max(loud, v);
  if (loud < 0.02) return;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 700;
  band.Q.value = 0.8;
  const g = ctx.createGain();
  const t0 = ctx.currentTime + 0.005;
  const dur = env.length / stepsPerSecond;
  // Thin the envelope out (every 4th step) and scale it to a quiet level.
  const curve = new Float32Array(Math.max(2, Math.ceil(env.length / 4)));
  for (let i = 0; i < curve.length; i++) curve[i] = 0.09 * (env[i * 4] ?? 0);
  g.gain.setValueAtTime(0, t0);
  g.gain.setValueCurveAtTime(curve, t0, dur);
  const p = panner(pan);
  src.connect(band);
  band.connect(g);
  g.connect(p);
  p.connect(master);
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + dur + 0.05);
}

// ---- Synthesized sounds ----

/** A short tone: `type` oscillator at `freq`, from `at` seconds, `len` long, with a soft attack. */
function tone(freq, { at = 0, len = 0.3, gain = 0.2, type = 'sine', pan = 0, glide = 0, cutoff = 0 } = {}) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(freq * glide, t + len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  let node = o;
  if (cutoff) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cutoff, t);
    f.frequency.exponentialRampToValueAtTime(cutoff / 4, t + len);
    o.connect(f);
    node = f;
  }
  const p = panner(pan);
  node.connect(g);
  g.connect(p);
  p.connect(master);
  o.start(t);
  o.stop(t + len + 0.02);
}

/** A bell-ish note: a sine with a quieter, slightly detuned overtone. */
const bell = (freq, at, gain = 0.16, len = 0.9) => {
  tone(freq, { at, gain, len });
  tone(freq * 2.01, { at, gain: gain * 0.35, len: len * 0.5 });
  tone(freq * 3.98, { at, gain: gain * 0.08, len: len * 0.25 });
};

/** It's your turn: two bright bell notes going up. */
export function yourTurn() {
  if (!live()) return;
  bell(784, 0); // G5
  bell(1175, 0.11); // D6
}

/** A chat message arrived: a quick bubble pop. */
export function chatPop() {
  if (!live()) return;
  tone(520, { len: 0.09, gain: 0.22, glide: 2.2 });
  tone(1200, { at: 0.05, len: 0.07, gain: 0.08, glide: 1.4 });
}

/** A reaction: a springy pop, higher than the chat one. */
export function reactPop() {
  if (!live()) return;
  tone(700, { len: 0.12, gain: 0.22, glide: 2.6 });
  tone(1500, { at: 0.06, len: 0.1, gain: 0.1, glide: 1.6 });
}

/** The turn timer's last seconds: a woodblock tick, sharper for the last three. */
export function tick(urgent) {
  if (!live()) return;
  tone(urgent ? 1760 : 1320, { len: 0.05, gain: urgent ? 0.2 : 0.13, type: 'triangle' });
  tone(urgent ? 3520 : 2640, { len: 0.02, gain: 0.05 });
}

/** Picking up a checker: a light plastic tick. */
export const pick = () => play('chip-lay', { gain: 0.16, rate: 1.5, lowpass: 5000 });

/** A checker set down: on the board, onto a stack, into the tray (bear off), or knocked (hit). */
export function checker(kind, { at = 0, pan = 0 } = {}) {
  if (kind === 'stack') play('chip-stack', { at, pan, gain: 0.7 });
  else if (kind === 'off') play('chip-stack', { at, pan, gain: 0.8, rate: 0.88 });
  else if (kind === 'hit') {
    play('chip-collide', { at, pan, gain: 0.9 });
    if (live()) tone(110, { at, len: 0.12, gain: 0.25, glide: 0.6 }); // a little thump under it
  } else play('chip-lay', { at, pan, gain: 0.75 });
}

/** Dice shaken in the hand, when you press Roll. */
export const shake = () => play('dice-shake', { gain: 0.55 });

/** The doubling cube: set down hard when doubled, turned over when taken, pushed away when dropped. */
export function cube(kind) {
  if (!live()) return;
  if (kind === 'double') {
    play('die-hard', { gain: 0.9, rate: 0.62, lowpass: 1800 });
    tone(90, { len: 0.18, gain: 0.3, glide: 0.7 });
    bell(587, 0.08, 0.1, 0.5);
  } else if (kind === 'take') {
    play('die-soft', { gain: 0.7, rate: 0.7 });
    play('die-hard', { at: 0.12, gain: 0.6, rate: 0.66, lowpass: 2000 });
  } else play('die-soft', { gain: 0.5, rate: 0.6, lowpass: 1500 });
}

/**
 * The win fanfare: a bright 80s synth arpeggio and chord (two detuned saws through a closing
 * filter). `big` (gammon, backgammon, or winning the match) runs higher and longer.
 */
export function fanfare(big = false) {
  if (!live()) return;
  // A whoosh up into it and a deep drop under the chord; big wins add a glitter cascade after.
  noiseBurst({ len: 0.5, gain: 0.07, freq: 500, to: 6000, q: 1.5 });
  tone(65, { at: big ? 0.51 : 0.34, len: 0.9, gain: 0.45, glide: 0.5 });
  if (big)
    for (let i = 0; i < 14; i++)
      bell(semis(1568, [0, 4, 7, 12, 16, 19, 24][i % 7]), 1.1 + i * 0.06, 0.05, 0.5);
  const notes = big ? [523, 659, 784, 1047, 1319, 1568] : [523, 659, 784, 1047];
  const step = 0.085;
  notes.forEach((f, i) => {
    tone(f, { at: i * step, len: 0.22, gain: 0.07, type: 'sawtooth', cutoff: 5000, pan: -0.2 });
    tone(f * 1.006, { at: i * step, len: 0.22, gain: 0.07, type: 'sawtooth', cutoff: 5000, pan: 0.2 });
  });
  const end = notes.length * step;
  for (const f of big ? [523, 784, 1047, 1319] : [523, 659, 784]) {
    tone(f, { at: end, len: 1.3, gain: 0.06, type: 'sawtooth', cutoff: 3200, pan: -0.3 });
    tone(f * 1.005, { at: end, len: 1.3, gain: 0.06, type: 'sawtooth', cutoff: 3200, pan: 0.3 });
  }
  bell(2093, end, 0.08, 1.2);
}

// ---- Feel-good moments (the effects in fx.js go with these) ----

/**
 * A burst of filtered noise: a crack, a whoosh (sweeping `freq` to `to`), a shimmer. `type` is
 * the filter (bandpass, highpass, lowpass).
 */
function noiseBurst({
  at = 0,
  len = 0.2,
  gain = 0.2,
  type = 'bandpass',
  freq = 1500,
  to = 0,
  q = 1,
  pan = 0,
  swell = 0.01, // seconds until it's at its loudest
}) {
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = true; // (it can last longer than the second of noise there is)
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + (swell > 0.01 ? swell : Math.min(0.01, len / 4)));
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  const p = panner(pan);
  src.connect(f);
  f.connect(g);
  g.connect(p);
  p.connect(master);
  src.start(t, Math.random() * 0.5);
  src.stop(t + len + 0.05);
}

/** Two detuned saws through a closing filter: the 80s synth voice. */
const synth = (f, at, len, gain, cutoff = 4000) => {
  tone(f, { at, len, gain, type: 'sawtooth', cutoff, pan: -0.25 });
  tone(f * 1.006, { at, len, gain, type: 'sawtooth', cutoff, pan: 0.25 });
};

const semis = (f, n) => f * Math.pow(2, n / 12);

/**
 * A hit, as the hitting checker lands: yours is a punchy crack and thump with a rising zap and a
 * bright chord stab (higher for a second hit in the same turn, `combo`); being hit is a duller
 * knock with a falling zap.
 */
export function hit(mine, { at = 0, pan = 0, combo = 0 } = {}) {
  if (!live()) return;
  if (mine) {
    tone(80, { at, len: 0.32, gain: 0.5, glide: 0.45 });
    noiseBurst({ at, len: 0.12, gain: 0.32, freq: 2600, q: 0.7, pan });
    tone(semis(220, combo * 3), { at, len: 0.24, gain: 0.07, type: 'sawtooth', glide: 6, cutoff: 7000, pan });
    for (const n of [0, 4, 7, 12]) synth(semis(semis(880, combo * 3), n), at + 0.07, 0.45, 0.035, 6000);
    bell(semis(1760, combo * 3), at + 0.12, 0.08, 0.6);
  } else {
    tone(65, { at, len: 0.28, gain: 0.35, glide: 0.5 });
    noiseBurst({ at, len: 0.1, gain: 0.2, type: 'lowpass', freq: 1400, pan });
    tone(520, { at: at + 0.02, len: 0.35, gain: 0.05, type: 'sawtooth', glide: 0.3, cutoff: 2500, pan });
  }
}

/**
 * Doubles rolled: a fast glittering run up a pentatonic scale with a shimmer over it, higher and
 * longer for bigger doubles (`value`); yours louder, with a chord at the top for 5-5 and 6-6.
 */
export function doubles(mine, value) {
  if (!live()) return;
  const k = mine ? 1 : 0.55;
  const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  const base = semis(659, value - 1); // E5, a semitone up per pip
  const count = mine ? 6 + value : 5;
  for (let i = 0; i < count; i++) bell(semis(base, scale[i % scale.length]), i * 0.045, 0.09 * k, 0.5);
  noiseBurst({ len: 0.6, gain: 0.06 * k, type: 'highpass', freq: 5000, to: 11000, q: 0.5 });
  if (mine && value >= 5) {
    const top = count * 0.045;
    for (const n of [0, 4, 7, 12]) synth(semis(base, n), top, 0.7, 0.04, 5000);
    tone(98, { at: top, len: 0.4, gain: 0.35, glide: 0.5 });
  }
}

/** A checker borne off: a coin blip, a semitone higher for each one off (`count`, 1..15). */
export function bearOff(mine, count, { at = 0, pan = 0 } = {}) {
  if (!live()) return;
  const f = semis(mine ? 988 : 659, count - 1);
  tone(f, { at, len: 0.07, gain: mine ? 0.09 : 0.05, type: 'square', cutoff: 6000, pan });
  tone(f * 1.335, { at: at + 0.06, len: 0.22, gain: mine ? 0.08 : 0.04, type: 'square', cutoff: 6000, pan });
}

/** You made a point in your home board: a soft two-note lock-in. */
export function pointMade() {
  if (!live()) return;
  tone(660, { len: 0.12, gain: 0.12, type: 'triangle' });
  tone(990, { at: 0.07, len: 0.25, gain: 0.1, type: 'triangle' });
}

/** Six points in a row (a prime): a rising sweep into a big chord. */
export function prime() {
  if (!live()) return;
  noiseBurst({ len: 0.45, gain: 0.08, freq: 400, to: 5000, q: 2 });
  for (const n of [0, 7, 12, 16, 19]) synth(semis(392, n), 0.4, 1, 0.035, 5000);
  tone(98, { at: 0.4, len: 0.5, gain: 0.4, glide: 0.5 });
  bell(1568, 0.45, 0.08, 1);
}

/** The opponent is shut out: a hard stab, a low drop and a glint. */
export function shutOut() {
  if (!live()) return;
  for (const n of [0, 3, 7, 12]) synth(semis(330, n), 0, 0.5, 0.045, 3500);
  tone(70, { len: 0.5, gain: 0.45, glide: 0.4 });
  bell(1319, 0.1, 0.1, 0.8);
}

// ---- The gammon and backgammon show (celebrate.js calls these as things happen) ----

/** The build-up before it: a riser and a rolling snare over `len` seconds. */
export function riser(len = 0.8) {
  if (!live()) return;
  noiseBurst({ len, gain: 0.14, freq: 300, to: 8000, q: 1.5, swell: len * 0.9 });
  tone(110, { len, gain: 0.08, type: 'sawtooth', glide: 6, cutoff: 6000 });
  for (let t = 0; t < len; t += 0.07)
    noiseBurst({ at: t, len: 0.05, gain: 0.03 + (0.09 * t) / len, freq: 2200 });
}

/** A giant letter slamming down, the `i`th: a kick, a crack and a chord stab, higher each time. */
export function slam(i) {
  if (!live()) return;
  const f = semis(262, [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24][i % 11]);
  tone(110, { len: 0.22, gain: 0.5, glide: 0.35 });
  noiseBurst({ len: 0.09, gain: 0.26, freq: 2400, q: 0.7 });
  synth(f, 0, 0.3, 0.06, 6000);
  synth(f * 1.5, 0, 0.3, 0.045, 6000);
}

/** A cannon going off at `pan`: a deep boom, the blast and its tail. */
export function cannon(pan = 0) {
  if (!live()) return;
  tone(95, { len: 0.7, gain: 0.6, glide: 0.3, pan: pan * 0.5 });
  noiseBurst({ len: 0.16, gain: 0.4, type: 'lowpass', freq: 3500, to: 500, pan });
  noiseBurst({ at: 0.05, len: 0.8, gain: 0.12, type: 'lowpass', freq: 900, to: 150, pan });
}

/** A firework bursting at `pan`: a pop and a crackle that dies away. */
export function burst(pan = 0) {
  if (!live()) return;
  tone(150, { len: 0.25, gain: 0.2, glide: 0.4, pan });
  noiseBurst({ len: 0.3, gain: 0.14, freq: 1800, to: 500, q: 0.6, pan });
  for (let i = 0; i < 9; i++)
    noiseBurst({ at: 0.2 + Math.random() * 0.7, len: 0.025, gain: 0.07, type: 'highpass', freq: 4500, pan });
}

/** A crowd going wild for `len` seconds: a roar that swells, and clapping. */
export function crowd(len = 3) {
  if (!live()) return;
  for (const [freq, pan] of [
    [700, -0.6],
    [1100, 0.6],
    [1700, 0],
  ])
    noiseBurst({ len, gain: 0.07, freq, to: freq * 0.8, q: 1.2, pan, swell: len * 0.25 });
  for (let i = 0; i < len * 14; i++)
    noiseBurst({
      at: Math.random() * len * 0.9,
      len: 0.03,
      gain: 0.05,
      freq: 1500,
      pan: Math.random() * 2 - 1,
    });
}

/**
 * One beat of the victory party, the `n`th, `len` seconds long: kick, clap, a bouncing octave
 * bass, bright chords and a synth hook over I-V-vi-IV. `lift`: semitones up (the last stretch).
 */
export function partyBeat(n, len, lift = 0) {
  if (!live()) return;
  const root = semis(131, [0, 7, 9, 5][Math.floor(n / 4) % 4] + lift);
  const minor = Math.floor(n / 4) % 4 === 2;
  tone(120, { len: 0.2, gain: 0.42, glide: 0.35 });
  if (n % 2) noiseBurst({ len: 0.12, gain: 0.16, freq: 1900, q: 0.8 });
  noiseBurst({ at: len / 2, len: 0.04, gain: 0.06, type: 'highpass', freq: 8000 });
  synth(root / 2, 0, len * 0.45, 0.07, 1400);
  synth(root, len / 2, len * 0.45, 0.06, 1800);
  const chord = [12, minor ? 15 : 16, 19];
  if (n % 4 !== 3) for (const k of chord) synth(semis(root, k), len / 2, len * 0.6, 0.024, 4500);
  const hook = [24, 19, 24, minor ? 27 : 28];
  for (let i = 0; i < 4; i++) bell(semis(root, hook[(i + n) % 4]), (i * len) / 4, 0.05, 0.3);
}

/** The party's last chord: huge, held, with glitter falling through it. */
export function finale(lift = 0) {
  if (!live()) return;
  tone(65, { len: 1.6, gain: 0.55, glide: 0.45 });
  noiseBurst({ len: 1.8, gain: 0.14, type: 'highpass', freq: 5000, to: 2500, q: 0.5 });
  for (const k of [0, 12, 16, 19, 24, 28]) synth(semis(131, k + lift), 0, 2.4, 0.045, 6000);
  for (let i = 0; i < 24; i++)
    bell(semis(2093, lift - [0, 5, 8, 12, 17, 20][i % 6]), 0.2 + i * 0.06, 0.05, 0.6);
}

/** Your score went up: a quick bright blip. */
export function scoreUp() {
  if (!live()) return;
  tone(1319, { len: 0.08, gain: 0.08, type: 'triangle' });
  tone(1760, { at: 0.06, len: 0.18, gain: 0.08, type: 'triangle' });
}

/** Losing a game: two soft notes going down. Gentle: no one wants to be told off. */
export function lose() {
  if (!live()) return;
  bell(392, 0, 0.12, 0.7);
  bell(294, 0.22, 0.12, 1);
}
