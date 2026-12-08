/*
 * The Lobby Durable Object (one for the whole site): every open Radgammon page keeps a hibernating
 * WebSocket here (src/lobby.js). It counts who's online, in a game and looking for one, and pairs
 * players looking for a game with strangers (rules in shared/matchmaking.js): when two agree, it
 * creates a session for them (Session.create + seatGuest) and sends each their seat.
 *
 * Messages from a page:  { type: 'hello', id, status }   id: a random id per browser; status:
 *                                                        'home' | 'playing' | 'computer' | 'waiting'
 *                        { type: 'status', status }
 *                        { type: 'seek', name, formats, timers }   start (or change) looking
 *                        { type: 'cancel' }
 * Messages to a page:    { type: 'counts', online, inGame, looking }
 *                        { type: 'seeking', since } | { type: 'cancelled' }
 *                        { type: 'matched', code, token, seat, opponent, options }
 *                        { type: 'error', message }
 * Each socket's attachment (kept through hibernation): { id, status, seek, name, since }.
 * It also keeps the site's VAPID key pair for Web Push (vapidKeys; webpush.js).
 */
import { DurableObject } from 'cloudflare:workers';
import { cleanSeek, findPartner, agreedOptions, presenceCounts } from '../shared/matchmaking.js';
import { cleanName, randomCode } from '../shared/protocol.js';
import { makeVapidKeys } from './webpush.js';

const STATUSES = ['home', 'playing', 'computer', 'waiting'];
const COUNTS_DELAY = 400; // ms: changes arriving together send one update

const send = (ws, msg) => {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // closed meanwhile
  }
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.countsTimer = null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** RPC: the site's VAPID key pair for Web Push, made the first time it's asked for. */
  async vapidKeys() {
    let keys = await this.ctx.storage.get('vapid');
    if (!keys) {
      keys = await makeVapidKeys();
      await this.ctx.storage.put('vapid', keys);
    }
    return keys;
  }

  /** A page connecting. */
  async fetch() {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ id: null, status: 'home', seek: null });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const a = ws.deserializeAttachment() ?? {};
    if (msg.type === 'hello') {
      a.id = typeof msg.id === 'string' ? msg.id.slice(0, 40) : null;
      if (STATUSES.includes(msg.status)) a.status = msg.status;
      ws.serializeAttachment(a);
      send(ws, { type: 'counts', ...this.counts() });
      return this.countsSoon();
    }
    if (msg.type === 'status' && STATUSES.includes(msg.status)) {
      a.status = msg.status;
      ws.serializeAttachment(a);
      return this.countsSoon();
    }
    if (msg.type === 'cancel') {
      a.seek = null;
      ws.serializeAttachment(a);
      send(ws, { type: 'cancelled' });
      return this.countsSoon();
    }
    if (msg.type === 'seek') {
      const seek = cleanSeek(msg);
      const name = cleanName(msg.name);
      if (!seek || !name || !a.id)
        return send(ws, { type: 'error', message: 'Pick at least one format and one timer' });
      a.seek = seek;
      a.name = name;
      a.since ??= Date.now(); // changing the choices keeps your place in the queue
      ws.serializeAttachment(a);
      send(ws, { type: 'seeking', since: a.since });
      await this.pair(ws);
      return this.countsSoon();
    }
  }

  async webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 ? 1000 : code, 'closing');
    } catch {
      // already closed
    }
    this.countsSoon();
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1011);
  }

  /** Every open socket with its attachment. */
  sockets() {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === 1)
      .map((ws) => ({ ws, ...(ws.deserializeAttachment() ?? {}) }));
  }

  counts() {
    return presenceCounts(this.sockets().map((s) => ({ id: s.id, status: s.status, seeking: !!s.seek })));
  }

  /** Send everyone the counts shortly (changes arriving together send one update). */
  countsSoon() {
    if (this.countsTimer) return;
    this.countsTimer = setTimeout(() => {
      this.countsTimer = null;
      const msg = { type: 'counts', ...this.counts() };
      for (const s of this.sockets()) send(s.ws, msg);
    }, COUNTS_DELAY);
  }

  /** Pair the socket `ws` (just started looking) with whoever fits and has waited longest. */
  async pair(ws) {
    const all = this.sockets();
    const me = all.find((s) => s.ws === ws);
    const partner = findPartner(
      all.filter((s) => s.seek && s.ws !== ws),
      me,
    );
    if (!partner) return;
    const options = agreedOptions(partner.seek, me.seek);
    // Out of the queue before the awaits below, so nobody else pairs with either meanwhile.
    const clear = (s) => s.ws.serializeAttachment({ id: s.id, status: s.status, seek: null });
    clear(me);
    clear(partner);
    try {
      // The one who waited longest is seat 0 (the host, who chooses rematch formats).
      const [host, guest] = [partner, me];
      let code = null;
      let hostToken = null;
      for (let i = 0; i < 5 && !code; i++) {
        const c = randomCode();
        const r = await this.env.SESSIONS.getByName(c).create({
          code: c,
          name: host.name,
          options,
          matched: true,
        });
        if (r.ok) [code, hostToken] = [c, r.token];
      }
      if (!code) throw new Error('No free code');
      const g = await this.env.SESSIONS.getByName(code).seatGuest({ name: guest.name });
      if (!g.ok) throw new Error(g.error);
      send(host.ws, { type: 'matched', code, token: hostToken, seat: 0, opponent: guest.name, options });
      send(guest.ws, { type: 'matched', code, token: g.token, seat: 1, opponent: host.name, options });
    } catch (e) {
      console.error(e);
      // Back in the queue as they were; tell them something went wrong.
      for (const s of [me, partner]) {
        s.ws.serializeAttachment({ id: s.id, status: s.status, seek: s.seek, name: s.name, since: s.since });
        send(s.ws, { type: 'error', message: "Couldn't start the game. Still looking…" });
      }
    }
  }
}
