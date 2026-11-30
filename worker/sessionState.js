/*
 * One session between two players, as pure functions on a plain JSON object: seats and tokens,
 * joining and reconnecting, game actions, the turn timer, auto-passing rolls with no moves, scoring
 * across games, dice statistics and chat. The Session Durable Object (worker/index.js) only stores
 * this object, routes WebSocket messages to these functions and sets alarms; that keeps the
 * session rules testable without a Worker runtime.
 *
 * Functions that change the session take it plus `now` (ms) and return a new copy; they throw a
 * SessionError (or a RuleError from shared/game.js) for anything not allowed.
 */
import { newGame, apply, timeout, RuleError } from '../shared/game.js';
import { other } from '../shared/rules.js';
import { newSeries, recordGame, changeFormat } from '../shared/series.js';
import { cleanName, cleanChat, cleanOptions, stripGame, REACTIONS } from '../shared/protocol.js';

export class SessionError extends Error {}
export { RuleError };

const fail = (msg) => {
  throw new SessionError(msg);
};

export const AUTO_PASS_MS = 1800; // pause before a roll with no legal moves passes
export const EXPIRE_MS = 90 * 24 * 3600 * 1000; // sessions go after ~90 days without activity
export const CHAT_KEEP = 100; // chat messages kept for players who reconnect
export const LOG_KEEP = 400; // game events kept for the game log (sent to players on connecting)
const CHAT_RATE = { count: 5, perMs: 10_000 }; // at most 5 chat messages per 10 seconds
const REACT_RATE = { count: 3, perMs: 3_000 };

/** Empty dice statistics for one player. */
const newDiceStats = () => ({ rolls: 0, doubles: 0, total: 0, faces: [0, 0, 0, 0, 0, 0] });

/**
 * A new session, created by the first player (who gets seat 0). The token is the secret that lets
 * that player's browser reconnect to the seat.
 */
export function createSession({ code, name, options, token, now }) {
  const n = cleanName(name);
  if (!n) fail('Enter your name');
  const opts = cleanOptions(options);
  return {
    code,
    options: opts,
    createdAt: now,
    lastActive: now,
    seats: [{ name: n, token }, null],
    series: newSeries({ mode: opts.mode, matchLength: opts.matchLength, crawford: opts.crawford }),
    game: null, // starts once both seats are filled
    gameNo: 0,
    recorded: false, // whether the current (finished) game has been added to the series
    lastMatchWinner: null, // set when the last game finished a match
    ready: [false, false], // after a game: who has pressed Next game / Rematch
    proposal: null, // after a match: the host's format for the rematch (game options), once chosen
    clock: { key: null, deadline: null }, // turn timer; key says what we're waiting on
    autoPassAt: null,
    dice: [newDiceStats(), newDiceStats()],
    chat: [],
    chatSeq: 0,
    rate: { chat: [[], []], react: [[], []] },
  };
}

/** The seat (0 or 1) a token belongs to, or null. */
export function seatForToken(s, token) {
  if (!token) return null;
  const i = s.seats.findIndex((seat) => seat && seat.token === token);
  return i === -1 ? null : i;
}

/** What someone who isn't seated yet sees: each seat's name (null if empty) and whether it's connected. */
export function seatsInfo(s, connected) {
  return s.seats.map((seat, i) => ({ name: seat ? seat.name : null, connected: connected[i] }));
}

/**
 * Take seat `seat`. An empty seat needs a name. A filled seat can be claimed (a player on a new
 * browser) only while nobody is connected to it; the claimer keeps that seat's name and the old
 * browser's token stops working. Starts the first game once both seats are filled.
 */
export function join(session, { seat, name, token, connected, now }) {
  const s = structuredClone(session);
  if (seat !== 0 && seat !== 1) fail('Pick a seat');
  const cur = s.seats[seat];
  if (cur) {
    if (connected[seat]) fail(`${cur.name} is already playing in that seat`);
    cur.token = token;
    const n = cleanName(name);
    if (n) cur.name = n; // the name set in this browser
  } else {
    const n = cleanName(name);
    if (!n) fail('Enter your name');
    s.seats[seat] = { name: n, token };
  }
  s.lastActive = now;
  if (!s.game && s.seats[0] && s.seats[1]) startGame(s, now);
  return s;
}

