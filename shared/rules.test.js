import { describe, it, expect } from 'vitest';
import {
  startPosition,
  pipCount,
  singleMoves,
  legalPlays,
  nextMoves,
  isCompletePlay,
  gameResult,
  destinations,
  BAR,
  OFF,
} from './rules.js';

/** A position from two {point: count} maps, each in that player's own numbering. */
function position(a, b) {
  const side = (m) => {
    const s = new Array(26).fill(0);
    for (const [k, v] of Object.entries(m)) s[Number(k)] = v;
    return s;
  };
  return [side(a), side(b)];
}

/** Sorted, de-duplicated end positions (as strings) reachable by the plays, for comparing. */
const moveSets = (plays) =>
  [
    ...new Set(
      plays.map((s) =>
        s
          .map((m) => `${m.from}/${m.to}`)
          .sort()
          .join(' '),
      ),
    ),
  ].sort();

describe('start position', () => {
  it('has 15 checkers each and 167 pips', () => {
    const pos = startPosition();
    for (const p of [0, 1]) {
      expect(pos[p].reduce((a, b) => a + b, 0)).toBe(15);
      expect(pipCount(pos, p)).toBe(167);
    }
  });

  it('opening 3-1 can make the 5 point', () => {
    const plays = legalPlays(startPosition(), 0, [3, 1]);
    expect(moveSets(plays)).toContain('6/5 8/5');
    expect(plays.every((s) => s.length === 2)).toBe(true);
  });

  it("can't land on the opponent's 2+ checker points", () => {
    // Player 0's 6-point is player 1's 19-point; player 1's 24-point has 2 checkers = player 0's 1-point.
    const moves = singleMoves(startPosition(), 0, 5);
    // 6 -> 1 is blocked by the opponent's two checkers on their 24 point
    expect(moves.find((m) => m.from === 6)).toBeUndefined();
    // 13 -> 8 is fine
    expect(moves.find((m) => m.from === 13 && m.to === 8)).toBeTruthy();
  });
});

describe('bar', () => {
  it('must enter before moving anything else', () => {
    const pos = position({ [BAR]: 1, 13: 14 }, { 24: 15 });
    const plays = legalPlays(pos, 0, [6, 2]);
    for (const s of plays) expect(s[0].from).toBe(BAR);
  });

  it('a blocked entry with the other die playable', () => {
    // Opponent holds my 19 (their 6), so a 6 can't enter; a 2 enters on 23.
    const pos = position({ [BAR]: 1, 13: 14 }, { 6: 2, 1: 13 });
    const plays = legalPlays(pos, 0, [6, 2]);
    expect(plays.every((s) => s[0].from === BAR && s[0].to === 23)).toBe(true);
    // after entering, the 6 can be played elsewhere
    expect(plays.every((s) => s.length === 2)).toBe(true);
  });

  it('two on the bar with only one die entering: one move, nothing else', () => {
    const pos = position({ [BAR]: 2, 13: 13 }, { 6: 2, 1: 13 });
    const plays = legalPlays(pos, 0, [6, 2]);
    expect(plays).toEqual([[{ from: BAR, to: 23, die: 2 }]]);
  });

  it('closed out: no legal moves', () => {
    const pos = position({ [BAR]: 1, 13: 14 }, { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 3 });
    expect(legalPlays(pos, 0, [3, 5])).toEqual([[]]);
    expect(isCompletePlay([[]], [])).toBe(true);
  });
});

describe('hitting', () => {
  it('sends a blot to the bar and marks the move', () => {
    const pos = position({ 13: 15 }, { 15: 1, 1: 14 }); // their 15 = my 10
    const plays = legalPlays(pos, 0, [3, 1]);
    const hitPlay = plays.find((s) => s[0].to === 10);
    expect(hitPlay[0].hit).toBe(true);
  });
});

