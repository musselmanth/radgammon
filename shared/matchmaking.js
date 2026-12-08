/*
 * Matchmaking with strangers: the rules, as pure functions (used by the Lobby Durable Object and
 * the home page). A player looking for a game ticks every format they'd play (a money game, a points
 * tally, a single game, match lengths) and every turn timer they'd accept. Two players pair only
 * if they share at least one of each; their game then uses the longest they have in common. "No
 * limit" counts as longest: a money game (until someone's out of money) beats a points tally, which
 * beats any match length, and no timer beats any timer.
 * Few choices on purpose, so players waiting aren't split into small groups: the cube is always on
 * (except in a single game, which never has one) and the money game is one table (MONEY_TABLE).
 *
 * A seek: { formats: ['money' | 'tally' | match length, ...], timers: [seconds (0 = off), ...] }.
 */
import { MATCH_LENGTHS } from './series.js';
import { TIMER_OPTIONS } from './protocol.js';

export const FORMATS = ['money', 'tally', ...MATCH_LENGTHS];
/** The money game with strangers: $10 a point, $500 each, with Jacoby and beavers. */
export const MONEY_TABLE = { stake: 10, bankroll: 500, jacoby: true, beaver: true };

/** How long a format or timer is, for picking the longest: no limit is longest. */
const formatLength = (f) => (f === 'money' ? Infinity : f === 'tally' ? 1e9 : f);
const timerLength = (t) => (t === 0 ? Infinity : t);

/** A seek from a player, checked: only known choices, each once; null if a list ends up empty. */
export function cleanSeek(seek) {
  const pick = (list, allowed) =>
    Array.isArray(list) ? allowed.filter((x) => list.includes(x) || list.includes(String(x))) : [];
  const formats = pick(seek?.formats, FORMATS);
  const timers = pick(seek?.timers, TIMER_OPTIONS);
  return formats.length && timers.length ? { formats, timers } : null;
}

/**
 * The game options two seeks agree on (create-form options: mode, matchLength, crawford, timer),
 * or null if they share no format or no timer.
 */
export function agreedOptions(a, b) {
  const formats = a.formats.filter((f) => b.formats.includes(f));
  const timers = a.timers.filter((t) => b.timers.includes(t));
  if (!formats.length || !timers.length) return null;
  const format = formats.reduce((x, y) => (formatLength(y) > formatLength(x) ? y : x));
  const timer = timers.reduce((x, y) => (timerLength(y) > timerLength(x) ? y : x));
  if (format === 'money') return { mode: 'money', ...MONEY_TABLE, cube: true, timer };
  if (format === 'tally') return { mode: 'tally', cube: true, timer };
  const cube = format !== 1; // a single game has no cube
  return { mode: 'match', matchLength: format, crawford: cube, cube, timer };
}

/**
 * Who a newcomer pairs with among those waiting ([{ id, seek, since }]): the one who has waited
 * longest among those they agree with, never themselves (same browser id). Null if nobody fits.
 */
export function findPartner(waiting, newcomer) {
  let best = null;
  for (const w of waiting) {
    if (w.id === newcomer.id || !agreedOptions(w.seek, newcomer.seek)) continue;
    if (!best || w.since < best.since) best = w;
  }
  return best;
}

/**
 * The counts shown to everyone, from every open connection ([{ id, status, seeking }]; status
 * 'home' | 'playing' | 'computer' | 'waiting'). Counted per browser (id), so several tabs count
 * once: online (anyone with Radgammon open), in a game (playing someone online) and looking for
 * a match.
 */
export function presenceCounts(connections) {
  const online = new Set();
  const inGame = new Set();
  const looking = new Set();
  for (const c of connections) {
    if (!c.id) continue;
    online.add(c.id);
    if (c.status === 'playing') inGame.add(c.id);
    if (c.seeking) looking.add(c.id);
  }
  return { online: online.size, inGame: inGame.size, looking: looking.size };
}

/** A seek in words: "a points tally or a match to 5 or 7 · no timer or 1 min". */
export function seekText(seek) {
  const matches = seek.formats.filter((f) => typeof f === 'number' && f > 1);
  const parts = [];
  if (seek.formats.includes('money')) parts.push('a money game');
  if (seek.formats.includes('tally')) parts.push('a points tally');
  if (seek.formats.includes(1)) parts.push('a single game');
  if (matches.length) parts.push(`a match to ${orList(matches)}`);
  const timers = seek.timers.map((t) => (t === 0 ? 'no timer' : t < 60 ? `${t} s` : `${t / 60} min`));
  return `${parts.join(' or ')} · ${orList(timers)}`;
}
const orList = (xs) => (xs.length < 2 ? String(xs[0]) : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`);
