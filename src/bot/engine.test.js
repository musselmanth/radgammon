// Tests for the computer opponent: the engine matches wildbg's own (wildbg-reference.json, recorded
// from its WebAssembly build), plays sensibly, and plays whole matches through the session rules.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import {
  createEngine,
  wildbgPips,
  choosePlay,
  shouldDouble,
  shouldTake,
  shouldBeaver,
  acceptResign,
  mostToWin,
  equity,
} from './engine.js';
import { botStep, pointsNeeded, stillValid } from './driver.js';
import { startPosition } from '../../shared/rules.js';
import { newGame } from '../../shared/game.js';
import * as S from '../../worker/sessionState.js';

const file = (name) => readFileSync(new URL(`../../public/ai/${name}`, import.meta.url));
const engine = createEngine({ contact: file('contact.f16'), race: file('race.f16') });
const reference = JSON.parse(readFileSync(new URL('./wildbg-reference.json', import.meta.url)));

/** A seeded random number generator, so test games are the same every run. */
function seeded(seed) {
  return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
}

/** A game in the given phase with position `pos` (player `turn` on turn). */
function gameAt(pos, turn, more = {}) {
  return { ...newGame(), phase: 'start', turn, pos, ...more };
}

/** An empty side (no checkers anywhere), to build positions from. */
const empty = () => new Array(26).fill(0);

