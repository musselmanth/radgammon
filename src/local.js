// A game against the computer, played entirely in the browser (works offline): a stand-in for the
// server's Session Durable Object. It runs the same session rules (worker/sessionState.js) and
// speaks the same messages as net.js's WebSocket, so the game screen (session.js) works unchanged.
// The player is seat 0 (the host, who chooses rematch formats); the computer is seat 1, driven by
// bot/driver.js with the engine in a Web Worker (bot/worker.js), with human-like pauses.
// One game is kept at a time, saved in this browser so a reload carries on where it was.
import * as S from '../worker/sessionState.js';
import { botStep, stillValid } from './bot/driver.js';
import { LEVELS } from './bot/engine.js';
import { TIE_PAUSE_MS, BOT_AVATAR } from '../shared/protocol.js';
import { savedAvatar } from './store.js';

const KEY = 'radgammon.cpu'; // { session, level }
export const BOT = 1; // the computer's seat
// Pauses (ms) so the computer's play can be followed: before acting, before moving (after its roll,
// for the dice to land), between moves, before confirming, and before answering a double/resignation.
const PAUSE = { think: 700, landed: 1500, move: 520, confirm: 380, answer: 900 };

const rng = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

/** The saved game against the computer: { session, level }, or null. */
export function savedLocal() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}
function store(data) {
  try {
    if (data) localStorage.setItem(KEY, JSON.stringify(data));
    else localStorage.removeItem(KEY);
  } catch {
    // storage blocked: the game just won't survive a reload
  }
}
/** Forget the game against the computer. */
export const forgetLocal = () => store(null);

/** The computer's name at a level, e.g. "Computer (Hard)". */
export const botName = (level) => `Computer (${LEVELS[level]?.label ?? 'Medium'})`;

/**
 * Start a new game against the computer at `level` ('easy' | 'medium' | 'hard') with game options
 * (protocol.js cleanOptions; there's no turn timer), replacing any saved one.
 */
export function startLocal(name, level, options) {
  const now = Date.now();
  let s = S.createSession({ code: 'CPU', name, options: { ...options, timer: 0 }, token: 'you', now });
  s = S.join(s, { seat: BOT, name: botName(level), token: 'cpu', connected: [true, false], now });
  s = S.logEvents(s, [{ type: 'new-game', gameNo: s.gameNo }]);
  store({ session: s, level });
}

