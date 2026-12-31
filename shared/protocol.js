/*
 * The client/server message protocol: session codes, game options, limits, and the helpers both
 * sides use to shape what goes over the WebSocket. Pure functions, no I/O.
 *
 * Client -> server (JSON):
 *   { type: 'hello', token, name,         reconnect with a saved token (null when you have none);
 *     visible, push }                     the browser's current name renames the seat if changed;
 *                                         visible: the page is showing; push: this device's push
 *                                         subscription for turn notifications (or null)
 *                                         (hello and join also carry avatar, one of AVATARS)
 *   { type: 'avatar', avatar }            the player picked another avatar during the game
 *   { type: 'join', seat, name }          take seat 0 or 1 (a free one, or one nobody's connected to;
 *                                         claiming a filled seat with a name renames it)
 *   { type: 'action', action, seq }       a game action (see shared/game.js apply()); seq is echoed
 *                                         back as `ack` on the resulting state or error
 *   { type: 'ready', options }            ready for the next game (both must be); after a match the
 *                                         host includes the rematch's options (see cleanOptions)
 *   { type: 'pause', what }               ask to pause / cancel / agree / decline / resume (both must
 *                                         agree to pause and to resume; see worker/sessionState.js)
 *   { type: 'chat', text }                a chat message
 *   { type: 'react', emoji }              one of REACTIONS
 *   { type: 'visible', visible }          the page was shown / hidden (hidden: turn notifications)
 *   { type: 'push', subscription }        turn notifications were turned on on this device
 *   'ping'                                answered with 'pong' (keeps the connection alive)
 *
 * Server -> client (JSON):
 *   { type: 'seats', seats, preview }     you're not seated yet: who's in each seat, who's connected;
 *                                         preview: the table as seen from the free seat (if any)
 *   { type: 'welcome', seat, token, state, chat, log }   you're seated (save the token for
 *                                         reconnecting); log: the game events so far
 *   { type: 'state', state, events, ack } the session changed; events drive sounds and animations
 *   { type: 'chat', message }             a new chat message
 *   { type: 'reaction', seat, emoji }
 *   { type: 'error', code, message, ack } code 'not-found' means the session doesn't exist
 *   { type: 'ended', by, seat }           a player ended a session nobody else joined (it's gone)
 *   { type: 'ended-view', state }         the session has ended and you have no seat in it: a
 *                                         read-only look (state.you is null; see endedView)
 * A session that ended after both joined keeps sending `state`/`welcome`, with state.ended set.
 *
 * `state` is the session as one player sees it (see worker/sessionState.js viewFor). Its game has no
 * `plays` list (that can be large); clients rebuild it with restoreGame().
 */
import { legalPlays } from './rules.js';
import { MATCH_LENGTHS, DEFAULT_MATCH } from './series.js';

/** Characters used in session codes: no 0/O/1/I lookalikes. */
export const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
export const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;

export const TIMER_OPTIONS = [0, 30, 60, 120]; // seconds per turn; 0 = no timer
export const TIMEOUTS_TO_FORFEIT = 3; // timers run out this many times in a row = forfeit the game
// Moves the game makes (a turn played by the timer, or moves with no choice about them) are shown
// step by step: the dice roll, then each move (forced ones a bit quicker). Clocks start this much
// later, so the replay doesn't eat into anyone's time.
export const REPLAY_ROLL_MS = 1600;
export const REPLAY_MOVE_MS = 550;
export const FORCED_MOVE_MS = 350;
// After a tied opening roll: time to see both dice land and the "Tie!" message before rolling
// again (the Roll button, and the computer, wait this long).
export const TIE_PAUSE_MS = 2800;

/** Whether clients replay these events step by step: a timeout, or moves the game made. */
export const isReplayed = (events) => events.some((e) => e.type === 'timeout' || e.forced);

/** How long clients take to replay these events (0 when they aren't replayed). */
export function replayMs(events) {
  if (!isReplayed(events)) return 0;
  let ms = 0;
  for (const e of events) {
    if (e.type === 'roll' || e.type === 'opening-roll') ms += REPLAY_ROLL_MS;
    else if (e.type === 'move') ms += e.forced ? FORCED_MOVE_MS : REPLAY_MOVE_MS;
  }
  return ms;
}
export const NAME_MAX = 20;
export const CHAT_MAX = 300;
export const REACTIONS = ['😎', '😤', '😔', '😍', '😱', '🙏', '🍀', '😂', '👏', '🐌', '🔥', '🤦', '🖕'];