describe('computer opponent', () => {
  it('reads the board the way wildbg does', () => {
    expect(wildbgPips(startPosition(), 0).join(',')).toBe(
      '0,-2,0,0,0,0,5,0,3,0,0,0,-5,5,0,0,0,-3,0,-5,0,0,0,0,2,0',
    );
  });

  it("finds the same best play as wildbg's own engine, with the same equity", () => {
    for (const r of reference.slice(0, 5)) {
      const [best] = engine.analyze(r.pos, r.p, r.dice, { ahead: true, top: 99 });
      expect(wildbgPips(best.pos, r.p)).toEqual(r.best);
      expect(Math.abs(best.score - r.equity)).toBeLessThan(0.003);
    }
  }, 30_000); // full look-ahead on every play: slow when the whole suite runs at once

  it('plays the textbook opening: 3-1 makes the 5 point', () => {
    const g = gameAt(startPosition(), 0, { phase: 'moving', dice: [3, 1] });
    const play = choosePlay(engine, g, 0, 'hard');
    expect(play.map((m) => `${m.from}/${m.to}`).sort()).toEqual(['6/5', '8/5']);
  });

  it('takes an even game, drops a hopeless one, and knows match scores', () => {
    const start = gameAt(startPosition(), 0, { phase: 'doubled' });
    expect(shouldTake(engine, start, 1, 'hard')).toBe(true);
    // Player 0 is about to bear off the last checkers; player 1 hasn't started.
    const pos = [empty(), startPosition()[1]];
    pos[0][1] = 2;
    pos[0][0] = 13;
    const lost = gameAt(pos, 0, { phase: 'doubled' });
    expect(shouldTake(engine, lost, 1, 'hard')).toBe(false);
    // ...but if dropping loses the match anyway, it takes.
    expect(shouldTake(engine, lost, 1, 'hard', { need: [3, 1] })).toBe(true);
    // No double at the start; and never one when the current stake already wins the match.
    expect(shouldDouble(engine, gameAt(startPosition(), 0), 0, 'hard')).toBe(false);
    expect(shouldDouble(engine, gameAt(pos, 0), 0, 'hard', { need: [1, 5] })).toBe(false);
  });

  it('accepts a resignation that gives it what it expects to win, not less', () => {
    const offer = (pos, level) => gameAt(pos, 1, { phase: 'start', resign: { from: 1, level } });
    expect(acceptResign(engine, offer(startPosition(), 1), 0, 'hard')).toBe(true);
    // Player 0 is close to bearing off and player 1 still has everything back: a likely gammon.
    const pos = [empty(), startPosition()[1]];
    pos[0][2] = 5;
    pos[0][1] = 5;
    pos[0][0] = 5;
    expect(equity(engine.onRoll(pos, 0, false))).toBeGreaterThan(1.5);
    expect(acceptResign(engine, offer(pos, 1), 0, 'hard')).toBe(false);
    expect(acceptResign(engine, offer(pos, 2), 0, 'hard')).toBe(true);
  });

  it('always accepts a resignation that gives it all it could still win', () => {
    const offer = (pos, level) => gameAt(pos, 1, { phase: 'start', resign: { from: 1, level } });
    // Player 1 has borne a checker off: no gammon, so a single is everything, even when player 0
    // is far ahead (and on Easy, whatever the noise says).
    const pos = [empty(), empty()];
    pos[0][1] = 2;
    pos[0][0] = 13;
    pos[1][6] = 14;
    pos[1][0] = 1;
    expect(mostToWin(pos, 0)).toBe(1);
    for (let i = 0; i < 20; i++) expect(acceptResign(engine, offer(pos, 1), 0, 'easy')).toBe(true);
    // None off, but past each other and out of player 0's home board: a gammon at most.
    const race = [empty(), empty()];
    race[0][3] = 15;
    race[1][10] = 15;
    expect(mostToWin(race, 0)).toBe(2);
    expect(acceptResign(engine, offer(race, 2), 0, 'easy')).toBe(true);
    // Still in contact (or in the home board, or on the bar): a backgammon is possible.
    expect(mostToWin(startPosition(), 0)).toBe(3);
    const home = [empty(), empty()];
    home[0][3] = 15;
    home[1][20] = 15; // player 0's point 5
    expect(mostToWin(home, 0)).toBe(3);
  });

  it('beavers a double only when it is the favourite', () => {
    // Player 1 doubled at the start: an even game, no beaver.
    const even = gameAt(startPosition(), 1, { phase: 'doubled', beaver: true });
    expect(shouldBeaver(engine, even, 0, 'hard')).toBe(false);
    // Player 0 (doubled) is nearly home; player 1 hasn't started: beaver.
    const pos = [empty(), startPosition()[1]];
    pos[0][2] = 5;
    pos[0][1] = 5;
    pos[0][0] = 5;
    expect(shouldBeaver(engine, gameAt(pos, 1, { phase: 'doubled', beaver: true }), 0, 'hard')).toBe(true);
  });

  it('with Jacoby and the cube in the middle, a single is all it can win', () => {
    const pos = [empty(), startPosition()[1]];
    pos[0][2] = 5;
    pos[0][1] = 5;
    pos[0][0] = 5;
    const g = gameAt(pos, 1, { phase: 'start', jacoby: true, resign: { from: 1, level: 1 } });
    expect(acceptResign(engine, g, 0, 'hard')).toBe(true);
    // Once the cube has been turned, gammons count again.
    expect(acceptResign(engine, { ...g, cube: { value: 2, owner: 1 } }, 0, 'hard')).toBe(false);
  });

  /** Play a whole session between two levels of the computer until one match (or bankroll) is won. */
  async function playSession(options, levels, seed) {
    const rng = seeded(seed);
    const brain = (level) => ({
      play: (g, p, need) => choosePlay(engine, g, p, level, { need, rng }),
      double: (g, p, need) => shouldDouble(engine, g, p, level, { need, rng }),
      take: (g, p, need) => shouldTake(engine, g, p, level, { need, rng }),
      beaver: (g, p, need) => shouldBeaver(engine, g, p, level, { need, rng }),
      acceptResign: (g, p, need) => acceptResign(engine, g, p, level, { need, rng }),
    });
    const brains = levels.map(brain);
    let now = 1000;
    let s = S.createSession({ code: 'TEST23', name: 'Easy', options, token: 'a', now });
    s = S.join(s, { seat: 1, name: 'Medium', token: 'b', connected: [true, false], now });
    for (let step = 0; step < 5000 && !s.series.matches.length; step++) {
      now += 1000;
      let acted = false;
      for (const seat of [0, 1]) {
        for (const msg of await botStep(s, seat, brains[seat])) {
          if (!stillValid(s, msg)) break; // e.g. the game made a forced move itself: plan again
          acted = true;
          if (msg.type === 'ready') s = S.ready(s, seat, { now }).session;
          else s = S.act(s, seat, msg.action, { now, rng }).session;
        }
      }
      if (!acted) s = S.tick(s, { now: now + 5000, rng }).session; // a roll with no moves passes
    }
    return s;
  }

  it('plays whole matches against itself through the session rules', async () => {
    const s = await playSession({ mode: 'match', matchLength: 3 }, ['easy', 'medium'], 3);
    expect(s.series.matches.length).toBe(1);
    const m = s.series.matches[0];
    expect(Math.max(...m.score)).toBeGreaterThanOrEqual(3);
    expect(pointsNeeded({ mode: 'tally' }, 0)).toBe(null);
  }, 60_000);

  it('plays a money game until someone is cleaned out', async () => {
    const options = { mode: 'money', stake: 5, bankroll: 100, jacoby: true, beaver: true };
    const s = await playSession(options, ['easy', 'medium'], 5);
    expect(s.series.matches.length).toBe(1);
    const [m] = s.series.matches;
    expect(m.score[m.winner]).toBe(200); // all of it
    expect(m.score[1 - m.winner]).toBe(0);
    expect(s.series.balance).toEqual(m.score); // shown as it ended until a rematch starts afresh
  }, 60_000);
});
