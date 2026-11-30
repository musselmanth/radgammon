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
  'chip-lay': 3,
  'chip-stack': 3,
  'chip-collide': 2,
  'dice-shake': 3,
};
const VOLUME = 0.9;

/**
 * The dice sound sets the player can choose between (⋯ menu > Dice sound), each cut from a
 * different free recording by scripts/sounds.py into public/sounds/dice/<id>/: counts of its hard
 * hits, soft hits and die-on-die clacks.
 */
export const DICE_SETS = [
  {
    id: 'synth',
    label: 'Felt board (modelled)',
    about: 'Synthesized from measurements of real dice hits',
    synth: true,
  },
  {
    id: 'felt',
    label: 'Casino felt',
    about: 'Dice on a felt casino table (Kenney)',
    hard: 5,
    soft: 4,
    clack: 2,
  },
  {
    id: 'firm',
    label: 'Firm felt',
    about: 'The felt recordings with the thud cut and the click brought up',
    hard: 5,
    soft: 4,
    clack: 2,
  },
  {
    id: 'wood',
    label: 'Wooden table',
    about: 'Dice on a wooden table (BigSoundBank)',
    hard: 7,
    soft: 7,
    clack: 2,
  },
  {
    id: 'board',
    label: 'Game board',
    about: 'A plastic die on card over wood (andresix, Freesound)',
    hard: 6,
    soft: 7,
    clack: 2,
  },
  {
    id: 'wooden-dice',
    label: 'Wooden dice',
    about: 'A wooden die on a wooden table (Wuzzy)',
    hard: 4,
    soft: 2,
    clack: 2,
  },
  {
    id: 'tabletop',
    label: 'Tabletop',
    about: 'Dice rolled on a table (L.i.Z.e.L.l.E_+, Freesound)',
    hard: 4,
    soft: 2,
    clack: 2,
  },
];
let diceSet = DICE_SETS.some((d) => d.id === pref('diceSound3', 'felt'))
  ? pref('diceSound3', 'felt')
  : 'felt';

let ctx = null;
let master = null;
let noise = null; // a second of white noise, for the dice rumble
const buffers = {}; // name -> [{ buffer, offset }]
const lastPick = {};
let enabled = pref('sound', true);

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
  loadDice(diceSet);
  loadDice('felt'); // the doubling cube always uses these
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

/** Load a dice sound set (its hard hits, soft hits and clacks). Resolves when done. */
function loadDice(id) {
  const set = DICE_SETS.find((d) => d.id === id);
  if (set.synth) return Promise.resolve(); // made on the fly, nothing to load
  return Promise.all(
    [
      ['die-hard', set.hard],
      ['die-soft', set.soft],
      ['dice-clack', set.clack],
    ].map(([kind, n]) => loadSet(`${id}/${kind}`, `/sounds/dice/${id}/${kind}`, n)),
  );
}

/** The chosen dice sound set's id. */
export const diceSound = () => diceSet;