/** A random session code, using crypto randomness (32 characters, so a byte maps evenly). */
export function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

/**
 * The session code in what someone typed or pasted: a bare code (any case, with stray spaces or
 * dashes) or a share link ending in /s/CODE. Returns null when there isn't a valid code.
 */
export function parseCode(input) {
  const text = String(input ?? '').trim();
  const link = text.match(/\/s\/([A-Za-z0-9]{6})\b/);
  const code = (link ? link[1] : text.replace(/[\s-]/g, '')).toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

/** A player's name, trimmed and capped; null when nothing usable is left. */
export function cleanName(name) {
  const s = String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX);
  return s || null;
}

/** The beavers a player can be (drawn in src/beavers.js), and the computer's own. */
export const AVATARS = [
  'aerobics',
  'rocker',
  'hiphop',
  'miami',
  'arcade',
  'popstar',
  'punk',
  'newwave',
  'skater',
  'varsity',
  'roller',
  'memphis',
];
export const BOT_AVATAR = 'robot';

/** An avatar id if it's one we have, else null. */
export const cleanAvatar = (a) => (AVATARS.includes(a) || a === BOT_AVATAR ? a : null);

/** Chat text, trimmed and capped; null when empty. */
export function cleanChat(text) {
  const s = String(text ?? '')
    .trim()
    .slice(0, CHAT_MAX);
  return s || null;
}

// Money games (virtual money: nothing real is paid, and every session starts afresh): what a point is worth,
// and what each player starts with, in points (so $10 a point and 50 points is $500 each).
export const STAKES = [1, 5, 10, 25, 100];
export const BANKROLL_POINTS = [20, 50, 100];
export const MONEY_DEFAULT = { stake: 10, bankroll: 500 };

/**
 * Checked game options from the create form. Throws on anything invalid.
 *   { mode: 'tally' | 'match', matchLength, crawford, cube, timer }
 *   { mode: 'money', stake, bankroll, jacoby, beaver, cube: true, timer }
 * cube false: no doubling cube at all. A single game (a match to 1) never has one: one game decides
 * the match, so doubling would change nothing. Money games always have one; Jacoby (gammons count
 * only once the cube has been turned) and beavers (redoubling straight back when doubled) are
 * money-play rules.
 */
export function cleanOptions(o = {}) {
  const mode = o.mode ?? 'tally';
  if (!['tally', 'match', 'money'].includes(mode)) throw new Error('Bad scoring mode');
  const timer = Number(o.timer ?? 0);
  if (!TIMER_OPTIONS.includes(timer)) throw new Error('Bad timer');
  if (mode === 'money') {
    const stake = Number(o.stake ?? MONEY_DEFAULT.stake);
    const bankroll = Number(o.bankroll ?? MONEY_DEFAULT.bankroll);
    if (!STAKES.includes(stake)) throw new Error('Bad stake');
    if (!BANKROLL_POINTS.includes(bankroll / stake)) throw new Error('Bad starting money');
    const rules = { jacoby: o.jacoby !== false, beaver: o.beaver !== false };
    return { mode, matchLength: null, crawford: false, cube: true, stake, bankroll, ...rules, timer };
  }
  const matchLength = mode === 'match' ? Number(o.matchLength ?? DEFAULT_MATCH) : null;
  if (mode === 'match' && !MATCH_LENGTHS.includes(matchLength)) throw new Error('Bad match length');
  const cube = o.cube !== false && matchLength !== 1;
  return { mode, matchLength, crawford: mode === 'match' && cube && o.crawford !== false, cube, timer };
}

/** A game as sent over the wire: everything except the `plays` list. */
export function stripGame(g) {
  if (!g) return g;
  const { plays, ...rest } = g;
  return rest;
}

/** A game received over the wire, with its `plays` list rebuilt so the shared rules can use it. */
export function restoreGame(g) {
  if (!g) return g;
  const plays = g.phase === 'moving' ? legalPlays(g.turnStart, g.turn, g.dice) : null;
  return { ...g, plays };
}
