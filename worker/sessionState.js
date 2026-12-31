/*
 * One session between two players, as pure functions on a plain JSON object: seats and tokens,
 * joining and reconnecting, game actions, the turn timer and pausing it, auto-passing rolls with
 * no moves, scoring across games, dice statistics and chat. The Session Durable Object
 * (worker/index.js) only stores this object, routes WebSocket messages to these functions and sets
 * alarms; that keeps the session rules testable without a Worker runtime.
 *
 * Functions that change the session take it plus `now` (ms) and return a new copy; they throw a
 * SessionError (or a RuleError from shared/game.js) for anything not allowed.
 */
import { newGame, apply, timeout, forfeit, resignSettles, worth, RuleError } from '../shared/game.js';
import { other, isCompletePlay } from '../shared/rules.js';
import { newSeries, recordGame, changeFormat, cubeLimit, winsItAll } from '../shared/series.js';
import {
  cleanName,
  cleanAvatar,
  cleanChat,
  cleanOptions,
  stripGame,
  replayMs,
  REACTIONS,
  TIMEOUTS_TO_FORFEIT,
} from '../shared/protocol.js';

export class SessionError extends Error {}
export { RuleError };

const fail = (msg) => {
  throw new SessionError(msg);
};

export const AUTO_PASS_MS = 1800; // pause before a roll with no legal moves passes
export const AUTO_DONE_MS = 1000; // pause after a turn the game played (all forced) before it ends
export const EXPIRE_MS = 90 * 24 * 3600 * 1000; // sessions go after ~90 days without activity
export const CHAT_KEEP = 100; // chat messages kept for players who reconnect
export const LOG_KEEP = 400; // game events kept for the game log (sent to players on connecting)
const CHAT_RATE = { count: 5, perMs: 10_000 }; // at most 5 chat messages per 10 seconds
const REACT_RATE = { count: 3, perMs: 3_000 };

/** Empty dice statistics for one player. */
const newDiceStats = () => ({ rolls: 0, doubles: 0, total: 0, faces: [0, 0, 0, 0, 0, 0] });

/**
 * A new session, created by the first player (who gets seat 0). The token is the secret that lets
 * that player's browser reconnect to the seat. `matched`: two strangers paired by the lobby (no
 * typed chat, only reactions).
 */
export function createSession({ code, name, options, token, now, matched = false }) {
  const n = cleanName(name);
  if (!n) fail('Enter your name');
  const opts = cleanOptions(options);
  return {
    code,
    options: opts,
    createdAt: now,
    lastActive: now,
    matched,
    seats: [{ name: n, token }, null],
    series: newSeries(opts),
    game: null, // starts once both seats are filled
    gameNo: 0,
    recorded: false, // whether the current (finished) game has been added to the series
    lastMatchWinner: null, // set when the last game finished a match
    ready: [false, false], // after a game: who has pressed Next game / Rematch
    proposal: null, // after a match: the host's format for the rematch (game options), once chosen
    clock: { key: null, deadline: null }, // turn timer; key says what we're waiting on
    timeouts: [0, 0], // each player's timers run out in a row (reset when they act)
    pause: null, // { asked: seat } while a pause is asked for, { paused: true, ... } while paused
    autoPassAt: null,
    dice: [newDiceStats(), newDiceStats()],
    chat: [],
    chatSeq: 0,
    rate: { chat: [[], []], react: [[], []] },
  };
}

/** Refuse anything that would change a session that has ended (it's kept to look back at). */
function notEnded(s) {
  if (s.ended) fail('This session has ended');
}

/**
 * Seat `seat` ends the session for both players. It's kept, read-only, so both can still see the
 * board and the scoreboard (nothing can be played, the clock stops). Returns { session, events }.
 * (A session nobody joined is deleted instead; worker/index.js does that.)
 */
