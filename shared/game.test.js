import { describe, it, expect } from 'vitest';
import {
  newGame,
  apply,
  timeout,
  forfeit,
  canDouble,
  canUndo,
  legalNext,
  canConfirm,
  RuleError,
} from './game.js';
import { newSeries, recordGame, streak } from './series.js';
import { CHECKERS, OFF, BAR, canMoveAtAll, clonePos, legalPlays } from './rules.js';

/** An rng that produces the given dice values in order. */
const diceRng = (...values) => {
  let i = 0;
  return () => (values[i++ % values.length] - 1) / 6 + 0.01;
};

/** Play the opening: player 0 rolls a, player 1 rolls b. */
function opened(a, b) {
  let g = newGame();
  g = apply(g, 0, { type: 'roll' }, diceRng(a)).game;
  g = apply(g, 1, { type: 'roll' }, diceRng(b)).game;
  return g;
}

describe('opening roll', () => {
  it('higher die moves first with both dice', () => {
    const g = opened(3, 5);
    expect(g.phase).toBe('moving');
    expect(g.turn).toBe(1);
    expect(g.dice).toEqual([5, 3]);
    expect(g.firstTurn).toBe(true); // played with one die from each player
    const next = timeout(g, 1, () => 0.5).game;
    expect(next.firstTurn).toBe(false);
  });
  it('ties re-roll', () => {
    const g = opened(4, 4);
    expect(g.phase).toBe('opening');
    expect(g.opening).toEqual([null, null]);
    expect(g.openingTie).toEqual([4, 4]); // the tied dice stay on show until rolled again
  });
  it("can't roll twice", () => {
    const g = apply(newGame(), 0, { type: 'roll' }, diceRng(2)).game;
    expect(() => apply(g, 0, { type: 'roll' })).toThrow(RuleError);
  });
});

describe('a turn', () => {
  it('moves, undoes, confirms', () => {
    let g = opened(3, 1); // player 0: 3-1
    expect(legalNext(g).length).toBeGreaterThan(0);
    g = apply(g, 0, { type: 'move', from: 8, to: 5, die: 3 }).game;
    expect(canConfirm(g)).toBe(false);
    expect(() => apply(g, 0, { type: 'confirm' })).toThrow(RuleError);
    g = apply(g, 0, { type: 'undo' }).game;
    expect(g.pos[0][8]).toBe(3);
    g = apply(g, 0, { type: 'move', from: 8, to: 5, die: 3 }).game;
    g = apply(g, 0, { type: 'move', from: 6, to: 5, die: 1 }).game;
    expect(canConfirm(g)).toBe(true);
    g = apply(g, 0, { type: 'confirm' }).game;
    expect(g.phase).toBe('start');
    expect(g.turn).toBe(1);
  });
  it('rejects illegal moves and moves out of turn', () => {
    const g = opened(3, 1);
    expect(() => apply(g, 0, { type: 'move', from: 6, to: 1, die: 5 })).toThrow(RuleError);
    expect(() => apply(g, 1, { type: 'move', from: 8, to: 5, die: 3 })).toThrow(RuleError);
  });
  it('does not change the game it was given', () => {
    const g = opened(3, 1);
    const before = JSON.stringify(g);
    apply(g, 0, { type: 'move', from: 8, to: 5, die: 3 });
    expect(JSON.stringify(g)).toBe(before);
  });
});

/** A game at the start of player 0's turn (after 0 played 3-1 and 1 played 2-1... simplified). */
function startOfTurn() {
  let g = opened(3, 1);
  g = apply(g, 0, { type: 'move', from: 8, to: 5, die: 3 }).game;
  g = apply(g, 0, { type: 'move', from: 6, to: 5, die: 1 }).game;
  return apply(g, 0, { type: 'confirm' }).game; // player 1 to start
}

