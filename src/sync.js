// Settings > Sync: keep your name, saved games and play settings the same on all your devices with
// a sync code (no accounts), like the Parcels project.
//   Start syncing:      this device's things go to the server, which keeps them under a new
//                       8-character code (e.g. K7Q4 MX2P). The code is remembered here.
//   I have a sync code: enter the code on another device to sync it too.
//   Syncing:            the device sends what it has and gets back everything from every device on
//                       that code, merged (shared/sync.js: the newer of each thing wins).
// It syncs when the page opens, when it comes back into view, when Settings opens, and a moment
// after anything that syncs changes here. Offline, it quietly tries again next time.
// Note: a sync code lets a device open your games as you (it carries their seat keys).
import { syncSnapshot, applySync, onStoreChange } from './store.js';

const SYNC_KEY = 'radgammon.sync'; // { code, at }: this device's sync code and when it last synced
const listeners = new Set();

/** This device's sync state: { code, at } or null when it isn't syncing. */
export function syncState() {
  try {
    return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null');
  } catch {
    return null;
  }
}
function store(s) {
  try {
    if (s) localStorage.setItem(SYNC_KEY, JSON.stringify(s));
    else localStorage.removeItem(SYNC_KEY);
  } catch {
    // storage blocked: syncing just won't stick
  }
  listeners.forEach((fn) => fn());
}

/** Call fn() when the sync state changes (started, synced, stopped). Returns a function to stop. */
export function onSyncChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** POST JSON; resolves to the reply, or throws with the server's message. */
async function post(path, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const reply = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Object.assign(new Error(reply.error || 'Something went wrong. Try again.'), { status: r.status });
  return reply;
}

/** Take in synced data; tell the page if anything changed (the name, a setting, saved games). */
function take(data) {
  if (applySync(data)) window.dispatchEvent(new CustomEvent('radgammon:synced'));
}

let running = null; // the sync in flight, so triggers that arrive together share it

/** Sync now. Resolves when done; throws (for Settings to show) only when `loud`. */
export function syncNow(loud = false) {
  const s = syncState();
  if (!s) return Promise.resolve();
  if (running) return running;
  running = (async () => {
    try {
      const { data } = await post('/api/sync', { code: s.code, data: syncSnapshot() });
      if (syncState()?.code !== s.code) return; // stopped while it ran
      take(data);
      store({ code: s.code, at: Date.now() });
    } catch (e) {
      if (e.status === 404) store(null); // the code is gone: this device stops syncing
      if (loud) throw e;
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Start syncing this device under a new code. Resolves to the code. */
export async function startSync() {
  const { code, data } = await post('/api/sync/start', { data: syncSnapshot() });
  take(data);
  store({ code, at: Date.now() });
  return code;
}

/** Sync this device with an existing code (from another device). Throws if it isn't found. */
export async function joinSync(code) {
  const { data } = await post('/api/sync', { code, data: syncSnapshot() });
  take(data);
  store({ code, at: Date.now() });
}

/** Stop syncing this device (the other devices and the code carry on). */
export const stopSync = () => store(null);

// Sync on opening, on coming back into view, and shortly after changes here.
let soon = 0;
onStoreChange(() => {
  clearTimeout(soon);
  soon = setTimeout(() => syncNow(), 1500);
});
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
syncNow();