/** Choose a dice sound set (remembered). */
export function setDiceSound(id) {
  if (!DICE_SETS.some((d) => d.id === id)) return;
  diceSet = id;
  setPref('diceSound3', id);
  if (ctx) loadDice(id);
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
export function diceTrack(track, panAt, stepsPerSecond, set = diceSet) {
  if (!live()) return;
  const die = (kind) => `${set}/${kind}`; // the chosen set's samples
  const synth = DICE_SETS.find((d) => d.id === set)?.synth;
  for (const e of track.events ?? []) {
    const at = e.step / stepsPerSecond;
    const pan = panAt(e.step);
    const level = Math.min(1, Math.pow(e.s / 9, 0.85));
    if (level < 0.05) continue;
    if (synth) synthHit(at, pan, e.kind === 'slide' ? 0.3 : level, e.kind);
    else if (e.kind === 'dice') play(die('dice-clack'), { at, pan, gain: 0.25 + 0.75 * level });
    else if (e.kind === 'checker') play('chip-collide', { at, pan, gain: 0.6 * level, rate: 1.25 });
    else if (e.kind === 'wall')
      play(die('die-hard'), { at, pan, gain: 0.8 * level, rate: 0.82, lowpass: 2200 });
    else if (e.kind === 'slide') play(die('die-soft'), { at, pan, gain: 0.35, rate: 0.9 });
    else {
      // A little lower than recorded, so the dice sound heavier; hard landings get a low thump.
      play(die(e.s > 4 ? 'die-hard' : 'die-soft'), { at, pan, gain: 0.18 + 0.82 * level, rate: 0.88 });
      if (level > 0.45) tone(95, { at, pan, len: 0.09, gain: 0.22 * level, glide: 0.6 });
    }
  }
  if (track.roll) rumble(track.roll, panAt(Math.floor(track.roll.length / 2)), stepsPerSecond);
}

// A recorded throw's impacts (from a real physics throw of two dice): [ms, what it hit, strength].
const DEMO = [
  [
    [233, 'floor', 28],
    [500, 'wall', 14],
    [617, 'floor', 4],
    [692, 'floor', 4.5],
    [758, 'wall', 5],
    [867, 'floor', 4.4],
  ],
  [
    [267, 'floor', 30],
    [333, 'dice', 9],
    [558, 'floor', 12.5],
    [708, 'floor', 6.6],
    [808, 'floor', 12.7],
    [892, 'floor', 1.9],
    [1092, 'floor', 1.6],
    [1192, 'floor', 6.8],
    [1308, 'floor', 3.5],
  ],
];

/**
 * Play a sample throw with dice sound set `id`, to compare sets without rolling (loads the set
 * first if needed). Must be called from a tap, so the audio is allowed to start.
 */
export function previewDice(id) {
  unlock();
  if (!ctx) return;
  loadDice(id).then(() => {
    DEMO.forEach((hits, i) => {
      const pan = i ? 0.35 : -0.35;
      const roll = new Float32Array(150);
      for (let k = 30; k < 150; k++) roll[k] = Math.max(0, 1 - k / 150) * 0.8;
      const events = hits.map(([ms, kind, s]) => ({ step: (ms / 1000) * 120, kind, s }));
      diceTrack({ events, roll }, () => pan, 120, id);
    });
  });
}

// Synthesized impacts, modelled on measurements of real dice hits (octave-band levels over time,
// from recordings of dice on felt and on card over wood): dB per band, at [0-3, 3-10, 10-25,
// 25-60, 60-120] ms after the hit, relative to the loudest band at impact. Real hits peak at
// 600-1200 Hz; the board's low body swells just after the hit; the mids fall ~15 dB within 25 ms.
const BANDS = [150, 300, 600, 1200, 2400, 4800, 9600];
const WINDOWS = [0.0015, 0.0065, 0.0175, 0.0425, 0.09]; // seconds: the middle of each window
const PROFILES = {
  // A felt backgammon board: mostly the felt recordings, with a little of the board's body.
  felt: [
    [-15, -7, -7, -16, -36],
    [-7, -5, -10, -20, -40],
    [0, -2, -13, -24, -44],
    [-1, -5, -15, -24, -46],
    [-6, -13, -22, -32, -52],
    [-12, -21, -30, -40, -56],
    [-20, -30, -38, -46, -60],
  ],
  // Die on die: plastic on plastic, brighter, no board body.
  dice: [
    [-30, -36, -45, -55, -65],
    [-20, -26, -36, -48, -60],
    [-8, -14, -26, -40, -56],
    [0, -6, -18, -32, -50],
    [-2, -8, -20, -34, -52],
    [-6, -14, -26, -40, -56],
    [-12, -22, -34, -46, -60],
  ],
  // The frame (wood): the card-over-wood measurements, which ring on longer.
  wall: [
    [-15, -8, -5, -11, -40],
    [-7, -5, -8, -15, -42],
    [-3, -3, -9, -12, -42],
    [0, 0, -7, -12, -42],
    [-1, -5, -10, -17, -46],
    [-6, -9, -14, -21, -50],
    [-11, -17, -21, -27, -54],
  ],
};

/**
 * One synthesized die impact, `at` seconds from now: noise split into octave bands, each shaped
 * over time to a measured profile, with small random differences per hit (a die lands on
 * different faces and edges). Softer hits lose more of their highs, as real ones do.
 */
function synthHit(at, pan, level, kind) {
  const t = ctx.currentTime + at + 0.005;
  const profile = PROFILES[kind === 'dice' ? 'dice' : kind === 'wall' ? 'wall' : 'felt'];
  const stretch = 0.85 + Math.random() * 0.3; // some hits ring a little longer
  const out = ctx.createGain();
  out.gain.value = 0.55 * level;
  const p = panner(pan);
  out.connect(p);
  p.connect(master);
  const src = ctx.createBufferSource();
  src.buffer = noise;
  BANDS.forEach((f, b) => {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f * (0.94 + Math.random() * 0.12);
    bp.Q.value = 1.4;
    const g = ctx.createGain();
    const tilt = f > 1200 ? (1 - level) * 8 * Math.log2(f / 1200) : 0; // soft hits are duller
    const vary = (Math.random() - 0.5) * 4;
    const gainAt = (k) => Math.pow(10, (profile[b][k] - tilt + vary) / 20);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gainAt(0), t + 0.0008);
    WINDOWS.forEach((w, k) => g.gain.exponentialRampToValueAtTime(gainAt(k), t + w * stretch));
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15 * stretch);
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
  });
  src.start(t, Math.random() * 0.8);
  src.stop(t + 0.17);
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
    play('felt/die-hard', { gain: 0.9, rate: 0.62, lowpass: 1800 });
    tone(90, { len: 0.18, gain: 0.3, glide: 0.7 });
    bell(587, 0.08, 0.1, 0.5);
  } else if (kind === 'take') {
    play('felt/die-soft', { gain: 0.7, rate: 0.7 });
    play('felt/die-hard', { at: 0.12, gain: 0.6, rate: 0.66, lowpass: 2000 });
  } else play('felt/die-soft', { gain: 0.5, rate: 0.6, lowpass: 1500 });
}

/**
 * The win fanfare: a bright 80s synth arpeggio and chord (two detuned saws through a closing
 * filter). `big` (gammon, backgammon, or winning the match) runs higher and longer.
 */
export function fanfare(big = false) {
  if (!live()) return;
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

/** Losing a game: two soft notes going down. Gentle: no one wants to be told off. */
export function lose() {
  if (!live()) return;
  bell(392, 0, 0.12, 0.7);
  bell(294, 0.22, 0.12, 1);
}
