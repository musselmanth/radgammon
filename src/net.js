// The connection to a session: a WebSocket that reconnects by itself (with backoff) and sends
// 'hello' with the saved token each time, so the server resends the full state. See
// shared/protocol.js for the messages.
import { savedSession, savedName, savedAvatar } from './store.js';
import { pushSubscription } from './notify.js';

const PING_MS = 25_000;

/** Create a session on the server. Returns { code, seat, token } or throws with the server's message. */
export async function createSession(name, options) {
  const res = await fetch('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, options }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not create the session');
  return body;
}

/**
 * Connect to session `code`. `onMessage(msg)` gets every server message; `onStatus(status)` gets
 * 'connecting' | 'open' | 'closed'. Returns { send(msg), close() }.
 */
export function connect(code, { onMessage, onStatus }) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}/api/session/${code}/ws`;
  let ws = null;
  let retry = 0;
  let stopped = false;
  let pinger = null;
  let retryTimer = null;

  const open = () => {
    onStatus('connecting');
    ws = new WebSocket(url);
    ws.onopen = () => {
      retry = 0;
      onStatus('open');
      ws.send(
        JSON.stringify({
          type: 'hello',
          token: savedSession(code)?.token ?? null,
          name: savedName() || null,
          avatar: savedAvatar(),
          // For turn notifications: whether the page is showing, and this device's subscription.
          visible: document.visibilityState === 'visible',
          push: pushSubscription(),
        }),
      );
      pinger = setInterval(() => ws.readyState === 1 && ws.send('ping'), PING_MS);
    };
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      try {
        onMessage(JSON.parse(e.data));
      } catch (err) {
        console.error(err);
      }
    };
    ws.onclose = (e) => {
      clearInterval(pinger);
      onStatus('closed');
      if (stopped || e.code === 4004) return; // 4004: the session doesn't exist
      // Back off 0.5s, 1s, 2s ... up to 10s, with a little jitter.
      const wait = Math.min(10_000, 500 * 2 ** retry++) * (0.8 + Math.random() * 0.4);
      retryTimer = setTimeout(open, wait);
    };
  };

  // Reconnect straight away when the page comes back (phones drop sockets in the background).
  const wake = () => {
    if (document.visibilityState === 'visible' && ws && ws.readyState === 3 && !stopped) {
      clearTimeout(retryTimer);
      retry = 0;
      open();
    }
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  open();

  return {
    /** Send a message; false when not connected (it's dropped, not queued). */
    send(msg) {
      if (!ws || ws.readyState !== 1) return false;
      ws.send(JSON.stringify(msg));
      return true;
    },
    close() {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pinger);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      ws?.close();
    },
  };
}