describe('doubling cube', () => {
  it('double, take: cube doubles and the taker owns it', () => {
    let g = startOfTurn();
    expect(canDouble(g, 1)).toBe(true);
    expect(canDouble(g, 0)).toBe(false);
    g = apply(g, 1, { type: 'double' }).game;
    expect(g.phase).toBe('doubled');
    g = apply(g, 0, { type: 'take' }).game;
    expect(g.cube).toEqual({ value: 2, owner: 0 });
    expect(g.phase).toBe('start');
    expect(g.turn).toBe(1);
    // the doubler no longer owns the cube
    expect(canDouble(g, 1)).toBe(false);
  });
  it('drop: doubler wins the current cube value', () => {
    let g = startOfTurn();
    g = apply(g, 1, { type: 'double' }).game;
    g = apply(g, 0, { type: 'drop' }).game;
    expect(g.phase).toBe('over');
    expect(g.result).toMatchObject({ winner: 1, kind: 'drop', points: 1 });
  });
  it("can't double after rolling", () => {
    let g = startOfTurn();
    g = apply(g, 1, { type: 'roll' }, diceRng(6, 5)).game;
    expect(() => apply(g, 1, { type: 'double' })).toThrow(RuleError);
  });
  it('no doubling in the Crawford game', () => {
    let g = newGame({ crawford: true });
    g = apply(g, 0, { type: 'roll' }, diceRng(3)).game;
    g = apply(g, 1, { type: 'roll' }, diceRng(1)).game;
    g = apply(g, 0, { type: 'move', from: 8, to: 5, die: 3 }).game;
    g = apply(g, 0, { type: 'move', from: 6, to: 5, die: 1 }).game;
    g = apply(g, 0, { type: 'confirm' }).game;
    expect(canDouble(g, 1)).toBe(false);
  });
  it('caps at 64', () => {
    const g = startOfTurn();
    g.cube = { value: 64, owner: 1 };
    expect(canDouble(g, 1)).toBe(false);
  });
});

describe('winning', () => {
  it('bearing off the last checker ends the game with cube x gammon', () => {
    let g = startOfTurn();
    // set up: player 1 has one checker left on their 1 point; player 0 has none borne off
    g.pos[1] = new Array(26).fill(0);
    g.pos[1][1] = 1;
    g.pos[1][OFF] = CHECKERS - 1;
    g.pos[0] = new Array(26).fill(0);
    g.pos[0][10] = 15;
    g.cube = { value: 2, owner: 1 };
    // The bear-off is the only move, so the roll plays it (and wins) by itself.
    const r = apply(g, 1, { type: 'roll' }, diceRng(4, 2));
    expect(r.events.find((e) => e.type === 'move')).toMatchObject({
      forced: true,
      move: { from: 1, to: OFF },
    });
    expect(r.game.phase).toBe('over');
    expect(r.game.result).toMatchObject({ winner: 1, kind: 'gammon', points: 4 });
    expect(r.events.some((e) => e.type === 'win')).toBe(true);
  });
  it('resign: accepted resignation scores level x cube', () => {
    let g = startOfTurn();
    g.cube = { value: 4, owner: 0 };
    g = apply(g, 0, { type: 'resign', level: 2 }).game;
    expect(() => apply(g, 0, { type: 'accept-resign' })).toThrow(RuleError);
    g = apply(g, 1, { type: 'accept-resign' }).game;
    expect(g.result).toMatchObject({ winner: 1, kind: 'resign', points: 8, resignedAs: 'gammon' });
  });
  it('resign: rejected resignation continues', () => {
    let g = startOfTurn();
    g = apply(g, 0, { type: 'resign', level: 1 }).game;
    g = apply(g, 1, { type: 'reject-resign' }).game;
    expect(g.resign).toBeNull();
    expect(g.phase).toBe('start');
  });
});

