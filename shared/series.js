/*
 * Scoring across games in a session. Two modes, chosen when the session is created:
 *   'tally'  open-ended running points total: each game scores cube value x 1 / 2 / 3
 *   'match'  first to `matchLength` points wins the match, then a new match starts; with
 *            `crawford` on, the game right after someone reaches matchLength - 1 has no cube
 * Pure functions on plain JSON, like game.js.
 */

export const MATCH_LENGTHS = [3, 5, 7, 9, 11];

/** A new series. */
export function newSeries({ mode = 'tally', matchLength = 5, crawford = true } = {}) {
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
      s.points = [0, 0];
      s.crawfordDone = false;
    } else if (s.crawford && !s.crawfordDone && s.points[w] === s.matchLength - 1) {
      s.nextIsCrawford = true;
    }
  }
  return { series: s, matchWinner };
}
