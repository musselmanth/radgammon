/*
 * Scoring across games in a session. Three modes, chosen when the session is created:
 *   'tally'  open-ended running points total: each game scores cube value x 1 / 2 / 3
 *   'match'  first to `matchLength` points wins the match, then a new match starts; with
 *            `crawford` on, the game right after someone reaches matchLength - 1 has no cube.
 *            A match to 1 is a single game.
 *   'money'  a money game: both start with `bankroll` virtual dollars and each game moves its points
 *            x `stake` from the loser to the winner (never more than the loser has left). When
 *            someone runs out, the other has won (counted like a match); the rematch starts both afresh.
 *            Nothing carries over to another session.
 * Pure functions on plain JSON, like game.js.
 */

// Match lengths offered: short ones for quick casual play (3, 5), 7 to 11 as at club tournaments and
// online, and the long matches of big tournaments (up to 25, a world championship final), where
// the doubling cube matters most.
// (1 is a single game, offered as its own choice.)
export const MATCH_LENGTHS = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 25];
export const DEFAULT_MATCH = 7;

/** A new series (options as from protocol.js cleanOptions). */
export function newSeries({
  mode = 'tally',
  matchLength = DEFAULT_MATCH,
  crawford = true,
  stake,
  bankroll,
} = {}) {
  if (!['tally', 'match', 'money'].includes(mode)) throw new Error('Bad mode');
  if (mode === 'match' && !MATCH_LENGTHS.includes(matchLength)) throw new Error('Bad match length');
  return {
    mode,
    matchLength: mode === 'match' ? matchLength : null,
    crawford: mode === 'match' && crawford,
    points: [0, 0], // points this match (match mode) or overall (tally and money)
    ...(mode === 'money' ? { stake, bankroll, balance: [bankroll, bankroll] } : {}), // money left
    gamesWon: [0, 0], // games won, all time in this session
    matchesWon: [0, 0], // match mode; in money, times a player took all the other's money
    crawfordDone: false, // whether this match's Crawford game has been played
    nextIsCrawford: false,
    history: [], // finished games: { winner, kind, cube, points, at } (+ amount: money won)
    matches: [], // finished matches: { winner, score: [p0, p1], at } (money: the balances)
  };
}

/**
 * Record a finished game's result (from game.js). Returns { series, matchWinner }: matchWinner is
 * the player who just won the match (or cleaned out the other in money), otherwise null. A won
 * match keeps its final points or balances on show; changeFormat (the rematch) resets them.
 */
export function recordGame(series, result, at = Date.now()) {
  const s = structuredClone(series);
  const w = result.winner;
  s.gamesWon[w]++;
  const entry = { winner: w, kind: result.kind, cube: result.cube, points: result.points, at };
  s.history.push(entry);
  s.points[w] += result.points;
  let matchWinner = null;
  if (s.mode === 'money') {
    const l = 1 - w;
    entry.amount = moneyFor(s, w, result.points);
    s.balance[w] += entry.amount;
    s.balance[l] -= entry.amount;
    if (s.balance[l] === 0) {
      matchWinner = w;
      s.matchesWon[w]++;
      s.matches = [...s.matches, { winner: w, score: s.balance.slice(), at }];
      // The balances stay as they ended (the winner sees the other at $0) until the rematch's
      // changeFormat starts both afresh.
    }
  }
  if (s.mode === 'match') {
    if (s.nextIsCrawford) {
      s.nextIsCrawford = false;
      s.crawfordDone = true;
    }
    if (s.points[w] >= s.matchLength) {
      matchWinner = w;
      s.matchesWon[w]++;
      s.matches = [...(s.matches ?? []), { winner: w, score: s.points.slice(), at }]; // older sessions lack it
      // The final score stays up until the rematch's changeFormat resets it.
    } else if (s.crawford && !s.crawfordDone && s.points[w] === s.matchLength - 1) {
      s.nextIsCrawford = true;
    }
  }
  return { series: s, matchWinner };
}

/**
 * The series with a new format for the next match (a rematch; options as for newSeries). Starts
 * fresh match points (and bankrolls); games and matches won so far, and the history, are kept.
 */
export function changeFormat(series, options) {
  const fresh = newSeries(options);
  const { stake, bankroll, balance, ...rest } = structuredClone(series);
  return {
    ...rest,
    mode: fresh.mode,
    matchLength: fresh.matchLength,
    crawford: fresh.crawford,
    ...(fresh.mode === 'money'
      ? { stake: fresh.stake, bankroll: fresh.bankroll, balance: fresh.balance }
      : {}),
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

/** The money player p gets for winning `points` in a money game: never more than the other has left. */
export const moneyFor = (series, p, points) => Math.min(points * series.stake, series.balance[1 - p]);

/** Whether winning `points` now gives player p the whole match, or all the other's money. */
export function winsItAll(series, p, points) {
  if (series.mode === 'match') return series.points[p] + points >= series.matchLength;
  if (series.mode === 'money') return points * series.stake >= series.balance[1 - p];
  return false;
}

/** Money in words: "$1,250". */
export const dollars = (n) => `$${n.toLocaleString('en-US')}`;

/** Player p's score as shown: their bankroll in a money game, or their points. */
export const scoreText = (series, p) =>
  series.mode === 'money' ? dollars(series.balance[p]) : String(series.points[p]);

/**
 * The highest the cube may go in the next game: in a money game, once it puts all the poorer
 * player's money on the line (nobody can lose more than they have, so doubling further changes
 * nothing). Otherwise the game's own limit (null).
 */
export function cubeLimit(series) {
  if (series.mode !== 'money') return null;
  const least = Math.min(...series.balance);
  let v = 1;
  while (v * series.stake < least && v < 64) v *= 2;
  return v;
}
