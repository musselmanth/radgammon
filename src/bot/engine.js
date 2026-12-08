// The computer opponent's brain: wildbg's neural networks (https://github.com/carsten-wenderdel/wildbg,
// MIT/Apache-2.0; weights exported by scripts/wildbg-weights.py into public/ai/) run in plain JS on
// Radgammon's own rules. Pure functions, no I/O: bot/worker.js runs it off the main thread, the
// tests run it in Node.
//
// How it judges a position: wildbg's encoding of the board (4 inputs per point per player, plus the
// bar and checkers off) goes through a small network (contact positions and races have their own),
// giving the chances of the six results for the player on roll: win / gammon / backgammon, for and
// against. Equity = the points expected per cube unit (a gammon counts 2, a backgammon 3).
//
// Choosing a play: every legal play is scored by the position it leaves. Hard looks one roll ahead
// (for each of the opponent's 21 rolls, their best reply) on the six plays that score best at a
// glance, exactly like wildbg's own engine; Medium and Easy score at a glance only, with some random
// noise added so they make mistakes (a little / a lot). The doubling cube, taking and accepting a
// resignation use the same estimates with standard rules of thumb.
import { legalPlays, playsAfter, applyMove, clonePos, gameResult } from '../../shared/rules.js';

export const LEVELS = {
  easy: { label: 'Easy', ahead: false, noise: 0.15, cubeNoise: 0.25 },
  medium: { label: 'Medium', ahead: false, noise: 0.04, cubeNoise: 0.08 },
  hard: { label: 'Hard', ahead: true, top: 6, noise: 0, cubeNoise: 0 },
};

const INPUTS = { contact: 202, race: 186 }; // as scripts/wildbg-weights.py
const SIZES = [300, 250, 200, 6];

/** A float16 number (as its 16 bits) as a JS number. */
function half(h) {
  const sign = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 31;
  const m = h & 1023;
  if (!e) return sign * m * 2 ** -24;
  if (e === 31) return m ? NaN : sign * Infinity;
  return sign * (1 + m / 1024) * 2 ** (e - 15);
}

/**
 * One network from its weight file's bytes (float16, layer by layer: weights [out][in], then
 * biases). The first layer is kept transposed, so only the inputs that are set cost anything.
 */
function loadNet(bytes, nIn, activation) {
  const raw = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  const all = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) all[i] = half(raw[i]);
  let at = 0;
  let prev = nIn;
  const layers = SIZES.map((n) => {
    const w = all.subarray(at, (at += n * prev));
    const b = all.subarray(at, (at += n));
    const layer = { n, inputs: prev, w, b, out: new Float32Array(n) };
    prev = n;
    return layer;
  });
  if (at !== all.length) throw new Error('Unexpected network size');
  const first = layers[0];
  first.t = new Float32Array(first.n * nIn);
  for (let i = 0; i < first.n; i++)
    for (let j = 0; j < nIn; j++) first.t[j * first.n + i] = first.w[i * nIn + j];
  return { nIn, activation, layers, x: new Float32Array(nIn) };
}

/** Run a network on its input buffer `net.x`: the six result chances, adding up to 1. */
function run(net) {
  const [first, ...rest] = net.layers;
  const h = first.out;
  h.set(first.b);
  for (let j = 0; j < net.nIn; j++) {
    const xj = net.x[j];
    if (!xj) continue;
    const col = j * first.n;
    for (let i = 0; i < first.n; i++) h[i] += xj * first.t[col + i];
  }
  for (let i = 0; i < first.n; i++) h[i] = net.activation(h[i]);
  let v = h;
  rest.forEach((L, k) => {
    const last = k === rest.length - 1;
    for (let i = 0; i < L.n; i++) {
      let s = L.b[i];
      const row = i * L.inputs;
      for (let j = 0; j < L.inputs; j++) s += L.w[row + j] * v[j];
      L.out[i] = last ? s : net.activation(s);
    }
    v = L.out;
  });
  const top = Math.max(...v);
  const e = Array.from(v, (z) => Math.exp(z - top));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((z) => z / sum);
}

