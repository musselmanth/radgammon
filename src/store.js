// This browser's saved sessions (code -> seat token and a summary for the home screen) and the
// player's name and settings, in localStorage. Every access is guarded: storage can be missing or
// blocked. Changes are timestamped and announced, so sync.js can keep them the same across the
// player's devices (syncSnapshot / applySync).
import { SYNC_PREFS, prefValue } from '../shared/sync.js';
import { AVATARS } from '../shared/protocol.js';

const KEY = 'radgammon.sessions';
const NAME_KEY = 'radgammon.name';
const META_KEY = 'radgammon.meta'; // { nameAt, prefAt: { [setting]: time } }: when each was last set
const listeners = new Set();

/** Call fn() whenever a session, the name or a setting changes here. Returns a function to stop. */
export function onStoreChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn());

/** Read JSON from localStorage, or `fallback` when it's missing, broken or blocked. */
function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

/** Write JSON to localStorage, quietly doing nothing when storage is blocked. */
function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private mode or storage full: reconnecting just won't be automatic
  }
}

/*
 * A saved session: { token, seat, opponent, score, at, over, ended }. `over`: a player ended it
 * and it's kept on the server to look back at (listed under Ended sessions). `ended`: it's gone
 * (deleted, expired, or removed from the list) and is hidden; kept only so syncing removes it
 * from the player's other devices too.
 */

/** Saved sessions with `keep(s)`, most recently played first: [{ code, ...details }]. */
function listSessions(keep) {
  const all = read(KEY, {});
  return Object.entries(all)
    .filter(([, s]) => !s.ended && keep(s))
    .map(([code, s]) => ({ code, ...s }))
    .sort((a, b) => b.at - a.at);
}

/** The sessions still being played. */
export const savedSessions = () => listSessions((s) => !s.over);

/** The sessions a player has ended (still there to look back at). */
export const endedSessions = () => listSessions((s) => s.over);

/** The saved session for a code (also an ended one, to look back at), or null once it's gone. */
export const savedSession = (code) => {
  const s = read(KEY, {})[code];
  return s && !s.ended ? s : null;
};

/** Save or update a session's details (merged with what's there). */
export function saveSession(code, details) {
  const all = read(KEY, {});
  const next = { ...all[code], ...details };
  const before = all[code];
  // Only a real change counts as newer (state updates re-save the same details all the time).
  if (before && Object.keys(next).every((k) => k === 'at' || next[k] === before[k])) return;
  all[code] = { ...next, at: Date.now() };
  write(KEY, all);
  changed();
}

/** Forget a session (it no longer exists on the server, or the player removed it from the list). */
export function forgetSession(code) {
  const all = read(KEY, {});
  if (!all[code] || all[code].ended) return;
  // Kept as ended (not deleted), so syncing tells the player's other devices instead of bringing it back.
  all[code] = { ...all[code], ended: true, at: Date.now() };
  write(KEY, all);
  changed();
}

/** The name this browser last played under. */
export const savedName = () => read(NAME_KEY, '');
export function saveName(name) {
  if (name === savedName()) return;
  write(NAME_KEY, name);
  write(META_KEY, { ...meta(), nameAt: Date.now() });
  changed();
}

/** A saved setting (e.g. auto-confirm), or `fallback`. */
export const pref = (name, fallback) => read(`radgammon.pref.${name}`, fallback);
export function setPref(name, value) {
  write(`radgammon.pref.${name}`, value);
  if (SYNC_PREFS.includes(name)) {
    const m = meta();
    write(META_KEY, { ...m, prefAt: { ...m.prefAt, [name]: Date.now() } });
    changed();
  }
}

const LOOK_KEY = 'radgammon.avatar'; // the beaver given to a player who hasn't picked one

/**
 * The player's beaver (shared/protocol.js AVATARS): the one they picked (a setting, 'avatar'), or
 * until then a random one kept for this browser. That one doesn't sync, so it never replaces one
 * picked on another device.
 */
export function savedAvatar() {
  const picked = pref('avatar', null);
  if (AVATARS.includes(picked)) return picked;
  let given = read(LOOK_KEY, null);
  if (!AVATARS.includes(given)) {
    given = AVATARS[Math.floor(Math.random() * AVATARS.length)];
    write(LOOK_KEY, given);
  }
  return given;
}

const meta = () => ({ nameAt: 0, prefAt: {}, ...read(META_KEY, {}) });

/** This browser's name, settings and saved games, in the form sync.js sends (shared/sync.js). */
export function syncSnapshot() {
  const m = meta();
  const name = savedName();
  const prefs = {};
  for (const k of SYNC_PREFS) {
    const v = pref(k, undefined);
    if (prefValue(k, v)) prefs[k] = { value: v, at: m.prefAt?.[k] ?? 0 };
  }
  return { name: name ? { value: name, at: m.nameAt } : null, prefs, sessions: read(KEY, {}) };
}

/**
 * Take in synced data (already merged with this browser's): newer names, settings and saved games
 * replace what's here. Returns whether anything changed.
 */
export function applySync(data) {
  const m = meta();
  let any = false;
  if (data.name && data.name.at > m.nameAt && data.name.value !== savedName()) {
    write(NAME_KEY, data.name.value);
    m.nameAt = data.name.at;
    any = true;
  }
  for (const [k, p] of Object.entries(data.prefs ?? {})) {
    if (p.at > (m.prefAt?.[k] ?? 0) && p.value !== pref(k, undefined)) {
      write(`radgammon.pref.${k}`, p.value);
      m.prefAt = { ...m.prefAt, [k]: p.at };
      any = true;
    }
  }
  write(META_KEY, m);
  const all = read(KEY, {});
  for (const [code, s] of Object.entries(data.sessions ?? {})) {
    if (!all[code] || s.at > (all[code].at ?? 0)) {
      all[code] = s;
      any = true;
    }
  }
  write(KEY, all);
  return any;
}
