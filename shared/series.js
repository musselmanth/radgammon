/*
 * Scoring across games in a session. Two modes, chosen when the session is created:
 *   'tally'  open-ended running points total: each game scores cube value x 1 / 2 / 3
 *   'match'  first to `matchLength` points wins the match, then a new match starts; with
 *            `crawford` on, the game right after someone reaches matchLength - 1 has no cube
 * Pure functions on plain JSON, like game.js.
 */

// Match lengths offered: short ones for quick casual play (3, 5), 7 to 11 as at club tournaments and
// online, and the long matches of big tournaments (up to 25, a world championship final), where
// the doubling cube matters most.
export const MATCH_LENGTHS = [3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 25];
export const DEFAULT_MATCH = 7;

/** A new series. */
export function newSeries({ mode = 'tally', matchLength = DEFAULT_MATCH, crawford = true } = {}) {
  if (mode !== 'tally' && mode !== 'match') throw new Error('Bad mode');
  if (mode === 'match' && !MATCH_LENGTHS.includes(matchLength)) throw new Error('Bad match length');
  return {
    mode,
    matchLength: mode === 'match' ? matchLength : null,
    crawford: mode === 'match' && crawford,
    points: [0, 0], // points this match (match mode) or overall (tally mode)
    gamesWon: [0, 0], // games won, all time in this session
    matchesWon: [0, 0], // match mode only
    crawfordDone: false, // whether this match's Crawford game has been played
    nextIsCrawford: false,
    history: [], // finished games: { winner, kind, cube, points, at }
    matches: [], // finished matches (match mode): { winner, score: [p0, p1], at }
  };
}

/**
 * Record a finished game's result (from game.js). Returns { series, matchWinner }: matchWinner is
 * the player who just won the match (match mode), otherwise null.
 */
export function recordGame(series, result, at = Date.now()) {
  const s = structuredClone(series);
  const w = result.winner;
  s.gamesWon[w]++;
  s.history.push({ winner: w, kind: result.kind, cube: result.cube, points: result.points, at });
  s.points[w] += result.points;
  let matchWinner = null;
  if (s.mode === 'match') {
    if (s.nextIsCrawford) {
      s.nextIsCrawford = false;
      s.crawfordDone = true;
    }
    if (s.points[w] >= s.matchLength) {
      matchWinner = w;
      s.matchesWon[w]++;
      s.matches = [...(s.matches ?? []), { winner: w, score: s.points.slice(), at }]; // older sessions lack it
      s.points = [0, 0];
      s.crawfordDone = false;
    } else if (s.crawford && !s.crawfordDone && s.points[w] === s.matchLength - 1) {
      s.nextIsCrawford = true;
    }
  }
  return { series: s, matchWinner };
}

/**
 * The series with a new format for the next match (a rematch): mode, match length and Crawford.
 * Starts fresh match points; games and matches won so far, and the history, are kept.
 */
export function changeFormat(series, { mode, matchLength, crawford }) {
  const fresh = newSeries({ mode, matchLength, crawford });
  return {
    ...structuredClone(series),
    mode: fresh.mode,
    matchLength: fresh.matchLength,
    crawford: fresh.crawford,
    points: [0, 0],
    crawfordDone: false,
    nextIsCrawford: false,
  };
}

/** The current winning streak: { player, count } for whoever won the last games in a row, or null. */
export function streak(series) {
  const h = series.history;
  if (!h.length) return null;
  const player = h[h.length - 1].winner;
  let count = 0;
  for (let i = h.length - 1; i >= 0 && h[i].winner === player; i--) count++;
  return { player, count };
}
