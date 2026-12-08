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
  acceptResign,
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

  it('plays whole matches against itself through the session rules', async () => {
    const rng = seeded(3);
    const brain = (level) => ({
      play: (g, p, need) => choosePlay(engine, g, p, level, { need, rng }),
      double: (g, p, need) => shouldDouble(engine, g, p, level, { need, rng }),
      take: (g, p, need) => shouldTake(engine, g, p, level, { need, rng }),
      acceptResign: (g, p, need) => acceptResign(engine, g, p, level, { need, rng }),
    });
    const brains = [brain('easy'), brain('medium')];
    let now = 1000;
    let s = S.createSession({
      code: 'TEST23',
      name: 'Easy',
      options: { mode: 'match', matchLength: 3 },
      token: 'a',
      now,
    });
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
    expect(s.series.matches.length).toBe(1);
    const m = s.series.matches[0];
    expect(Math.max(...m.score)).toBeGreaterThanOrEqual(3);
    expect(pointsNeeded({ mode: 'tally' }, 0)).toBe(null);
  }, 60_000);
});