// wildbg's encoding of how many checkers are on a point: one-hot for 1 and 2, then "3 or more"
// plus how many more.
function encode(x, at, n) {
  x[at] = n === 1 ? 1 : 0;
  x[at + 1] = n === 2 ? 1 : 0;
  x[at + 2] = n >= 3 ? 1 : 0;
  x[at + 3] = n > 3 ? n - 3 : 0;
}

/**
 * The board as wildbg sees it from player p's side: 26 numbers, p's checkers positive and the
 * opponent's negative, on p's points 1..24; 25 is p's bar, 0 the opponent's bar.
 */
export function wildbgPips(pos, p) {
  const o = 1 - p;
  const a = new Array(26).fill(0);
  for (let i = 1; i <= 24; i++) a[i] = pos[p][i] - pos[o][25 - i];
  a[25] = pos[p][25];
  a[0] = pos[o][25] ? -pos[o][25] : 0; // (not -0)
  return a;
}

/** Result chances (win, win gammon, win bg, lose, lose gammon, lose bg) as seen by the other player. */
const flip = (q) => [q[3], q[4], q[5], q[0], q[1], q[2]];

/** Points expected per cube unit from result chances (each result counted once). */
export const equity = (q) => q[0] - q[3] + 2 * (q[1] - q[4]) + 3 * (q[2] - q[5]);

/** The chance of winning at all. */
export const winChance = (q) => q[0] + q[1] + q[2];

const ROLLS = [];
for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) ROLLS.push([[a, b], a === b ? 1 : 2]);

/** A key for a position (to drop plays that end up in the same place). */
const key = (pos) => `${pos[0].join(',')}|${pos[1].join(',')}`;

/**
 * Create the engine from the two weight files' bytes (Uint8Array or ArrayBuffer). Returns the
 * functions below, bound to those networks.
 */
