// This browser's saved sessions (code -> seat token and a summary for the home screen) and the
// player's name and settings, in localStorage. Every access is guarded: storage can be missing or blocked.

const KEY = 'radgammon.sessions';
const NAME_KEY = 'radgammon.name';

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

/** All saved sessions, most recently played first: [{ code, token, seat, opponent, score, at }]. */
export function savedSessions() {
  const all = read(KEY, {});
  return Object.entries(all)
    .map(([code, s]) => ({ code, ...s }))
    .sort((a, b) => b.at - a.at);
}

/** The saved session for a code, or null. */
export const savedSession = (code) => read(KEY, {})[code] ?? null;

/** Save or update a session's details (merged with what's there). */
export function saveSession(code, details) {
  const all = read(KEY, {});
  all[code] = { ...all[code], ...details, at: Date.now() };
  write(KEY, all);
}

/** Forget a session (e.g. it no longer exists on the server). */
export function forgetSession(code) {
  const all = read(KEY, {});
  delete all[code];
  write(KEY, all);
}

/** The name this browser last played under. */
export const savedName = () => read(NAME_KEY, '');
export const saveName = (name) => write(NAME_KEY, name);

/** A saved setting (e.g. auto-confirm), or `fallback`. */
export const pref = (name, fallback) => read(`radgammon.pref.${name}`, fallback);
export const setPref = (name, value) => write(`radgammon.pref.${name}`, value);