/** Ask the engine (in its worker) for a decision; resolves with its answer. */
function createBrain(level) {
  const worker = new Worker(new URL('./bot/worker.js', import.meta.url), { type: 'module' });
  const waiting = new Map();
  let id = 0;
  worker.onmessage = (e) => {
    const w = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.error) w?.reject(new Error(e.data.error));
    else w?.resolve(e.data.result);
  };
  const ask = (kind) => (g, p, need) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, { resolve, reject });
      worker.postMessage({ id, kind, g, p, level, need });
    });
  return {
    play: ask('play'),
    double: ask('double'),
    take: ask('take'),
    beaver: ask('beaver'),
    acceptResign: ask('acceptResign'),
    close: () => worker.terminate(),
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * "Connect" to the saved game against the computer. Same shape as net.js connect(): `onMessage`
 * gets the server's messages, `onStatus` 'open'; returns { send(msg), close() }.
 */
export function connectLocal({ onMessage, onStatus }) {
  const saved = savedLocal();
  let session = saved?.session ?? null;
  if (session) session = S.setAvatar(S.setAvatar(session, 0, savedAvatar()), BOT, BOT_AVATAR);
  const brain = createBrain(saved?.level ?? 'medium');
  let version = 0; // bumped on every change, so a computer turn in progress notices the player acting
  let closed = false;
  let busy = false;
  let passTimer = null; // the next tick (see schedule)
  let tieAt = 0; // when the last opening roll tied (the computer waits to roll again, as the player does)
  const connected = [true, true];
  // Messages arrive a moment later, as from a server: the game screen notes an action as pending
  // after sending it, so its answer mustn't come back inside send().
  const deliver = (msg) => queueMicrotask(() => !closed && onMessage(msg));

  /** Save, and send the player the new state with what happened. */
  function changed(events, ack) {
    version++;
    if (events.some((e) => e.type === 'opening-tie')) tieAt = Date.now();
    store({ session, level: saved.level });
    const msg = { type: 'state', state: S.viewFor(session, 0, connected, Date.now()), events };
    if (ack !== undefined) msg.ack = ack;
    deliver(msg);
    schedule();
  }

  /** Apply one message from `seat` (the player's or the computer's) to the session. */
  function handle(seat, msg) {
    const now = Date.now();
    if (msg.type === 'action') {
      const r = S.act(session, seat, msg.action, { now, rng });
      session = S.logEvents(r.session, r.events);
      return changed(r.events, seat === 0 ? msg.seq : undefined);
    }
    if (msg.type === 'pause') {
      const r = S.pause(session, seat, msg.what, { now });
      session = S.logEvents(r.session, r.events);
      return changed(r.events);
    }
    if (msg.type === 'ready') {
      const r = S.ready(session, seat, { options: msg.options, now });
      session = S.logEvents(r.session, r.events);
      return changed(r.events);
    }
    if (msg.type === 'chat') {
      const r = S.chat(session, seat, msg.text, { now });
      session = r.session;
      store({ session, level: saved.level });
      return deliver({ type: 'chat', message: r.message });
    }
    if (msg.type === 'avatar') {
      session = S.setAvatar(session, seat, msg.avatar);
      return changed([{ type: 'presence' }]);
    }
    if (msg.type === 'react') {
      session = S.react(session, seat, msg.emoji, { now });
      return deliver({ type: 'reaction', seat, emoji: msg.emoji });
    }
    throw new S.SessionError('Unknown message');
  }

  /**
   * Whatever's due next: a turn the game played by itself ending, or a timer running out (as the
   * server's alarm), and the computer's turn.
   */
  function schedule() {
    clearTimeout(passTimer);
    if (closed || !session) return;
    const due = [session.autoPassAt, session.clock?.deadline].filter((t) => t !== null && t !== undefined);
    if (due.length) {
      passTimer = setTimeout(
        () => {
          const r = S.tick(session, { now: Date.now(), rng });
          if (r.session === session) return;
          session = S.logEvents(r.session, r.events);
          changed(r.events);
        },
        Math.max(0, Math.min(...due) - Date.now()),
      );
    }
    computerTurn();
  }

  /** Let the computer do whatever it has to now, a step at a time with pauses. */
  async function computerTurn() {
    if (busy || closed) return;
    busy = true;
    let acted = false;
    const versionAt = version;
    try {
      const start = version;
      const began = Date.now();
      const steps = await botStep(session, BOT, brain);
      if (!steps.length || closed || version !== start) return;
      const g = session.game;
      // Answering takes a moment; moving waits for its dice to land first.
      const first =
        g.phase === 'doubled' || g.resign ? PAUSE.answer : g.phase === 'moving' ? PAUSE.landed : PAUSE.think;
      // (After a tie, not before the player has seen it.)
      await wait(Math.max(0, first - (Date.now() - began), tieAt + TIE_PAUSE_MS - Date.now()));
      for (const [i, msg] of steps.entries()) {
        if (closed || version !== start + i) return; // the player did something meanwhile: rethink
        if (!stillValid(session, msg)) return; // e.g. the game made that (forced) move itself: rethink
        handle(BOT, msg);
        acted = true;
        const next = steps[i + 1];
        if (next) await wait(next.action?.type === 'confirm' ? PAUSE.confirm : PAUSE.move);
      }
    } catch (e) {
      console.error(e);
    } finally {
      busy = false;
      // After acting (or being interrupted), see if there's more to do: e.g. it rolled, now it moves.
      // (In finally: the returns above must come here too.)
      if (!closed && (acted || version !== versionAt)) setTimeout(computerTurn, 0);
    }
  }

  queueMicrotask(() => {
    if (!session) {
      onMessage({ type: 'error', code: 'not-found', message: 'There is no game against the computer' });
      return;
    }
    onStatus('open');
    onMessage({
      type: 'welcome',
      seat: 0,
      token: 'you',
      state: S.viewFor(session, 0, connected, Date.now()),
      chat: session.chat,
      log: session.log ?? [],
    });
    schedule();
  });

  return {
    send(msg) {
      if (!session || closed) return false;
      try {
        handle(0, msg);
      } catch (e) {
        if (e instanceof S.SessionError || e instanceof S.RuleError)
          onMessage({ type: 'error', code: 'refused', message: e.message, ack: msg.seq });
        else throw e;
      }
      return true;
    },
    close() {
      closed = true;
      clearTimeout(passTimer);
      brain.close();
    },
  };
}
