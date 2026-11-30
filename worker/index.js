/*
 * The Worker: routes /api/* requests; everything else is the static site (see wrangler.jsonc).
 *   GET /api/health              -> "ok"
 *   GET /api/session/:code/ws    -> WebSocket to that session's Durable Object
 * Phase 2 fills in the Session object (players, game, score, chat, timer).
 */
import { DurableObject } from 'cloudflare:workers';

const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/; // session codes: 6 characters, no 0/O/1/I lookalikes

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') return new Response('ok');
    const m = url.pathname.match(/^\/api\/session\/([^/]+)\/ws$/);
    if (m) {
      const code = m[1].toUpperCase();
      if (!CODE_RE.test(code)) return new Response('Bad session code', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket', { status: 426 });
      }
      return env.SESSIONS.getByName(code).fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};

/** One session between two players. Stub for now: accepts sockets and echoes messages. */
export class Session extends DurableObject {
  async fetch() {
    const pair = new WebSocketPair();
    // Hibernation API: the object can sleep between messages without dropping the socket.
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, message) {
    ws.send(JSON.stringify({ type: 'echo', message: String(message) }));
  }

  async webSocketClose(ws, code) {
    ws.close(code, 'closing');
  }
}
