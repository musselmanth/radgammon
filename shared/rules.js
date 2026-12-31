/*
 * Backgammon board rules: the position, legal moves and game results. Pure functions, no I/O.
 * Shared by the client (to show legal moves instantly) and the server (which checks every move).
 *
 * Coordinates: each player's checkers are counted from THEIR OWN point of view, in pos[player], an
 * array of 26 counts. Index 1..24 is the point number as that player sees it (they move from 24
 * down to 1, and their home board is 1..6). Index 25 is the bar, index 0 is borne off.
 * The opponent's checkers on my point i are pos[opp][25 - i].
 * For drawing, player 0's point i is board point i; player 1's point i is board point 25 - i.
 */

export const BAR = 25;
export const OFF = 0;
export const CHECKERS = 15;

/** The other player. */
export const other = (p) => 1 - p;

/** Starting position for one player, from their own point of view. */
function startSide() {
  const side = new Array(26).fill(0);
  side[24] = 2;
  side[13] = 5;
  side[8] = 3;
  side[6] = 5;
  return side;
}

/** The starting position for both players. */
export function startPosition() {
  return [startSide(), startSide()];
}

/** A copy of a position. */
export const clonePos = (pos) => [pos[0].slice(), pos[1].slice()];

/** Pip count: how far a player's checkers have to travel to bear off (the bar counts as 25). */
export function pipCount(pos, p) {
  let n = 0;
  for (let i = 1; i <= 25; i++) n += i * pos[p][i];
  return n;
}

/** Whether every checker the player still has on the board is in their home board (points 1..6). */
export function allHome(pos, p) {
  const me = pos[p];
  for (let i = 7; i <= 25; i++) if (me[i]) return false;
  return true;
}

/** Whether point `to` (1..24, mover's view) is open: fewer than two opposing checkers. */
function isOpen(pos, p, to) {
  return pos[other(p)][25 - to] < 2;
}

/**
 * Every single move player p can make with one die value, from the given position.
 * Each move is { from, to, die }, in p's own point numbers (from 25 = bar, to 0 = off).
 */
export function singleMoves(pos, p, die) {
  const me = pos[p];
  const moves = [];
  if (me[BAR] > 0) {
    const to = BAR - die;
    if (isOpen(pos, p, to)) moves.push({ from: BAR, to, die });
    return moves; // checkers on the bar must enter before anything else moves
  }
  const home = allHome(pos, p);
  for (let from = 24; from >= 1; from--) {
    if (!me[from]) continue;
    const to = from - die;
    if (to >= 1) {
      if (isOpen(pos, p, to)) moves.push({ from, to, die });
    } else if (home) {
      if (to === 0) {
        moves.push({ from, to: OFF, die });
      } else {
        // A die larger than needed may bear off only the checker on the highest occupied point.
        let higher = false;
        for (let i = from + 1; i <= 6; i++) if (me[i]) higher = true;
        if (!higher) moves.push({ from, to: OFF, die });
      }
    }
  }
  return moves;
}

/**
 * Apply one move to a position, in place. Returns true when it hit an opposing blot.
 * Doesn't check legality; callers only apply moves from singleMoves / legalPlays.
 */
export function applyMove(pos, p, move) {
  const me = pos[p];
  const opp = pos[other(p)];
  me[move.from]--;
  me[move.to]++;
  if (move.to >= 1 && move.to <= 24 && opp[25 - move.to] === 1) {
    opp[25 - move.to] = 0;
    opp[BAR]++;
    return true;
  }
  return false;
}

/** The dice a roll gives to play: four of a kind for doubles, otherwise both. */
export function diceToPlay(dice) {
  return dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : [dice[0], dice[1]];
}

/**
 * Every legal full play for a roll: lists of moves, in every order they can be made. Follows the
 * rules for using the dice: play as many dice as possible; if only one die of a non-double can be
 * played, it must be the larger one when that one can be played. A roll with no legal moves gives
 * [[]] (one empty play). Each move gets `hit: true` when it hits a blot.
 */
export function legalPlays(pos, p, dice) {
  const plays = [];
  const walk = (cur, remaining, seq) => {
    let moved = false;
    const tried = new Set();
    for (let k = 0; k < remaining.length; k++) {
      const die = remaining[k];
      if (tried.has(die)) continue; // the same value twice (doubles) gives the same moves
      tried.add(die);
      const rest = remaining.slice(0, k).concat(remaining.slice(k + 1));
      for (const m of singleMoves(cur, p, die)) {
        moved = true;
        const next = clonePos(cur);
        const hit = applyMove(next, p, m);
        walk(next, rest, seq.concat([hit ? { ...m, hit: true } : m]));
      }
    }
    if (!moved) plays.push(seq);
  };
  walk(pos, diceToPlay(dice), []);

  const max = Math.max(...plays.map((s) => s.length));
  let best = plays.filter((s) => s.length === max);
  if (max === 1 && dice[0] !== dice[1]) {
    const big = Math.max(dice[0], dice[1]);
    if (best.some((s) => s[0].die === big)) best = best.filter((s) => s[0].die === big);
  }
  return best;
}

/** Whether two moves are the same move (same checker path with the same die). */
export const sameMove = (a, b) => a.from === b.from && a.to === b.to && a.die === b.die;

