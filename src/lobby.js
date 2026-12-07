// The connection to the Lobby (worker/lobby.js), kept open on every page: it reports what this page
// is doing (home, playing someone, playing the computer, waiting) for the online counts, and runs
// the search for an opponent (matchmaking with strangers). The search carries on across pages (e.g.
// while playing the computer): a bar at the bottom says it's still looking, with Cancel. It also
// survives a reload or a dropped connection for a while. When a match is found, `onMatched` (from
// main.js) takes the player to the game.
import { h } from './dom.js';
import { savedName } from './store.js';
import { seekText } from '../shared/matchmaking.js';

const ID_KEY = 'radgammon.client'; // a random id for this browser, so several tabs count once
const SEEK_KEY = 'radgammon.seek'; // { formats, timers, active, at }: the choices, and whether looking
const RESUME_MS = 10 * 60 * 1000; // a search is picked up again after a reload within this long
const PING_MS = 25_000;

let ws = null;
let status = 'home';
let counts = null; // { online, inGame, looking } once known
let since = null; // when the search started (server time), while looking
let lastError = null;
let handlers = {};
const listeners = new Set();
const bar = h('div', { class: 'seekbar', role: 'status', hidden: true });

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, v) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage blocked
  }
};

function clientId() {
  let id = read(ID_KEY, null);
  if (!id) write(ID_KEY, (id = crypto.randomUUID()));
  return id;
}

/** The player's saved choices for finding a match (what they'd play), and whether they're looking. */
export const seekPrefs = () => read(SEEK_KEY, { formats: [5, 7], timers: [0, 60], active: false, at: 0 });

/** The lobby's state for the pages: { counts, seeking, since, seek, error }. */
export const lobbyState = () => ({
  counts,
  seeking: seekPrefs().active,
  since,
  seek: seekPrefs(),
  error: lastError,
});

/** Call fn() when the counts or the search change. Returns a function to stop. */
export function onLobbyChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => {
  drawBar();
  listeners.forEach((fn) => fn());
};

function sendMsg(msg) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
}

/** Start looking for an opponent with these choices ({ formats, timers }), or change them. */
export function seek({ formats, timers }) {
  write(SEEK_KEY, { formats, timers, active: true, at: Date.now() });
  lastError = null;
  sendMsg({ type: 'seek', name: savedName(), formats, timers });
  changed();
}

/** Stop looking. */
export function cancelSeek() {
  write(SEEK_KEY, { ...seekPrefs(), active: false });
  since = null;
  sendMsg({ type: 'cancel' });
  changed();
}

/** What this page is doing: 'home' | 'playing' | 'computer' | 'waiting'. */
export function setStatus(s) {
  if (s === status) return;
  status = s;
  sendMsg({ type: 'status', status });
  drawBar();
}

/** The bar at the bottom while looking on another page (not the waiting page, not in a game). */
function drawBar() {
  const show = seekPrefs().active && status !== 'waiting' && status !== 'playing';
  bar.hidden = !show;
  if (!show) return;
  bar.replaceChildren(
    h('span', { class: 'pulse', 'aria-hidden': 'true' }),
    h(
      'a',
      { href: '/find', onclick: (e) => (e.preventDefault(), handlers.go?.('/find')) },
      'Looking for an opponent…',
    ),
    h('button', { type: 'button', onclick: () => cancelSeek() }, 'Cancel'),
  );
}

/** Connect (once, at startup). `go(path)` navigates; `onMatched(msg)` gets a found game. */
export function startLobby({ go, onMatched }) {
  handlers = { go, onMatched };
  document.body.append(bar);
  let retry = 0;
  let pinger = null;
  const open = () => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/api/lobby/ws`);
    ws.onopen = () => {
      retry = 0;
      sendMsg({ type: 'hello', id: clientId(), status });
      // Carry on looking after a reload or reconnect (if it wasn't long ago).
      const p = seekPrefs();
      if (p.active && Date.now() - p.at < RESUME_MS) seek(p);
      else if (p.active) cancelSeek();
      pinger = setInterval(() => ws.readyState === 1 && ws.send('ping'), PING_MS);
    };
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'counts') counts = { online: msg.online, inGame: msg.inGame, looking: msg.looking };
      else if (msg.type === 'seeking') since = msg.since;
      else if (msg.type === 'cancelled') since = null;
      else if (msg.type === 'error') lastError = msg.message;
      else if (msg.type === 'matched') {
        write(SEEK_KEY, { ...seekPrefs(), active: false });
        since = null;
        handlers.onMatched?.(msg);
      }
      changed();
    };
    ws.onclose = () => {
      clearInterval(pinger);
      counts = null;
      changed();
      setTimeout(open, Math.min(15_000, 1000 * 2 ** retry++) * (0.8 + Math.random() * 0.4));
    };
  };
  open();
  // Phones drop sockets in the background: reconnect straight away when the page comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ws?.readyState === 3) {
      retry = 0;
      open();
    }
  });
}

/** The counts in words: "12 online · 4 in a game · 1 looking for a match". */
export function countsText(c = counts) {
  if (!c) return '';
  const parts = [`${c.online} online`, `${c.inGame} in a game`];
  if (c.looking) parts.push(`${c.looking} looking for a match`);
  return parts.join(' · ');
}

export { seekText };
