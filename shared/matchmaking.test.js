// Tests for matchmaking with strangers (shared/matchmaking.js).
import { describe, it, expect } from 'vitest';
import { cleanSeek, agreedOptions, findPartner, presenceCounts, seekText } from './matchmaking.js';

describe('matchmaking', () => {
  it('keeps only known choices, and needs at least one of each', () => {
    expect(cleanSeek({ formats: ['tally', 7, 4, '5'], timers: [60, 45] })).toEqual({
      formats: ['tally', 5, 7],
      timers: [60],
    });
    expect(cleanSeek({ formats: [7], timers: [] })).toBe(null);
    expect(cleanSeek(null)).toBe(null);
  });

  it('pairs only players who share a format and a timer', () => {
    expect(agreedOptions({ formats: [5], timers: [60] }, { formats: [7], timers: [60] })).toBe(null);
    expect(agreedOptions({ formats: [5], timers: [30] }, { formats: [5], timers: [60] })).toBe(null);
  });

  it('plays the longest format and timer both chose', () => {
    expect(
      agreedOptions({ formats: [3, 5, 9], timers: [30, 60] }, { formats: [5, 9, 11], timers: [60, 120] }),
    ).toEqual({ mode: 'match', matchLength: 9, crawford: true, cube: true, timer: 60 });
    // No limit is longest: a points tally beats any match, no timer beats any timer.
    expect(
      agreedOptions(
        { formats: ['tally', 25], timers: [0, 120] },
        { formats: ['tally', 25], timers: [0, 120] },
      ),
    ).toEqual({
      mode: 'tally',
      cube: true,
      timer: 0,
    });
    // A money game beats even a points tally; it's always the one table.
    expect(
      agreedOptions(
        { formats: ['money', 'tally'], timers: [0] },
        { formats: ['tally', 'money'], timers: [0] },
      ),
    ).toEqual({
      mode: 'money',
      stake: 10,
      bankroll: 500,
      jacoby: true,
      beaver: true,
      cube: true,
      timer: 0,
    });
    // A single game has no cube.
    expect(agreedOptions({ formats: [1, 5], timers: [0] }, { formats: [1], timers: [0] })).toMatchObject({
      matchLength: 1,
      cube: false,
      crawford: false,
    });
    expect(seekText({ formats: ['money', 1, 5, 7], timers: [0] })).toBe(
      'a money game or a single game or a match to 5 or 7 · no timer',
    );
  });

  it('pairs a newcomer with whoever has waited longest among those who fit, never themselves', () => {
    const seek = (formats, timers) => ({ formats, timers });
    const waiting = [
      { id: 'a', seek: seek([7], [60]), since: 3 },
      { id: 'b', seek: seek([5], [60]), since: 1 }, // waited longest, but no shared format
      { id: 'c', seek: seek([7, 9], [60]), since: 2 },
      { id: 'me', seek: seek([7], [60]), since: 0 }, // another tab of the newcomer's
    ];
    expect(findPartner(waiting, { id: 'me', seek: seek([7], [60]) }).id).toBe('c');
    expect(findPartner(waiting, { id: 'me', seek: seek([3], [60]) })).toBe(null);
  });

  it('counts browsers, not tabs', () => {
    expect(
      presenceCounts([
        { id: 'a', status: 'playing' },
        { id: 'a', status: 'home' },
        { id: 'b', status: 'computer', seeking: true },
        { id: 'c', status: 'home' },
        { id: null, status: 'home' },
      ]),
    ).toEqual({ online: 3, inGame: 1, looking: 1 });
  });

  it('describes a seek in words', () => {
    expect(seekText({ formats: ['tally', 5, 7], timers: [0, 60] })).toBe(
      'a points tally or a match to 5 or 7 · no timer or 1 min',
    );
  });
});