describe('using the dice', () => {
  it('must use both dice when possible', () => {
    // One checker on 13 with 6-2, and my 7 is blocked. Playing the 2 alone (13/11) would leave
    // the 6 unused, so the only legal play is the one that uses both: 13/11 then 11/5.
    const pos = position({ 13: 1, 1: 14 }, { 18: 2, 1: 13 }); // block my 7 (their 18)
    const plays = legalPlays(pos, 0, [6, 2]);
    // 6 first is blocked (13/7), so the only play is 2 then 6: 13/11/5.
    expect(plays).toEqual([
      [
        { from: 13, to: 11, die: 2 },
        { from: 11, to: 5, die: 6 },
      ],
    ]);
  });

  it('must play the larger die when only one can be played', () => {
    // One checker on 10. Opponent blocks my 6 and my 3 (their 19 and 22).
    // 6: 10 -> 4 ok, then 2: 4 -> 2 blocked? we block my 2 too.
    // 2: 10 -> 8 ok, then 6: 8 -> 2 blocked.
    const pos = position({ 10: 1, 1: 14 }, { 23: 2, 19: 2, 1: 11 }); // block my 2 and my 6
    const plays = legalPlays(pos, 0, [6, 2]);
    expect(plays).toEqual([[{ from: 10, to: 4, die: 6 }]]);
  });

  it('may play the smaller die when the larger is impossible', () => {
    const pos = position({ 10: 1, 1: 14 }, { 21: 2, 23: 2, 1: 11 }); // block my 4 (10-6) and my 2
    const plays = legalPlays(pos, 0, [6, 2]);
    expect(plays).toEqual([[{ from: 10, to: 8, die: 2 }]]);
  });

  it('doubles give four moves', () => {
    const plays = legalPlays(startPosition(), 0, [3, 3]);
    expect(plays.every((s) => s.length === 4)).toBe(true);
  });

  it('doubles: plays as many as possible', () => {
    // one checker on 24, and the opponent blocks my 12 (their 13): 6-6 moves 24->18, then stuck.
    const pos = position({ 24: 1, 1: 14 }, { 13: 2, 1: 13 });
    const plays = legalPlays(pos, 0, [6, 6]);
    expect(plays).toEqual([[{ from: 24, to: 18, die: 6 }]]);
  });
});

describe('bearing off', () => {
  it('not allowed until every checker is home', () => {
    const pos = position({ 7: 1, 3: 14 }, { 24: 15 });
    expect(singleMoves(pos, 0, 3).some((m) => m.to === OFF)).toBe(false);
  });

  it('exact die bears off', () => {
    const pos = position({ 3: 2, 1: 13 }, { 24: 15 });
    expect(singleMoves(pos, 0, 3)).toContainEqual({ from: 3, to: OFF, die: 3 });
  });

  it('a larger die bears off from the highest point only', () => {
    const pos = position({ 4: 1, 2: 1, 1: 13 }, { 24: 15 });
    const moves = singleMoves(pos, 0, 6);
    expect(moves).toEqual([{ from: 4, to: OFF, die: 6 }]);
  });

  it("a larger die can't bear off while a higher point is occupied", () => {
    const pos = position({ 6: 1, 2: 1, 1: 13 }, { 12: 15 });
    const moves = singleMoves(pos, 0, 5);
    expect(moves.some((m) => m.from === 2 && m.to === OFF)).toBe(false);
    expect(moves).toContainEqual({ from: 6, to: 1, die: 5 });
  });

  it('can bear off with one die then move with the other', () => {
    const pos = position({ 6: 1, 1: 14 }, { 24: 15 });
    const plays = legalPlays(pos, 0, [6, 1]);
    expect(moveSets(plays)).toContain('1/0 6/0');
  });
});

describe('step by step', () => {
  it('nextMoves follows the plays and finishes complete', () => {
    const plays = legalPlays(startPosition(), 0, [3, 1]);
    const first = nextMoves(plays, []);
    expect(first.length).toBeGreaterThan(0);
    const m1 = { from: 8, to: 5, die: 3 };
    expect(first).toContainEqual(m1);
    const second = nextMoves(plays, [m1]);
    expect(second).toContainEqual({ from: 6, to: 5, die: 1 });
    expect(isCompletePlay(plays, [m1, { from: 6, to: 5, die: 1 }])).toBe(true);
    expect(isCompletePlay(plays, [m1])).toBe(false);
  });
});

