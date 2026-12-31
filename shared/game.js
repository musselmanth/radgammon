/*
 * One game of backgammon as a state machine: the opening roll, turns, the doubling cube (with the
 * money-play rules Jacoby and beavers, as options), resigning, and the automatic play used when a
 * turn timer runs out (and the forfeit after too many). Pure functions on plain JSON objects, so
 * the server can store a game and send it to both clients as-is.
 *
 * Phases:
 *   'opening'  each player rolls one die; the higher roll moves first using both dice (ties re-roll)
 *   'start'    the player on turn may double, then rolls
 *   'doubled'  the other player must take or drop the offered double (or beaver it)
 *   'moving'   the player on turn moves checkers (with undo), then confirms
 *   'over'     someone won; `result` says how
 *
 * apply() never changes the game it's given: it returns { game, events } for a legal action and
 * throws a RuleError otherwise. Randomness comes in as `rng` (returns a number in [0, 1)), so the
 * server can use crypto and tests can use fixed dice.
 */
import {
  startPosition,
  clonePos,
  applyMove,
  legalPlays,
  nextMoves,
  isCompletePlay,
  playsAfter,
  forcedRest,
  canMoveAtAll,
  sameMove,
  gameResult,
  standing,
  mostToWin,
  other,
  CHECKERS,
  OFF,
} from './rules.js';

export const MAX_CUBE = 64;

export class RuleError extends Error {}

const fail = (msg) => {
  throw new RuleError(msg);
};

/** One die roll, 1..6. */
export const rollDie = (rng) => 1 + Math.floor(rng() * 6);

/**
 * A new game. `crawford` true turns the doubling cube off for this game (the Crawford game); `cube`
 * false means there's no cube at all. `maxCube`: the highest the cube may go (money games: see
 * series.js cubeLimit). `jacoby`: gammons and backgammons count as single games until the cube
 * has been turned. `beaver`: a player who is doubled may redouble straight away, keeping the cube.
 */
export function newGame({
  crawford = false,
  cube = true,
  maxCube = MAX_CUBE,
  jacoby = false,
  beaver = false,
} = {}) {
  return {
    phase: 'opening',
    pos: startPosition(),
    turn: null, // whose turn it is (0 or 1), null during the opening roll
    opening: [null, null], // each player's opening die
    dice: null, // the dice being played this turn, e.g. [6, 4]
    turnStart: null, // the position when the turn's moves began, for undo
    plays: null, // every legal full play for this roll (see rules.legalPlays)
    played: [], // the moves made so far this turn
    auto: [], // for each move in played: whether the game made it (forced) rather than the player
    cube: { value: 1, owner: null }, // owner null = in the middle, either player may double
    crawford,
    noCube: !cube,
    maxCube: Math.min(maxCube ?? MAX_CUBE, MAX_CUBE),
    jacoby,
    beaver,
    resign: null, // a pending resignation offer: { from, level } (level 1, 2 or 3)
    result: null, // when over: { winner, kind, multiplier, cube, points }
    firstTurn: false, // the first turn, played with the two opening dice (one from each player)
    openingTie: null, // after an opening tie: the tied dice, until the players roll again
  };
}

/** Whether player p may offer a double right now. */
export function canDouble(g, p) {
  return (
    g.phase === 'start' &&
    g.turn === p &&
    !g.crawford &&
    !g.noCube &&
    !g.resign &&
    g.cube.value * 2 <= (g.maxCube ?? MAX_CUBE) &&
    (g.cube.owner === null || g.cube.owner === p)
  );
}

/** Whether player p, just doubled, may beaver: redouble straight away, keeping the cube. */
export function canBeaver(g, p) {
  return g.phase === 'doubled' && g.turn !== p && !!g.beaver && g.cube.value * 4 <= (g.maxCube ?? MAX_CUBE);
}

/**
 * What a game result of `multiplier` (1 single, 2 gammon, 3 backgammon) is worth in points now:
 * times the cube, and with Jacoby only a single while the cube hasn't been turned.
 */