describe('timer timeout', () => {
  it('rolls and plays a full legal turn', () => {
    const g = startOfTurn();
    const r = timeout(g, 1, diceRng(6, 5, 1));
    expect(r.game.turn).toBe(0);
    expect(r.game.phase).toBe('start');
    expect(r.events.filter((e) => e.type === 'move').length).toBe(2);
  });
  it('keeps the moves already made', () => {
    let g = opened(3, 1);
    g = apply(g, 0, { type: 'move', from: 8, to: 5, die: 3 }).game;
    const r = timeout(g, 0, diceRng(1));
    expect(r.game.turn).toBe(1);
    expect(r.game.pos[0][5]).toBeGreaterThanOrEqual(1);
  });
  it('a pending double counts as taken', () => {
    let g = startOfTurn();
    g = apply(g, 1, { type: 'double' }).game;
    g = timeout(g, 0).game;
    expect(g.cube).toEqual({ value: 2, owner: 0 });
  });
  it('random games always finish legally', () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let n = 0; n < 30; n++) {
      let g = newGame();
      let turns = 0;
      while (g.phase !== 'over' && turns++ < 2000) {
        const p = g.phase === 'opening' ? (g.opening[0] === null ? 0 : 1) : g.turn;
        g = timeout(g, p, rng).game;
      }
      expect(g.phase).toBe('over');
      const w = g.result.winner;
      expect(g.pos[w][OFF]).toBe(CHECKERS);
      for (const p of [0, 1]) expect(g.pos[p].reduce((a, b) => a + b, 0)).toBe(CHECKERS);
    }
  });
});

describe('series', () => {
  it('tally adds points', () => {
    let s = newSeries();
    s = recordGame(s, { winner: 0, kind: 'gammon', cube: 2, points: 4 }).series;
    s = recordGame(s, { winner: 1, kind: 'single', cube: 1, points: 1 }).series;
    expect(s.points).toEqual([4, 1]);
    expect(s.gamesWon).toEqual([1, 1]);
  });
  it('match: Crawford game follows reaching match point, once', () => {
    let s = newSeries({ mode: 'match', matchLength: 5, crawford: true });
    s = recordGame(s, { winner: 0, kind: 'gammon', cube: 2, points: 4 }).series;
    expect(s.nextIsCrawford).toBe(true);
    s = recordGame(s, { winner: 1, kind: 'single', cube: 1, points: 1 }).series;
    expect(s.nextIsCrawford).toBe(false);
    expect(s.crawfordDone).toBe(true);
    s = recordGame(s, { winner: 1, kind: 'gammon', cube: 1, points: 2 }).series;
    s = recordGame(s, { winner: 1, kind: 'single', cube: 1, points: 1 }).series;
    expect(s.points).toEqual([4, 4]);
    expect(s.nextIsCrawford).toBe(false);
    const r = recordGame(s, { winner: 1, kind: 'single', cube: 1, points: 1 });
    expect(r.matchWinner).toBe(1);
    expect(r.series.matchesWon).toEqual([0, 1]);
    expect(r.series.points).toEqual([0, 0]);
    expect(r.series.matches).toEqual([{ winner: 1, score: [4, 5], at: expect.any(Number) }]);
  });
  it('streak counts the last winner in a row', () => {
    let s = newSeries();
    expect(streak(s)).toBe(null);
    for (const w of [0, 1, 1, 1]) s = recordGame(s, { winner: w, kind: 'single', cube: 1, points: 1 }).series;
    expect(streak(s)).toEqual({ player: 1, count: 3 });
  });
  it('match without Crawford never skips the cube', () => {
    let s = newSeries({ mode: 'match', matchLength: 3, crawford: false });
    s = recordGame(s, { winner: 0, kind: 'gammon', cube: 1, points: 2 }).series;
    expect(s.nextIsCrawford).toBe(false);
  });
});

describe('forfeit', () => {
  it('scores by where the loser stands, at most a gammon, times the cube', () => {
    let g = newGame();
    g.phase = 'start';
    g.turn = 0;
    g.cube = { value: 2, owner: 1 };
    let r = forfeit(g, 0);
    expect(r.game.result).toMatchObject({ winner: 1, kind: 'forfeit', forfeitAs: 'gammon', points: 4 });
    expect(r.events).toEqual([{ type: 'forfeit', player: 0, result: r.game.result }]);
    // Out of the opponent's home board and nothing borne off: a gammon. One off: a single.
    g.pos[0] = g.pos[0].map(() => 0);
    g.pos[0][6] = 15;
    expect(forfeit(g, 0).game.result.forfeitAs).toBe('gammon');
    g.pos[0][6] = 14;
    g.pos[0][0] = 1;
    expect(forfeit(g, 0).game.result).toMatchObject({ forfeitAs: 'single', points: 2 });
  });
});

