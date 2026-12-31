/*
 * Syncing a player's things across their devices with a sync code (no accounts): their name,
 * their saved games (each one's seat token, so another device can carry on as them) and their
 * play settings. Each device sends what it has; the server merges it into what the code already
 * holds and sends the result back. Merging keeps the newer of each thing (by its `at` time), so
 * nothing is lost and devices syncing at the same moment can't undo each other.
 *
 * The data: { name: { value, at }, prefs: { [setting]: { value, at } },
 *             sessions: { [code]: { token, seat, opponent, score, at, over, ended } } }
 * `over`: ended by a player, kept to look back at. `ended`: gone; it stays in the list marked
 * so syncing removes it everywhere.
 */
import { CODE_RE, cleanName } from './protocol.js';

export const SYNC_PREFS = ['autoConfirm', 'singleTap', 'sound', 'theme', 'avatar']; // settings that sync

/** Whether `v` is a value setting `k` can have: the theme and avatar are short ids, the rest on/off. */
export const prefValue = (k, v) =>
  k === 'theme' || k === 'avatar' ? typeof v === 'string' && /^[a-z]{1,16}$/.test(v) : typeof v === 'boolean';
export const SYNC_SESSIONS = 60; // saved games kept, the most recently played
export const SYNC_CODE_LENGTH = 8;

/** Nothing synced yet. */
export const emptySync = () => ({ name: null, prefs: {}, sessions: {} });

const time = (t) => (Number.isFinite(t) && t > 0 ? t : 0);
const short = (s, n) => (typeof s === 'string' ? s.slice(0, n) : null);

/** Sync data from a device, checked and trimmed: anything malformed is dropped. */
export function cleanSync(d) {
  const out = emptySync();
  if (!d || typeof d !== 'object') return out;
  const name = cleanName(d.name?.value);
  if (name) out.name = { value: name, at: time(d.name.at) };
  for (const k of SYNC_PREFS) {
    const p = d.prefs?.[k];
    if (p && prefValue(k, p.value)) out.prefs[k] = { value: p.value, at: time(p.at) };
  }
  for (const [code, s] of Object.entries(d.sessions ?? {})) {
    if (!CODE_RE.test(code) || !s || typeof s.token !== 'string' || ![0, 1].includes(s.seat)) continue;
    out.sessions[code] = {
      token: s.token.slice(0, 64),
      seat: s.seat,
      opponent: short(s.opponent, 20),
      score: short(s.score, 20),
      at: time(s.at),
      ...(s.over === true ? { over: true } : {}),
      ...(s.ended === true ? { ended: true } : {}),
    };
  }
  return out;
}

/** The newer of two { at } things (a when tied), or whichever exists. */
const newer = (a, b) => (!a ? b : !b ? a : b.at > a.at ? b : a);

/** Merge two sets of sync data: the newer of each thing wins; the most recent saved games are kept. */
export function mergeSync(a, b) {
  const x = cleanSync(a);
  const y = cleanSync(b);
  const out = emptySync();
  out.name = newer(x.name, y.name);
  for (const k of SYNC_PREFS) {
    const p = newer(x.prefs[k], y.prefs[k]);
    if (p) out.prefs[k] = p;
  }
  const codes = new Set([...Object.keys(x.sessions), ...Object.keys(y.sessions)]);
  const all = [...codes].map((c) => [c, newer(x.sessions[c], y.sessions[c])]);
  all.sort((p, q) => q[1].at - p[1].at);
  out.sessions = Object.fromEntries(all.slice(0, SYNC_SESSIONS));
  return out;
}

/** A sync code as people read it: "K7Q4 MX2P". */
export const prettySyncCode = (code) => `${code.slice(0, 4)} ${code.slice(4)}`;

/** The sync code in what someone typed (any case, spaces or dashes), or null. */
export function parseSyncCode(input) {
  const c = String(input ?? '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
  return /^[A-HJ-NP-Z2-9]{8}$/.test(c) ? c : null;
}