export const worth = (g, multiplier) => (g.jacoby && g.cube.value === 1 ? 1 : multiplier) * g.cube.value;

/**
 * Whether a resignation at `level` already gives `winner` the most this game could still bring them
 * (they can't force more by doubling: the other player would just drop). Moves the winner could
 * still take back don't count.
 */
export function resignSettles(g, winner, level) {
  const pos = g.phase === 'moving' && g.turn === winner ? g.turnStart : g.pos;
  return worth(g, level) >= worth(g, mostToWin(pos, winner));
}

/**
 * How big a finished game's win was: 'single', 'gammon' or 'backgammon', also when it was resigned
 * or forfeited as one (a dropped double is a single).
 */
export function winSize(result) {
  const kind = result.resignedAs ?? result.forfeitAs ?? result.kind;
  return kind === 'gammon' || kind === 'backgammon' ? kind : 'single';
}

/** The legal next single moves for the player on turn (empty outside the moving phase). */
export function legalNext(g) {
  return g.phase === 'moving' ? nextMoves(g.plays, g.played) : [];
}

/** Whether the player has a move of their own to take back (forced moves aren't theirs to undo). */
export function canUndo(g) {
  return g.phase === 'moving' && g.played.some((_, i) => !g.auto?.[i]);
}

/** Whether the turn can be confirmed: the moves made are a complete legal play. */
export function canConfirm(g) {
  return g.phase === 'moving' && isCompletePlay(g.plays, g.played);
}

/** Start the moving phase for `p` with the given dice. */
function beginMoving(g, p, dice) {
  g.phase = 'moving';
  g.turn = p;
  g.dice = dice;
  g.turnStart = clonePos(g.pos);
  g.plays = legalPlays(g.pos, p, dice);
  g.played = [];
  g.auto = [];
}

/**
 * Make the moves the player has no real choice about (in place), as 'move' events marked forced:
 * the rest of the turn when every way to play it ends in the same position (including bearing
 * off), else the next move when it's the only one. Stops when there's a choice or the game is won.
 */
function playForced(g, p, events) {
  while (g.phase === 'moving') {
    const rest = forcedRest(g.pos, p, g.plays, g.played);
    const only = nextMoves(g.plays, g.played);
    const moves = rest ?? (only.length === 1 ? only : null);
    if (!moves?.length) return;
    for (const m of moves) {
      applyMove(g.pos, p, m);
      g.played.push(m);
      (g.auto ??= []).push(true);
      events.push({ type: 'move', player: p, move: m, forced: true });
      const res = gameResult(g.pos, p);
      if (res) {
        finish(g, p, res.kind, res.multiplier);
        events.push({ type: 'win', player: p, result: g.result });
        return;
      }
    }
    if (rest) return;
  }
}

/**
 * End the game with `winner` winning `multiplier` times the cube (see worth; `jacoby` in the result
 * when that made a gammon or backgammon count as a single).
 */
function finish(g, winner, kind, multiplier) {
  g.phase = 'over';
  g.resign = null;
  const points = worth(g, multiplier);
  g.result = { winner, kind, multiplier, cube: g.cube.value, points };
  if (points < multiplier * g.cube.value) g.result.jacoby = true;
}

/**
 * Apply an action by player p. Actions:
 *   { type: 'roll' }                    opening die, or the turn's dice
 *   { type: 'double' } / 'take' / 'drop' / 'beaver'
 *   { type: 'move', from, to, die }     one checker move (player's own point numbers)
 *   { type: 'undo' }                    take back the last move this turn
 *   { type: 'confirm' }                 end the turn
 *   { type: 'resign', level }           offer to resign a single (1), gammon (2) or backgammon (3)
 *   { type: 'accept-resign' } / 'reject-resign'
 * Returns { game, events }; events are short records for sounds and animations. Moves the player
 * has no choice about are made for them (playForced) unless `forced` is false (the client applying
 * its own move before the server answers, or replaying the server's events one by one).
 */