/** Start a new game (in place), with no cube if it's the Crawford game. */
function startGame(s, now) {
  s.game = newGame({ crawford: s.series.nextIsCrawford });
  s.gameNo++;
  s.recorded = false;
  s.lastMatchWinner = null;
  s.ready = [false, false];
  s.proposal = null;
  s.clock = { key: null, deadline: null };
  updateClock(s, now);
}

/** The seat that created the session: it chooses the format of a rematch. */
export const HOST = 0;

/**
 * Set seat `seat`'s player name (it's saved per browser and sent on connecting, so a player who
 * changed it sees it on the board). Returns the session, unchanged when the name is the same or empty.
 */
export function rename(session, seat, name) {
  const n = cleanName(name);
  if (!n || !session.seats[seat] || session.seats[seat].name === n) return session;
  const s = structuredClone(session);
  s.seats[seat].name = n;
  return s;
}

/** The session with `events` added to its game log (presence updates aren't game history). */
export function logEvents(session, events) {
  const add = events.filter((e) => e.type !== 'presence');
  if (!add.length) return session;
  const log = [...(session.log ?? []), ...add];
  return { ...session, log: log.slice(-LOG_KEEP) };
}

/** Who the timer is running for: the player who has to act, or null when both do (opening roll). */
export function clockOn(g) {
  if (!g || g.phase === 'over') return null;
  if (g.resign) return other(g.resign.from);
  if (g.phase === 'opening') return null;
  if (g.phase === 'doubled') return other(g.turn);
  return g.turn;
}

/** A key describing what the game is waiting on; the timer restarts whenever it changes. */
function clockKey(g) {
  if (!g || g.phase === 'over') return null;
  return JSON.stringify([g.phase, g.turn, g.opening, g.resign && g.resign.from]);
}

/** Whether the player on turn rolled and has no legal move (the turn passes by itself). */
const noMoves = (g) => g && g.phase === 'moving' && g.plays.length === 1 && g.plays[0].length === 0;

/** Restart the turn timer if the game is now waiting on something new, and schedule auto-passes. */
function updateClock(s, now) {
  const key = clockKey(s.game);
  if (key !== s.clock.key) {
    const t = s.options.timer;
    s.clock = { key, deadline: key && t ? now + t * 1000 : null };
  }
  s.autoPassAt = noMoves(s.game) ? (s.autoPassAt ?? now + AUTO_PASS_MS) : null;
}

/**
 * After the game changed: count dice, add a finished game to the series (once), restart the
 * timer if needed. Works in place on s.
 */
function afterGameChange(s, events, now) {
  for (const e of events) {
    if (e.type !== 'roll') continue;
    const d = s.dice[e.player];
    d.rolls++;
    if (e.dice[0] === e.dice[1]) d.doubles++;
    d.total += e.dice[0] + e.dice[1];
    d.faces[e.dice[0] - 1]++;
    d.faces[e.dice[1] - 1]++;
  }
  if (s.game.phase === 'over' && !s.recorded) {
    const r = recordGame(s.series, s.game.result, now);
    s.series = r.series;
    s.recorded = true;
    s.lastMatchWinner = r.matchWinner;
    if (r.matchWinner !== null) events.push({ type: 'match-won', player: r.matchWinner });
  }
  updateClock(s, now);
}

/** A game action by `seat` (see shared/game.js apply). Returns { session, events }. */
export function act(session, seat, action, { now, rng }) {
  if (!session.game) fail('Waiting for the other player to join');
  if (!action || typeof action.type !== 'string') fail('Bad action');
  const s = structuredClone(session);
  const r = apply(s.game, seat, action, rng);
  s.game = r.game;
  s.lastActive = now;
  const events = r.events;
  afterGameChange(s, events, now);
  return { session: s, events };
}

/** Start the next game after one finishes (the rematch button; either player may press it). */
/**
 * A player is ready for what comes after a finished game: both must be before it starts. Within a
 * match (or a points tally) that's the next game. After a match, it's a rematch: the host also
 * chooses its format (`options`: mode, match length, Crawford, timer), and it starts once the
 * other player has accepted that. Returns { session, events }.
 */
export function ready(session, seat, { options, now }) {
  if (!session.game || session.game.phase !== 'over') fail('The game is still going');
  const s = structuredClone(session);
  s.ready ??= [false, false]; // sessions from before this existed
  s.lastActive = now;
  const rematch = s.lastMatchWinner !== null;
  if (rematch && seat === HOST) {
    s.proposal = cleanOptions(options ?? s.options); // the host chooses the rematch's format
    s.ready[1 - seat] = false; // the guest accepts this format, even if they asked first
  }
  s.ready[seat] = true;
  const events = [{ type: 'ready', player: seat }];
  if (s.ready[0] && s.ready[1] && (!rematch || s.proposal)) {
    if (rematch) {
      s.options = s.proposal;
      s.series = changeFormat(s.series, s.proposal);
    }
    startGame(s, now);
    events.push({ type: 'new-game', gameNo: s.gameNo });
  }
  return { session: s, events };
}

