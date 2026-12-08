// What the computer does next in a session: a pure function of the session (worker/sessionState.js)
// and a "brain" that makes the decisions (engine.js, possibly in a Web Worker, so its answers may
// be promises). local.js carries the steps out with human-like pauses; the tests play whole games
// with it.
import { canDouble, canBeaver } from '../../shared/game.js';
import { nextMoves, isCompletePlay, sameMove } from '../../shared/rules.js';

/**
 * The points each side still needs in a match, from `seat`'s side: [mine, theirs]; null in a
 * points tally or play money (money play).
 */
export function pointsNeeded(series, seat) {
  if (series.mode !== 'match') return null;
  return [series.matchLength - series.points[seat], series.matchLength - series.points[1 - seat]];
}

/**
 * The messages the computer in `seat` sends next, in order (as a player's client would send them:
 * { type: 'action', action } or { type: 'ready' }); [] when it's not its turn to do anything.
 * `brain` has play / double / take / beaver / acceptResign (g, seat, need) -> answer (or a promise
 * of one); beaver is optional.
 */
export async function botStep(session, seat, brain) {
  const g = session.game;
  if (!g) return [];
  const act = (type, more) => ({ type: 'action', action: { type, ...more } });
  const need = pointsNeeded(session.series, seat);

  if (g.phase === 'over') {
    // Ready for the next game; after a match, once the host (the player) has chosen the rematch.
    const rematch = session.lastMatchWinner !== null;
    if (!session.ready?.[seat] && (!rematch || session.proposal)) return [{ type: 'ready' }];
    return [];
  }
  if (g.resign) {
    if (g.resign.from === seat) return []; // (the computer doesn't resign)
    return [act((await brain.acceptResign(g, seat, need)) ? 'accept-resign' : 'reject-resign')];
  }
  if (g.phase === 'opening') return g.opening[seat] === null ? [act('roll')] : [];
  if (g.phase === 'doubled') {
    if (g.turn === seat) return []; // waiting for the player's answer
    if (!(await brain.take(g, seat, need))) return [act('drop')];
    return [act(canBeaver(g, seat) && (await brain.beaver?.(g, seat, need)) ? 'beaver' : 'take')];
  }
  if (g.turn !== seat) return [];
  if (g.phase === 'start') {
    if (canDouble(g, seat) && (await brain.double(g, seat, need))) return [act('double')];
    return [act('roll')];
  }
  if (g.phase === 'moving') {
    if (isCompletePlay(g.plays, g.played)) {
      // Done. A turn the game played by itself (no move, or all forced) ends by itself
      // (sessionState tick); otherwise the computer confirms.
      const auto = g.auto ?? [];
      if (auto.length === g.played.length && auto.every(Boolean)) return [];
      return [act('confirm')];
    }
    const moves = await brain.play(g, seat, need);
    return [...moves.map((m) => act('move', { from: m.from, to: m.to, die: m.die })), act('confirm')];
  }
  return [];
}

/**
 * Whether a step botStep planned still applies to the game as it is now: the game makes forced
 * moves by itself, so a planned move may already have been made (or the turn finished). When it
 * doesn't, the computer stops and plans again.
 */
export function stillValid(session, msg) {
  if (msg.type !== 'action') return true;
  const g = session.game;
  const a = msg.action;
  if (!g || g.phase === 'over') return false;
  if (a.type === 'move')
    return g.phase === 'moving' && nextMoves(g.plays, g.played).some((m) => sameMove(m, a));
  if (a.type === 'confirm') return g.phase === 'moving' && isCompletePlay(g.plays, g.played);
  return true;
}