export function apply(game, p, action, rng = Math.random, { forced = true } = {}) {
  const g = structuredClone(game);
  const events = [];
  if (p !== 0 && p !== 1) fail('Not a player');
  if (g.phase === 'over') fail('The game is over');

  switch (action.type) {
    case 'roll': {
      if (g.phase === 'opening') {
        if (g.opening[p] !== null) fail('Already rolled');
        g.opening[p] = rollDie(rng);
        events.push({ type: 'opening-roll', player: p, die: g.opening[p] });
        const [a, b] = g.opening;
        if (a !== null && b !== null) {
          if (a === b) {
            g.openingTie = [a, b]; // shown until each player rolls again
            g.opening = [null, null];
            events.push({ type: 'opening-tie' });
          } else {
            const first = a > b ? 0 : 1;
            beginMoving(g, first, [g.opening[first], g.opening[other(first)]]);
            g.firstTurn = true;
            g.openingTie = null;
            events.push({ type: 'first-turn', player: first, dice: g.dice });
            if (forced) playForced(g, first, events);
          }
        }
        break;
      }
      if (g.phase !== 'start' || g.turn !== p) fail('Not your roll');
      if (g.resign) fail('Answer the resignation first');
      beginMoving(g, p, [rollDie(rng), rollDie(rng)]);
      events.push({ type: 'roll', player: p, dice: g.dice });
      if (forced) playForced(g, p, events);
      break;
    }

    case 'double': {
      if (!canDouble(g, p)) fail("You can't double now");
      g.phase = 'doubled';
      events.push({ type: 'double', player: p, value: g.cube.value * 2 });
      break;
    }

    case 'take': {
      if (g.phase !== 'doubled' || g.turn === p) fail('No double to take');
      g.cube = { value: g.cube.value * 2, owner: p };
      g.phase = 'start';
      events.push({ type: 'take', player: p, value: g.cube.value });
      break;
    }

    case 'beaver': {
      if (!canBeaver(g, p)) fail("You can't beaver now");
      g.cube = { value: g.cube.value * 4, owner: p };
      g.phase = 'start';
      events.push({ type: 'beaver', player: p, value: g.cube.value });
      break;
    }

    case 'drop': {
      if (g.phase !== 'doubled' || g.turn === p) fail('No double to drop');
      finish(g, g.turn, 'drop', 1);
      events.push({ type: 'drop', player: p });
      break;
    }

    case 'move': {
      if (g.phase !== 'moving' || g.turn !== p) fail('Not your move');
      const move = nextMoves(g.plays, g.played).find((m) => sameMove(m, action));
      if (!move) fail('Illegal move');
      applyMove(g.pos, p, move);
      g.played.push(move);
      (g.auto ??= []).push(false);
      events.push({ type: 'move', player: p, move });
      const res = gameResult(g.pos, p);
      if (res) {
        finish(g, p, res.kind, res.multiplier);
        events.push({ type: 'win', player: p, result: g.result });
      } else if (forced) playForced(g, p, events);
      break;
    }

    case 'undo': {
      if (g.phase !== 'moving' || g.turn !== p) fail('Not your move');
      if (!canUndo(g)) fail('Nothing to undo');
      // Take back the player's last own move, with the forced moves the game made after it.
      g.auto ??= g.played.map(() => false);
      let mine = false;
      while (!mine) {
        mine = !g.auto.pop();
        events.push({ type: 'undo', player: p, move: g.played.pop() });
      }
      g.pos = clonePos(g.turnStart);
      for (const m of g.played) applyMove(g.pos, p, m);
      break;
    }

    case 'confirm': {
      if (g.phase !== 'moving' || g.turn !== p) fail('Not your move');
      if (!isCompletePlay(g.plays, g.played)) fail('Use all the dice you can first');
      endTurn(g);
      events.push({ type: 'turn', player: g.turn });
      // Shut out (on the bar against a closed board): no roll would let them move, so the turn
      // comes straight back. (Not when both are: then rolls pass one by one.)
      if (!canMoveAtAll(g.pos, g.turn) && canMoveAtAll(g.pos, p)) {
        events.push({ type: 'skip', player: g.turn });
        g.turn = p;
        events.push({ type: 'turn', player: p });
      }
      break;
    }

    case 'resign': {
      const level = action.level;
      if (![1, 2, 3].includes(level)) fail('Bad resignation');
      if (g.phase === 'doubled') fail('Answer the double first');
      g.resign = { from: p, level };
      events.push({ type: 'resign-offer', player: p, level });
      break;
    }

    case 'accept-resign': {
      if (!g.resign || g.resign.from === p) fail('No resignation to accept');
      const kinds = { 1: 'single', 2: 'gammon', 3: 'backgammon' };
      const { level } = g.resign;
      finish(g, p, 'resign', level);
      g.result.resignedAs = kinds[level];
      events.push({ type: 'resign-accepted', player: p, result: g.result });
      break;
    }

    case 'reject-resign': {
      if (!g.resign || g.resign.from === p) fail('No resignation to reject');
      g.resign = null;
      events.push({ type: 'resign-rejected', player: p });
      break;
    }

    default:
      fail('Unknown action');
  }
  return { game: g, events };
}