export function createEngine({ contact, race }) {
  const bytes = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b));
  const nets = {
    contact: loadNet(bytes(contact), INPUTS.contact, (s) => Math.max(0, Math.min(1, s / 6 + 0.5))), // hard sigmoid
    race: loadNet(bytes(race), INPUTS.race, (s) => (s > 0 ? s : 0)), // ReLU
  };

  /** Result chances for player p, p to roll, at a glance (the game isn't over). */
  function glance(pos, p) {
    const a = wildbgPips(pos, p);
    let lastMine = -1;
    let firstTheirs = 99;
    for (let i = 0; i < 26; i++) {
      if (a[i] > 0) lastMine = i;
      if (a[i] < 0 && firstTheirs === 99) firstTheirs = i;
    }
    const contact = lastMine > firstTheirs; // someone still has to get past the other
    const net = contact ? nets.contact : nets.race;
    const x = net.x;
    x.fill(0);
    x[0] = pos[p][0]; // borne off
    x[1] = pos[1 - p][0];
    if (contact) {
      encode(x, 2, a[25]);
      for (let i = 1; i <= 24; i++) encode(x, 6 + 4 * (i - 1), a[i]);
      for (let i = 0; i <= 24; i++) encode(x, 102 + 4 * i, -a[i]);
    } else {
      for (let i = 1; i <= 23; i++) encode(x, 2 + 4 * (i - 1), a[i]);
      for (let i = 2; i <= 24; i++) encode(x, 94 + 4 * (i - 2), -a[i]);
    }
    return run(net);
  }

  /** After p has moved to `pos`: p's result chances, the opponent to roll (or the result, if over). */
  function after(pos, p) {
    const r = gameResult(pos, p);
    if (r)
      return r.multiplier === 1
        ? [1, 0, 0, 0, 0, 0]
        : r.multiplier === 2
          ? [0, 1, 0, 0, 0, 0]
          : [0, 0, 1, 0, 0, 0];
    return flip(glance(pos, 1 - p));
  }

  /**
   * Every distinct way p can play `dice` from `pos`: [{ pos, play }] (play: moves in a legal order).
   * `sequences`: the move sequences to consider instead of all legal plays (e.g. the rest of a turn).
   */
  function plays(pos, p, dice, sequences = legalPlays(pos, p, dice)) {
    const seen = new Map();
    for (const play of sequences) {
      const q = clonePos(pos);
      for (const m of play) applyMove(q, p, m);
      const k = key(q);
      if (!seen.has(k)) seen.set(k, { pos: q, play });
    }
    return [...seen.values()];
  }

  /**
   * Result chances for p, p to roll, looking one roll ahead: for each roll, p's best play at a
   * glance, averaged over the 36 rolls (wildbg's "1-ply").
   */
  function ahead(pos, p, score) {
    const total = [0, 0, 0, 0, 0, 0];
    for (const [dice, n] of ROLLS) {
      let best = null;
      let bestScore = -Infinity;
      for (const f of plays(pos, p, dice)) {
        const q = after(f.pos, p);
        const s = score(q);
        if (s > bestScore) [best, bestScore] = [q, s];
      }
      for (let i = 0; i < 6; i++) total[i] += (best[i] * n) / 36;
    }
    return total;
  }

  /**
   * Every distinct play for p's roll, best first: [{ play, pos, q, score }]. `ahead` scores the
   * `top` best-looking plays one roll deeper. `score` turns result chances into a number to
   * maximise (default: equity).
   */
  function analyze(pos, p, dice, { ahead: deep = false, top = 6, score = equity, sequences } = {}) {
    const list = plays(pos, p, dice, sequences).map((f) => {
      const q = after(f.pos, p);
      return { ...f, q, score: score(q) };
    });
    list.sort((a, b) => b.score - a.score);
    if (!deep) return list;
    const best = list.slice(0, top).map((f) => {
      if (gameResult(f.pos, p)) return f;
      const q = flip(ahead(f.pos, 1 - p, score)); // the opponent replies with their own best play
      return { ...f, q, score: score(q) };
    });
    return best.sort((a, b) => b.score - a.score);
  }

  /** Result chances for p with p to roll (one roll ahead when `deep`). */
  function onRoll(pos, p, deep, score = equity) {
    return deep ? ahead(pos, p, score) : glance(pos, p);
  }

  return { glance, after, plays, analyze, onRoll };
}

