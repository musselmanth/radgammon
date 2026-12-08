/*
 * The Lobby Durable Object (one for the whole site): every open Radgammon page keeps a hibernating
 * WebSocket here (src/lobby.js). It counts who's online, in a game and looking for one, and pairs
 * players looking for a game with strangers (rules in shared/matchmaking.js): when two agree, it
 * creates a session for them on a game server near the one who waited longest (Games.create +
 * seatGuest; worker/shards.js) and sends each their seat.
 * Kept cheap however many are online: the counts go only to pages showing them (home and waiting),
 * at most every COUNTS_EVERY and only when they've changed, from an alarm, so the object can
 * hibernate in between (sending every change to everyone would grow with the square of the
 * number online). Pages ping rarely, and tabs left in the background disconnect (src/lobby.js).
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
 * Each socket's attachment (kept through hibernation): { id, status, region, seek, name, since };
 * region (worker/shards.js) comes from the Worker, in the URL.
 * It also keeps the site's VAPID key pair for Web Push (vapidKeys; webpush.js).
 */
import { DurableObject } from 'cloudflare:workers';
import { cleanSeek, findPartner, agreedOptions, presenceCounts } from '../shared/matchmaking.js';
import { cleanName, randomCode } from '../shared/protocol.js';
import { makeVapidKeys } from './webpush.js';
import { REGIONS, codeInRegion, gameServer } from './shards.js';

const STATUSES = ['home', 'playing', 'computer', 'waiting'];
const SHOWS_COUNTS = new Set(['home', 'waiting']); // the screens that show them
const COUNTS_EVERY = 15_000; // ms: the counts are sent at most this often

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
    this.lastCounts = null; // { online, inGame, looking, at } as last worked out
    this.sentCounts = null; // JSON of the counts last sent to everyone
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
  async fetch(request) {
    const region = new URL(request.url).searchParams.get('region');
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({
      id: null,
      status: 'home',
      region: REGIONS.includes(region) ? region : 'enam',
      seek: null,
    });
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
      if (SHOWS_COUNTS.has(a.status)) send(ws, { type: 'counts', ...this.counts() });
      return this.countsSoon();
    }
    if (msg.type === 'status' && STATUSES.includes(msg.status)) {
      a.status = msg.status;
      ws.serializeAttachment(a);
      if (SHOWS_COUNTS.has(a.status)) send(ws, { type: 'counts', ...this.counts() });
      return this.countsSoon();
    }
    if (msg.type === 'cancel') {
      a.seek = null;
      ws.serializeAttachment(a);
      this.lastCounts = null; // (rare: count afresh, so the waiting page shows it)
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
      this.lastCounts = null;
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
    await this.countsSoon();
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

  /**
   * The counts ({ online, inGame, looking }). Going through every socket takes a while with many
   * online, so a page arriving gets them as worked out in the last few seconds.
   */
  counts(fresh = false) {
    const now = Date.now();
    if (fresh || !this.lastCounts || now - this.lastCounts.at > 5000) {
      const c = presenceCounts(
        this.sockets().map((s) => ({ id: s.id, status: s.status, seeking: !!s.seek })),
      );
      this.lastCounts = { ...c, at: now };
    }
    const { at, ...c } = this.lastCounts;
    return c;
  }

  /** Something changed the counts: send them out within COUNTS_EVERY, unless that's already due. */
  async countsSoon() {
    if ((await this.ctx.storage.getAlarm()) == null)
      await this.ctx.storage.setAlarm(Date.now() + COUNTS_EVERY);
  }

  /** Send the counts to the pages showing them, if they've changed since last time. */
  async alarm() {
    const counts = this.counts(true);
    const json = JSON.stringify(counts);
    if (json === this.sentCounts) return;
    this.sentCounts = json;
    const msg = JSON.stringify({ type: 'counts', ...counts });
    for (const s of this.sockets()) {
      if (!SHOWS_COUNTS.has(s.status)) continue;
      try {
        s.ws.send(msg);
      } catch {
        // closed meanwhile
      }
    }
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
    const keep = ({ ws, ...a }) => a; // a socket's attachment, from sockets()
    const clear = (s) => s.ws.serializeAttachment({ ...keep(s), seek: null });
    clear(me);
    clear(partner);
    try {
      // The one who waited longest is seat 0 (the host, who chooses rematch formats); the game
      // goes on a server in their region.
      const [host, guest] = [partner, me];
      let code = null;
      let hostToken = null;
      for (let i = 0; i < 5 && !code; i++) {
        const c = codeInRegion(host.region ?? 'enam', randomCode);
        const r = await gameServer(this.env, c).create({
          code: c,
          name: host.name,
          options,
          matched: true,
        });
        if (r.ok) [code, hostToken] = [c, r.token];
      }
      if (!code) throw new Error('No free code');
      const g = await gameServer(this.env, code).seatGuest({ code, name: guest.name });
      if (!g.ok) throw new Error(g.error);
      send(host.ws, { type: 'matched', code, token: hostToken, seat: 0, opponent: guest.name, options });
      send(guest.ws, { type: 'matched', code, token: g.token, seat: 1, opponent: host.name, options });
    } catch (e) {
      console.error(e);
      // Back in the queue as they were; tell them something went wrong.
      for (const s of [me, partner]) {
        s.ws.serializeAttachment(keep(s));
        send(s.ws, { type: 'error', message: "Couldn't start the game. Still looking…" });
      }
    }
  }
}