/** Pass the turn to the other player. */
function endTurn(g) {
  g.firstTurn = false;
  g.turn = other(g.turn);
  g.phase = 'start';
  g.dice = null;
  g.turnStart = null;
  g.plays = null;
  g.played = [];
  g.auto = [];
}

/**
 * What happens when the turn timer runs out on player p: roll if they haven't, finish their moves
 * with a random legal play (keeping the moves they already made), and confirm. A pending double
 * counts as taken; a pending resignation offer to p counts as rejected. Returns { game, events }.
 */
export function timeout(game, p, rng = Math.random) {
  let g = game;
  const events = [];
  const step = (action) => {
    const r = apply(g, p, action, rng);
    g = r.game;
    events.push(...r.events);
  };
  if (g.phase === 'over') return { game: g, events };
  if (g.resign && g.resign.from !== p) step({ type: 'reject-resign' });
  if (g.resign) return { game: g, events }; // p is waiting on the opponent's answer, not on the clock
  if (g.phase === 'opening') {
    if (g.opening[p] === null) step({ type: 'roll' });
    return { game: g, events };
  }
  if (g.phase === 'doubled') {
    if (g.turn !== p) step({ type: 'take' });
    return { game: g, events };
  }
  if (g.turn !== p) return { game: g, events };
  if (g.phase === 'start') step({ type: 'roll' });
  // One move at a time, each from a random legal play: the game may finish the turn itself once
  // the rest is forced.
  while (g.phase === 'moving' && !isCompletePlay(g.plays, g.played)) {
    const options = playsAfter(g.plays, g.played);
    const pick = options[Math.floor(rng() * options.length)];
    step({ type: 'move', ...pick[g.played.length] });
  }
  if (g.phase === 'moving') step({ type: 'confirm' });
  return { game: g, events };
}

/**
 * Player p forfeits the game (their timer ran out too many times in a row): the opponent wins
 * what the board shows right now (see rules.standing), at most a gammon, times the cube. A
 * pending double isn't counted. Returns { game, events }.
 */
export function forfeit(game, p) {
  const g = structuredClone(game);
  if (g.phase === 'over') return { game: g, events: [] };
  const winner = other(p);
  const s = standing(g.pos, winner);
  const { kind, multiplier } = s.kind === 'backgammon' ? { kind: 'gammon', multiplier: 2 } : s;
  finish(g, winner, 'forfeit', multiplier);
  g.result.forfeitAs = kind;
  return { game: g, events: [{ type: 'forfeit', player: p, result: g.result }] };
}

/** Checkers borne off by player p. */
export const borneOff = (g, p) => g.pos[p][OFF];
export { CHECKERS };