describe('tap destinations', () => {
  const path = (d, to) =>
    d
      .get(to)
      ?.map((m) => `${m.from}/${m.to}`)
      .join(' ');

  it('single dice and the combined total for one checker', () => {
    const plays = legalPlays(startPosition(), 0, [6, 4]);
    const d = destinations(plays, [], 24);
    expect(path(d, 18)).toBe('24/18');
    expect(path(d, 20)).toBe('24/20');
    expect(path(d, 14)).toMatch(/^24\/(18|20) (18|20)\/14$/);
    expect(d.size).toBe(3);
  });

  it('a blocked intermediate point only goes the open way round', () => {
    // Opponent holds my 20 (their 5): 24 can reach 14 only via 18.
    const pos = position({ 24: 1, 6: 14 }, { 5: 2, 1: 13 });
    const d = destinations(legalPlays(pos, 0, [6, 4]), [], 24);
    expect(d.has(20)).toBe(false);
    expect(path(d, 14)).toBe('24/18 18/14');
  });

  it('doubles chain up to four steps, after moves already made', () => {
    const plays = legalPlays(startPosition(), 0, [2, 2]);
    const played = [{ from: 6, to: 4, die: 2 }];
    const d = destinations(plays, played, 13);
    expect([...d.keys()].sort((a, b) => a - b)).toEqual([7, 9, 11]);
    expect(d.get(7)).toHaveLength(3);
  });

  it('a combined move takes the way round that hits, whatever order the dice were rolled in', () => {
    // My checker on 24 moving 9 with 5-4; opponent blots 5 away (my 19 = their 6) or 4 away (my 20 = their 5).
    const route = (blots, dice) => {
      const pos = position({ 24: 1, 6: 14 }, { ...blots, 13: 15 - Object.keys(blots).length });
      return path(destinations(legalPlays(pos, 0, dice), [], 24), 15);
    };
    for (const dice of [
      [5, 4],
      [4, 5],
    ]) {
      expect(route({ 6: 1 }, dice)).toBe('24/19 19/15'); // hits on 19 (the 5 first)
      expect(route({ 5: 1 }, dice)).toBe('24/20 20/15'); // hits on 20 (the 4 first)
      expect(route({ 6: 1, 5: 1 }, dice)).toBe('24/19 19/15'); // both hit one: the bigger die first
    }
    const pos = position({ 24: 1, 6: 14 }, { 6: 1, 13: 14 });
    const moves = destinations(legalPlays(pos, 0, [4, 5]), [], 24).get(15);
    expect(moves[0].hit).toBe(true);
  });

  it('bearing off prefers the exact die', () => {
    const pos = position({ 4: 1, 1: 14 }, { 24: 15 });
    const d = destinations(legalPlays(pos, 0, [6, 4]), [], 4);
    expect(d.get(OFF)).toEqual([{ from: 4, to: OFF, die: 4 }]);
  });
});

describe('results', () => {
  it('single game when the loser has borne some off', () => {
    const pos = position({ [OFF]: 15 }, { [OFF]: 1, 3: 14 });
    expect(gameResult(pos, 0)).toEqual({ kind: 'single', multiplier: 1 });
  });
  it('gammon when the loser has borne none off', () => {
    const pos = position({ [OFF]: 15 }, { 8: 15 });
    expect(gameResult(pos, 0)).toEqual({ kind: 'gammon', multiplier: 2 });
  });
  it("backgammon when the loser is still in the winner's home board", () => {
    const pos = position({ [OFF]: 15 }, { 20: 1, 8: 14 });
    expect(gameResult(pos, 0)).toEqual({ kind: 'backgammon', multiplier: 3 });
  });
  it('backgammon when the loser is on the bar', () => {
    const pos = position({ [OFF]: 15 }, { [BAR]: 1, 8: 14 });
    expect(gameResult(pos, 0).kind).toBe('backgammon');
  });
  it('null while the game goes on', () => {
    expect(gameResult(startPosition(), 0)).toBeNull();
  });
});