export function endSession(session, seat, { now }) {
  if (session.ended) return { session, events: [] };
  const s = structuredClone(session);
  s.ended = { by: seat, at: now };
  s.clock = { key: null, deadline: null };
  s.autoPassAt = null;
  s.pause = null;
  s.lastActive = now;
  return { session: s, events: [{ type: 'session-ended', player: seat }] };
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
export function join(session, { seat, name, avatar, token, connected, now }) {
  notEnded(session);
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
  const look = cleanAvatar(avatar);
  if (look) s.seats[seat].avatar = look;
  s.lastActive = now;
  if (!s.game && s.seats[0] && s.seats[1]) startGame(s, now);
  return s;
}

/**
 * Start a new game (in place): no cube if the session has none or it's the Crawford game; in
 * a money game, the cube stops at what the poorer player has (series.js cubeLimit).
 */
function startGame(s, now) {
  const o = s.options;
  s.game = newGame({
    crawford: s.series.nextIsCrawford,
    cube: o.cube !== false, // (sessions from before the option have a cube)
    maxCube: cubeLimit(s.series) ?? undefined,
    jacoby: !!o.jacoby,
    beaver: !!o.beaver,
  });
  s.gameNo++;
  s.recorded = false;
  s.lastMatchWinner = null;
  s.ready = [false, false];
  s.proposal = null;
  s.pause = null;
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

/** Set seat `seat`'s avatar. Returns the session, unchanged when it's the same or not one we have. */
export function setAvatar(session, seat, avatar) {
  const a = cleanAvatar(avatar);
  if (!a || !session.seats[seat] || session.seats[seat].avatar === a) return session;
  const s = structuredClone(session);
  s.seats[seat].avatar = a;
  return s;
}

/** The session with `events` added to its game log (presence updates aren't game history). */
export function logEvents(session, events) {
  const add = events.filter((e) => e.type !== 'presence');
  if (!add.length) return session;
  const log = [...(session.log ?? []), ...add];
  return { ...session, log: log.slice(-LOG_KEEP) };
}

/**
 * Who the timer is running for: the player who has to act. On the opening roll it doesn't run
 * until one player has rolled, then it runs for the other (null before that).
 */
export function clockOn(g) {
  if (!g || g.phase === 'over') return null;
  if (g.resign) return other(g.resign.from);
  if (g.phase === 'opening') {
    const waiting = [0, 1].filter((p) => g.opening[p] === null);
    return waiting.length === 1 ? waiting[0] : null;
  }
  if (g.phase === 'doubled') return other(g.turn);
  return g.turn;
}

/**
 * Who the session is waiting on for a decision, for turn notifications: the seat, or null (no
 * game, between games, paused, ended, the opening roll before anyone has rolled, or a turn the
 * game is ending by itself).
 */
export function waitingOn(s) {
  const g = s?.game;
  if (!g || s.ended || s.pause?.paused || autoDone(g)) return null;
  return clockOn(g);
}

/**
 * The turn notification for `seat` when the session has just started waiting on them (see
 * waitingOn), or null: { title, body } in words, e.g. "Your turn vs. Bob" / "Bob doubled to 4".
 */
export function turnNotice(s, seat) {
  const g = s.game;
  const them = s.seats[other(seat)]?.name ?? 'Your opponent';
  const title = `Your turn vs. ${them}`;
  if (g.resign) return { title, body: `${them} offers to resign` };
  if (g.phase === 'doubled')
    return {
      title,
      body: `${them} doubled to ${g.cube.value * 2}: take or drop${g.beaver ? ' (or beaver)' : ''}?`,
    };
  if (g.phase === 'opening') return { title, body: `${them} rolled for the start: your roll` };
  return { title, body: 'Your roll' };
}

/** A key describing what the game is waiting on; the timer restarts whenever it changes. */
function clockKey(g) {
  if (!g || g.phase === 'over') return null;
  if (clockOn(g) === null) return null; // the opening roll before anyone has rolled: no clock
  return JSON.stringify([g.phase, g.turn, g.opening, g.resign && g.resign.from]);
}

/**
 * Whether the turn on the go has nothing left for the player to decide, so it ends by itself: they
 * rolled and can't move, or every move was forced (made by the game).
 */
const autoDone = (g) =>
  !!g &&
  g.phase === 'moving' &&
  isCompletePlay(g.plays, g.played) &&
  (g.auto ?? []).length === g.played.length &&
  (g.auto ?? []).every(Boolean);

/**
 * Restart the turn timer if the game is now waiting on something new, and schedule auto-passes.
 * `extraMs` delays a new clock's start (while clients replay a turn the timer played).
 */
function updateClock(s, now, extraMs = 0) {
  const key = clockKey(s.game);
  if (key !== s.clock.key) {
    const t = s.options.timer;
    s.clock = { key, deadline: key && t ? now + extraMs + t * 1000 : null };
  }
  // A roll with no moves passes after a pause; a forced turn ends once clients have shown it.
  const pause = extraMs ? extraMs + AUTO_DONE_MS : AUTO_PASS_MS;
  s.autoPassAt = autoDone(s.game) ? (s.autoPassAt ?? now + pause) : null;
}

/**
 * After the game changed: count dice, add a finished game to the series (once), restart the
 * timer if needed. Works in place on s.
 */
function afterGameChange(s, events, now, extraMs = 0) {
  for (const e of events) {
    if (e.type !== 'roll') continue;
    const d = s.dice[e.player];
    d.rolls++;
    if (e.dice[0] === e.dice[1]) d.doubles++;
    d.total += e.dice[0] + e.dice[1];
    d.faces[e.dice[0] - 1]++;
    d.faces[e.dice[1] - 1]++;
  }
  if (s.game.phase === 'over') s.pause = null; // a pause asked for goes with the game
  if (s.game.phase === 'over' && !s.recorded) {
    const r = recordGame(s.series, s.game.result, now);
    s.series = r.series;
    s.recorded = true;
    s.lastMatchWinner = r.matchWinner;
    if (r.matchWinner !== null) events.push({ type: 'match-won', player: r.matchWinner });
  }
  updateClock(s, now, extraMs);
}

/**
 * A game action by `seat` (see shared/game.js apply). A resignation that gives the other player all
 * they could still win (the most this game can bring, or the whole match) is accepted for them
 * straight away: there'd be nothing to play on for. Returns { session, events }.
 */
export function act(session, seat, action, { now, rng }) {
  notEnded(session);
  if (!session.game) fail('Waiting for the other player to join');
  if (!action || typeof action.type !== 'string') fail('Bad action');
  if (session.pause?.paused) fail('The game is paused');
  const s = structuredClone(session);
  const r = apply(s.game, seat, action, rng);
  s.game = r.game;
  s.lastActive = now;
  (s.timeouts ??= [0, 0])[seat] = 0; // they're here: their run of timeouts is over
  const events = r.events;
  const offer = action.type === 'resign' ? s.game.resign : null;
  if (offer) {
    const winner = other(seat);
    if (
      resignSettles(s.game, winner, offer.level) ||
      winsItAll(s.series, winner, worth(s.game, offer.level))
    ) {
      const done = apply(s.game, winner, { type: 'accept-resign' }, rng);
      s.game = done.game;
      events.push(...done.events);
    }
  }
  afterGameChange(s, events, now, replayMs(events)); // clocks wait for forced moves to be shown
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
  notEnded(session);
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
  (s.timeouts ??= [0, 0])[seat] = 0;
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
 * with no legal moves passing. A player whose timer runs out TIMEOUTS_TO_FORFEIT times in a row
 * forfeits the game instead (shared/game.js forfeit). Returns { session, events }; the session is
 * unchanged when nothing was due.
 */
export function tick(session, { now, rng }) {
  const g0 = session.game;
  const timeUp = session.clock.deadline !== null && now >= session.clock.deadline;
  const passDue = session.autoPassAt !== null && now >= session.autoPassAt;
  if (!g0 || g0.phase === 'over' || session.ended || (!timeUp && !passDue)) return { session, events: [] };

  const s = structuredClone(session);
  const events = [];
  let extraMs = 0;
  if (timeUp) {
    const p = clockOn(g0);
    s.timeouts ??= [0, 0];
    s.timeouts[p]++;
    events.push({ type: 'timeout', player: p, count: s.timeouts[p] });
    const r = s.timeouts[p] >= TIMEOUTS_TO_FORFEIT ? forfeit(s.game, p) : timeout(s.game, p, rng);
    s.game = r.game;
    events.push(...r.events);
    extraMs = replayMs(events); // (events starts with the timeout, so it counts as replayed)
    // The timer is up for what we were waiting on; make sure a new wait gets a fresh clock even if
    // timeout() left the game waiting on the same thing (it can't today, but don't loop forever).
    s.clock = { key: null, deadline: null };
  } else if (autoDone(s.game)) {
    const passer = s.game.turn;
    const none = !s.game.played.length; // couldn't move at all (else: every move was forced)
    const r = apply(s.game, passer, { type: 'confirm' }, rng);
    s.game = r.game;
    events.push(...(none ? [{ type: 'pass', player: passer }] : []), ...r.events);
  }
  afterGameChange(s, events, now, extraMs);
  return { session: s, events };
}

/**
 * Pausing a game with a turn timer, which both players must agree to. `what`:
 *   'ask'     ask to pause (the clock keeps running until the other player agrees)
 *   'cancel'  withdraw your own request
 *   'agree' / 'decline'   answer the other player's request; agreeing pauses straight away
 *   'resume'  while paused: you're ready to carry on; play resumes once both are
 * While paused the clock is stopped (its time left is kept) and no game actions are allowed.
 * Returns { session, events }.
 */
export function pause(session, seat, what, { now }) {
  notEnded(session);
  const g = session.game;
  if (!g || g.phase === 'over') fail('There is no game to pause');
  if (!session.options.timer) fail('There is no timer to pause');
  const s = structuredClone(session);
  const p = s.pause ?? null;
  const asked = p && !p.paused ? p.asked : null;
  s.lastActive = now;
  (s.timeouts ??= [0, 0])[seat] = 0; // they're here
  const left = (t) => (t === null ? null : Math.max(0, t - now));
  const events = [];
  switch (what) {
    case 'ask':
      if (p) fail(p.paused ? 'The game is already paused' : 'A pause has already been asked for');
      s.pause = { asked: seat };
      events.push({ type: 'pause-asked', player: seat });
      break;
    case 'cancel':
      if (asked !== seat) fail('No pause to withdraw');
      s.pause = null;
      events.push({ type: 'pause-cancelled', player: seat });
      break;
    case 'decline':
      if (asked === null || asked === seat) fail('No pause to answer');
      s.pause = null;
      events.push({ type: 'pause-declined', player: seat });
      break;
    case 'agree':
      if (asked === null || asked === seat) fail('No pause to answer');
      s.pause = {
        paused: true,
        ready: [false, false],
        clockLeft: left(s.clock.deadline),
        passLeft: left(s.autoPassAt),
      };
      s.clock.deadline = null;
      s.autoPassAt = null;
      events.push({ type: 'paused', player: seat });
      break;
    case 'resume':
      if (!p?.paused) fail('The game is not paused');
      if (p.ready[seat]) fail('Waiting for the other player');
      p.ready[seat] = true;
      events.push({ type: 'resume-ready', player: seat });
      if (p.ready[0] && p.ready[1]) {
        s.clock.deadline = p.clockLeft === null ? null : now + p.clockLeft;
        s.autoPassAt = p.passLeft === null ? null : now + p.passLeft;
        s.pause = null;
        events.push({ type: 'resumed' });
      }
      break;
    default:
      fail('Bad pause');
  }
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
  notEnded(session);
  if (session.matched) fail('Chat is off in games with strangers: use the reactions');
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
 * An ended session as someone without a seat sees it (they came by the link or the code): the
 * board, the names and the scoreboard, from seat 0's side, with `you` null.
 */
export function endedView(s, connected, now) {
  return { ...viewFor(s, 0, connected, now), you: null };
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
    matched: !!s.matched,
    seats: s.seats.map((x, i) =>
      x ? { name: x.name, avatar: x.avatar ?? null, connected: connected[i] } : null,
    ),
    game: stripGame(s.game),
    gameNo: s.gameNo,
    series: s.series,
    lastMatchWinner: s.lastMatchWinner,
    ready: s.ready ?? [false, false],
    proposal: s.proposal ?? null,
    host: HOST,
    dice: s.dice,
    clock: { deadline: s.clock.deadline, on: clockOn(s.game) },
    pause: s.pause ?? null,
    ended: s.ended ?? null, // { by, at } once a player has ended the session
    autoPassAt: s.autoPassAt,
    now,
  };
}