/**
 * Handle anything that's due: the turn timer running out (see shared/game.js timeout) and rolls
 * with no legal moves passing. Returns { session, events }; the session is unchanged when nothing
 * was due.
 */
export function tick(session, { now, rng }) {
  const g0 = session.game;
  const timeUp = session.clock.deadline !== null && now >= session.clock.deadline;
  const passDue = session.autoPassAt !== null && now >= session.autoPassAt;
  if (!g0 || g0.phase === 'over' || (!timeUp && !passDue)) return { session, events: [] };

  const s = structuredClone(session);
  const events = [];
  if (timeUp) {
    const on = clockOn(g0);
    const players = on === null ? [0, 1] : [on];
    for (const p of players) {
      const r = timeout(s.game, p, rng);
      s.game = r.game;
      events.push(...r.events);
    }
    events.unshift({ type: 'timeout', players });
    // The timer is up for what we were waiting on; make sure a new wait gets a fresh clock even if
    // timeout() left the game waiting on the same thing (it can't today, but don't loop forever).
    s.clock = { key: null, deadline: null };
  } else if (noMoves(s.game)) {
    const passer = s.game.turn;
    const r = apply(s.game, passer, { type: 'confirm' }, rng);
    s.game = r.game;
    events.push({ type: 'pass', player: passer }, ...r.events);
  }
  afterGameChange(s, events, now);
  return { session: s, events };
}

/**
 * When the Durable Object should wake up next: the timer deadline, an auto-pass, or the expiry
 * date, whichever comes first.
 */
export function nextAlarm(s) {
  const times = [s.lastActive + EXPIRE_MS];
  if (s.clock.deadline !== null) times.push(s.clock.deadline);
  if (s.autoPassAt !== null) times.push(s.autoPassAt);
  return Math.min(...times);
}

/** Whether the session has gone unused long enough to delete. */
export const isExpired = (s, now) => now >= s.lastActive + EXPIRE_MS;

/** Record a send time for rate limiting (in place); throws when over the limit. */
function rateLimit(times, limit, now, msg) {
  while (times.length && times[0] <= now - limit.perMs) times.shift();
  if (times.length >= limit.count) fail(msg);
  times.push(now);
}

/** A chat message from `seat`. Returns { session, message }. */
export function chat(session, seat, text, { now }) {
  const t = cleanChat(text);
  if (!t) fail('Empty message');
  const s = structuredClone(session);
  rateLimit(s.rate.chat[seat], CHAT_RATE, now, 'Slow down a little');
  const message = { id: ++s.chatSeq, seat, text: t, at: now };
  s.chat.push(message);
  if (s.chat.length > CHAT_KEEP) s.chat.splice(0, s.chat.length - CHAT_KEEP);
  s.lastActive = now;
  return { session: s, message };
}

/** A reaction emoji from `seat` (not stored, only rate-limited). Returns the updated session. */
export function react(session, seat, emoji, { now }) {
  if (!REACTIONS.includes(emoji)) fail('Unknown reaction');
  const s = structuredClone(session);
  rateLimit(s.rate.react[seat], REACT_RATE, now, 'Slow down a little');
  return s;
}

/**
 * The session as player `seat` sees it: no tokens, no rate-limit bookkeeping, no chat (sent
 * separately), and the game without its plays list. `connected` says which seats have a live
 * connection. `now` lets clients correct for clock differences when showing the timer.
 */
export function viewFor(s, seat, connected, now) {
  return {
    code: s.code,
    you: seat,
    options: s.options,
    seats: s.seats.map((x, i) => (x ? { name: x.name, connected: connected[i] } : null)),
    game: stripGame(s.game),
    gameNo: s.gameNo,
    series: s.series,
    lastMatchWinner: s.lastMatchWinner,
    ready: s.ready ?? [false, false],
    proposal: s.proposal ?? null,
    host: HOST,
    dice: s.dice,
    clock: { deadline: s.clock.deadline, on: clockOn(s.game) },
    autoPassAt: s.autoPassAt,
    now,
  };
}