/** A position from per-point counts: { point: count } for each player (own numbering). */
function position(p0, p1) {
  const side = (o) => {
    const a = new Array(26).fill(0);
    for (const [k, v] of Object.entries(o)) a[k] = v;
    return a;
  };
  return [side(p0), side(p1)];
}

/** Player 0 to roll, in position `pos`. */
function rollFrom(pos) {
  const g = newGame();
  return { ...g, phase: 'start', turn: 0, pos };
}

describe('moves with no choice', () => {
  // Player 0 on the bar; player 1 blocks every entry point but player 0's 20 (a 5).
  const entering = () => position({ [BAR]: 1, 6: 14 }, { 6: 2, 4: 2, 3: 2, 2: 2, 1: 2, 13: 5 });

  it('plays a forced step for you, and leaves the choices after it', () => {
    const r = apply(rollFrom(entering()), 0, { type: 'roll' }, diceRng(5, 3));
    expect(r.events.filter((e) => e.forced).map((e) => e.move)).toEqual([
      expect.objectContaining({ from: BAR, to: 20, die: 5 }),
    ]);
    const g = r.game;
    expect(g.phase).toBe('moving');
    expect(canUndo(g)).toBe(false); // the forced move isn't yours to take back
    expect(legalNext(g).length).toBe(2); // 20/17 or 6/3: your choice
  });

  it('undo takes back your own move, not the forced one before it', () => {
    let g = apply(rollFrom(entering()), 0, { type: 'roll' }, diceRng(5, 3)).game;
    g = apply(g, 0, { type: 'move', from: 6, to: 3, die: 3 }).game;
    expect(canConfirm(g)).toBe(true);
    const r = apply(g, 0, { type: 'undo' });
    expect(r.events).toHaveLength(1);
    expect(r.game.played).toHaveLength(1);
    expect(canUndo(r.game)).toBe(false);
    expect(() => apply(r.game, 0, { type: 'undo' })).toThrow(RuleError);
  });

  it('plays the whole turn when every way to play it ends the same', () => {
    // Bearing off: two checkers on the 1 point, a 4-2 takes both off whichever die goes first.
    const pos = position({ 1: 2, [OFF]: 13 }, { 6: 5, 13: 10 });
    const r = apply(rollFrom(pos), 0, { type: 'roll' }, diceRng(4, 2));
    expect(r.events.filter((e) => e.forced)).toHaveLength(2);
    expect(r.game.phase).toBe('over');
  });

  it("the client can apply a player's move without the forced ones", () => {
    const r = apply(rollFrom(entering()), 0, { type: 'roll' }, diceRng(5, 3), { forced: false });
    expect(r.game.played).toHaveLength(0);
  });
});

describe('shut out', () => {
  // Player 0 holds all six home points; player 1 is on the bar.
  const closed = () => position({ 1: 2, 2: 2, 3: 2, 4: 3, 5: 3, 6: 3 }, { [BAR]: 1, 6: 14 });

  it('knows when no roll at all could move', () => {
    expect(canMoveAtAll(closed(), 1)).toBe(false);
    expect(canMoveAtAll(closed(), 0)).toBe(true);
  });

  it("skips a shut-out player's turn without making them roll", () => {
    const pos = closed();
    const g = { ...newGame(), phase: 'moving', turn: 0, dice: [6, 6], turnStart: clonePos(pos), pos };
    g.plays = [[]]; // (nothing to play: just confirm)
    const r = apply(g, 0, { type: 'confirm' });
    expect(r.events.map((e) => e.type)).toEqual(['turn', 'skip', 'turn']);
    expect(r.game.turn).toBe(0);
    expect(r.game.phase).toBe('start');
  });

  it('when both are shut out, nobody is skipped', () => {
    const pos = closed();
    pos[0][BAR] = 1;
    pos[0][6] = 2;
    pos[1] = position({}, { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, [BAR]: 3 })[1];
    const g = { ...newGame(), phase: 'moving', turn: 0, dice: [6, 6], turnStart: clonePos(pos), pos };
    g.plays = legalPlays(pos, 0, [6, 6]);
    const r = apply(g, 0, { type: 'confirm' });
    expect(r.game.turn).toBe(1);
  });
});