/** The legal plays that start with the moves already played this turn. */
export function playsAfter(plays, played) {
  return plays.filter((s) => played.every((m, i) => s[i] && sameMove(s[i], m)));
}

/**
 * The legal next single moves, given the plays for the roll and the moves already made this turn.
 * Empty once the turn is complete.
 */
export function nextMoves(plays, played) {
  const out = [];
  for (const s of playsAfter(plays, played)) {
    const m = s[played.length];
    if (m && !out.some((o) => sameMove(o, m))) out.push(m);
  }
  return out;
}

/**
 * Whether player p could move with any roll at all. A die value with a legal move makes every
 * roll containing it playable, so it's enough to look at the six values; false means p is shut
 * out (on the bar against a closed board): no roll would let them move.
 */
export function canMoveAtAll(pos, p) {
  for (let d = 1; d <= 6; d++) if (singleMoves(pos, p, d).length) return true;
  return false;
}

/**
 * When every legal way to finish the turn (after the moves already `played`, from position `pos`)
 * ends in the same position, the moves left of one of them: the rest of the turn is forced, so
 * the choice doesn't matter. Otherwise null.
 */
export function forcedRest(pos, p, plays, played) {
  const options = playsAfter(plays, played);
  if (!options.length) return null;
  let key = null;
  for (const s of options) {
    const after = clonePos(pos);
    for (const m of s.slice(played.length)) applyMove(after, p, m);
    const k = after[0].join() + '|' + after[1].join();
    if (key === null) key = k;
    else if (k !== key) return null;
  }
  return options[0].slice(played.length);
}

/** Whether the moves played make a complete legal play (the turn can be confirmed). */
export function isCompletePlay(plays, played) {
  return plays.some((s) => s.length === played.length && s.every((m, i) => sameMove(m, played[i])));
}

/**
 * The result once `winner` has borne off all 15: 1 for a single game, 2 for a gammon (the loser
 * hasn't borne any off), 3 for a backgammon (gammon, and the loser still has a checker on the bar
 * or in the winner's home board). Returns null while the game is still going.
 */
export function gameResult(pos, winner) {
  if (pos[winner][OFF] < CHECKERS) return null;
  return standing(pos, winner);
}

/**
 * How the game would score if `winner` won it with the board as it is now (whether or not they've
 * borne off): single, gammon or backgammon, by where the loser's checkers are. Used for a player
 * who forfeits by running out of time.
 */
export function standing(pos, winner) {
  const loser = pos[other(winner)];
  if (loser[OFF] > 0) return { kind: 'single', multiplier: 1 };
  // The winner's home board (their points 1..6) is the loser's points 19..24.
  let stuck = loser[BAR] > 0;
  for (let i = 19; i <= 24; i++) if (loser[i]) stuck = true;
  return stuck ? { kind: 'backgammon', multiplier: 3 } : { kind: 'gammon', multiplier: 2 };
}

/**
 * The most `winner` could still win from this position: 1 once the loser has borne a checker off
 * (no gammon); 2 when they can't be backgammoned any more (the race is on and none of theirs is on
 * the bar or in the winner's home board); else 3.
 */
export function mostToWin(pos, winner) {
  const mine = pos[winner];
  const theirs = pos[other(winner)];
  if (theirs[OFF] > 0) return 1;
  const back = (side) => {
    for (let i = BAR; i >= 1; i--) if (side[i] > 0) return i;
    return 0;
  };
  const contact = back(mine) + back(theirs) > 25; // someone still has to get past the other
  if (contact || theirs[BAR] > 0 || theirs.slice(19, 25).some((n) => n > 0)) return 3;
  return 2;
}

/** The board point (1..24, player 0's numbering) for player p's own point i. */
export const boardPoint = (p, i) => (p === 0 ? i : 25 - i);

/**
 * Whether move path a is a better way to reach a spot than b: fewer moves; then hitting (when one
 * way round hits a blot and the other doesn't, players mean to hit; to go round without hitting
 * they move one die at a time); then smaller dice (bearing off with the exact die); then the
 * bigger die first. Never depends on the order the dice were rolled in.
 */
function betterPath(a, b) {
  if (a.length !== b.length) return a.length < b.length;
  const hits = (p) => p.filter((m) => m.hit).length;
  if (hits(a) !== hits(b)) return hits(a) > hits(b);
  const sum = (p) => p.reduce((n, m) => n + m.die, 0);
  if (sum(a) !== sum(b)) return sum(a) < sum(b);
  return a[0].die > b[0].die;
}

/**
 * Where the checker on point `from` can go next, for tap-to-move: a Map from destination (1..24,
 * or 0 = off) to the list of moves that gets it there. One move for a single die; several when the
 * same checker carries on with the next dice (the combined total). When there's more than one way,
 * picks by betterPath: fewest moves, then hitting, then smallest dice, then the bigger die first.
 */
export function destinations(plays, played, from) {
  const out = new Map();
  for (const s of playsAfter(plays, played)) {
    let at = from;
    const path = [];
    for (let j = played.length; j < s.length && s[j].from === at; j++) {
      path.push(s[j]);
      at = s[j].to;
      const prev = out.get(at);
      if (!prev || betterPath(path, prev)) out.set(at, path.slice());
      if (at === OFF) break;
    }
  }
  return out;
}