/** A normally distributed random number (mean 0, spread 1), from a uniform `rng`. */
function gauss(rng) {
  const u = 1 - rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Whether gammons count for nothing right now: Jacoby (money play) with the cube not yet turned. */
const jacobyOn = (g) => !!g.jacoby && g.cube.value === 1;

/**
 * How to score result chances for game g: by the chance of winning alone when gammons don't count
 * (any win decides the match either way: both players need no more than the cube's worth; or
 * Jacoby with the cube in the middle), else by equity. `need` = [points p still needs, points the
 * opponent needs], or null in a points tally or a money game.
 */
function scorer(need, g) {
  const cube = g.cube.value;
  const winOnly = (need && need[0] <= cube && need[1] <= cube) || jacobyOn(g);
  return winOnly ? winChance : equity;
}

/**
 * The computer's play for game `g` (p on turn, dice rolled), at `level`: the moves still to make,
 * in order (some may already have been made, e.g. forced moves the game made by itself).
 * `need` as in scorer(); `rng` gives the noise.
 */
export function choosePlay(engine, g, p, level, { need = null, rng = Math.random } = {}) {
  const L = LEVELS[level] ?? LEVELS.medium;
  const score = scorer(need, g);
  const played = g.played ?? [];
  // The rest of the turn: each full play that starts with the moves already made, minus those.
  const sequences = g.plays ? playsAfter(g.plays, played).map((seq) => seq.slice(played.length)) : undefined;
  const list = engine.analyze(g.pos, p, g.dice, { ahead: L.ahead, top: L.top, score, sequences });
  let best = list[0];
  if (L.noise) {
    let bestNoisy = -Infinity;
    for (const f of list) {
      const s = f.score + L.noise * gauss(rng);
      if (s > bestNoisy) [best, bestNoisy] = [f, s];
    }
  }
  return best.play;
}

/**
 * Whether the computer (p, about to roll) doubles. Money rules of thumb: double from about 70%
 * (equity 0.5) unless it's too good (equity 1+: better to play on for a gammon), except with
 * Jacoby and the cube in the middle, where playing on only wins a single. In a match: never when
 * the current stake already wins it; always when the opponent wins the match with any win anyway
 * (nothing to lose).
 */
export function shouldDouble(engine, g, p, level, { need = null, rng = Math.random } = {}) {
  const L = LEVELS[level] ?? LEVELS.medium;
  const v = g.cube.value;
  if (need && need[0] <= v) return false;
  if (need && need[1] <= v) return true;
  const e = equity(engine.onRoll(g.pos, p, L.ahead)) + L.cubeNoise * gauss(rng);
  return e >= 0.5 && (e < 1 || jacobyOn(g));
}

/**
 * Whether the computer (p) takes the opponent's double. Takes when the doubler's equity is under
 * about 0.6 (about 25% to win, plus the value of owning the cube). In a match: always when
 * dropping would lose the match anyway.
 */
export function shouldTake(engine, g, p, level, { need = null, rng = Math.random } = {}) {
  const L = LEVELS[level] ?? LEVELS.medium;
  const v = g.cube.value;
  if (need && need[1] <= v) return true;
  const doubler = 1 - p;
  const e = equity(engine.onRoll(g.pos, doubler, L.ahead)) + L.cubeNoise * gauss(rng);
  return e < 0.6;
}

/**
 * Whether the computer (p), just doubled, beavers (where the game allows it): when it's the
 * favourite, i.e. the doubler's equity is below zero, by a margin, so it doesn't beaver close ones.
 */
export function shouldBeaver(engine, g, p, level, { rng = Math.random } = {}) {
  const L = LEVELS[level] ?? LEVELS.medium;
  const e = equity(engine.onRoll(g.pos, 1 - p, L.ahead)) + L.cubeNoise * gauss(rng);
  return e < -0.15;
}

/**
 * The most `winner` can still win from `pos`, in game values: 1 once the other side has borne a
 * checker off (no gammon); 2 when they can't be backgammoned any more (the race is on and none
 * of theirs is on the bar or in the winner's home board); else 3.
 */
export function mostToWin(pos, winner) {
  const mine = pos[winner];
  const theirs = pos[1 - winner];
  if (theirs[0] > 0) return 1;
  const back = (side) => {
    for (let i = 25; i >= 1; i--) if (side[i] > 0) return i;
    return 0;
  };
  const contact = back(mine) + back(theirs) > 25; // someone still has to get past the other
  if (contact || theirs[25] > 0 || theirs.slice(19, 25).some((n) => n > 0)) return 3;
  return 2;
}

/**
 * Whether the computer (p) accepts the opponent's offer to resign at `level` (1 single, 2 gammon,
 * 3 backgammon): always when that's the most it could still win (mostToWin, or with Jacoby and
 * the cube in the middle, where any win is a single); otherwise when it's at least what it expects
 * to win from here. In a match, also when it wins the match.
 */
export function acceptResign(engine, g, p, level, { need = null, rng = Math.random } = {}) {
  const L = LEVELS[level] ?? LEVELS.medium;
  const offered = g.resign.level;
  if (offered >= mostToWin(g.pos, p) || jacobyOn(g)) return true;
  if (need && offered * g.cube.value >= need[0]) return true;
  const onTurn = g.turn ?? p;
  const q = engine.onRoll(g.pos, onTurn, L.ahead);
  const e = equity(onTurn === p ? q : flip(q)) + L.cubeNoise * gauss(rng);
  return offered >= e - 0.05;
}
