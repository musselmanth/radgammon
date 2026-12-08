/*
 * The Worker: routes /api/* requests; everything else is the static site (see wrangler.jsonc).
 *   GET  /api/health              -> "ok"
 *   POST /api/session             { name, options } -> { code, seat, token }: create a session
 *   GET  /api/session/:code/ws    -> WebSocket to that session's game server
 *   POST /api/session/:code/end   { token } -> { ok, deleted }: a player ends the session for both
 *                                 (kept read-only; deleted if nobody else ever joined)
 *   POST /api/sync/start          { data } -> { code, data }: start syncing a player's devices
 *   POST /api/sync                { code, data } -> { data }: merge in a device's, get everything
 *   GET  /api/lobby/ws            -> WebSocket to the Lobby (online counts, matchmaking; lobby.js)
 *   GET  /api/push/key            -> { key }: the VAPID public key, to subscribe to turn notifications
 * Sessions (games between two players) run on game servers: Durable Objects that each hold many
 * sessions (worker/games.js), chosen by the session's code (worker/shards.js). They store the
 * sessions, talk to the players over hibernating WebSockets, use alarms for turn timers,
 * auto-passes and expiry, and send turn notifications (Web Push) in games without a timer. The
 * session rules themselves are pure functions in worker/sessionState.js; see shared/protocol.js
 * for the messages.
 * The Session class below is the old setup (one object per code), kept only to hand its sessions
 * over to the game servers the first time each is opened (they expire after 90 days unused, so it
 * can go after March 2027).
 */
import { DurableObject } from 'cloudflare:workers';
import { CODE_RE, randomCode, CODE_CHARS } from '../shared/protocol.js';
import { mergeSync, emptySync, parseSyncCode, SYNC_CODE_LENGTH } from '../shared/sync.js';
import * as S from './sessionState.js';
import { sendPush, cleanSubscription } from './webpush.js';
import { gameServer, regionFor, codeInRegion } from './shards.js';

export { Lobby } from './lobby.js';
export { Games } from './games.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** A random secret that lets a browser reconnect to its seat. */
const randomToken = () => crypto.randomUUID();

/** Dice and timer randomness: crypto, not Math.random. */
const cryptoRng = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') return new Response('ok');

    if (url.pathname === '/api/session' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'Bad request' }, 400);
      }
      // A code for a game server near the player starting it. A fresh code is almost always free;
      // retry a few times on the rare clash.
      const region = regionFor(request.cf);
      for (let i = 0; i < 5; i++) {
        const code = codeInRegion(region, randomCode);
        const r = await gameServer(env, code).create({ code, name: body.name, options: body.options });
        if (r.error) return json({ error: r.error }, 400);
        if (r.ok) return json({ code, seat: 0, token: r.token });
      }
      return json({ error: 'Could not create a session, try again' }, 503);
    }

    if (request.method === 'POST' && (url.pathname === '/api/sync/start' || url.pathname === '/api/sync')) {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'Bad request' }, 400);
      }
      if (url.pathname === '/api/sync/start') {
        // A fresh code is almost always free; retry on the rare clash.
        for (let i = 0; i < 5; i++) {
          const code = randomSyncCode();
          const r = await env.SYNCS.getByName(code).start(body.data);
          if (r.ok) return json({ code, data: r.data });
        }
        return json({ error: 'Could not start syncing, try again' }, 503);
      }
      const code = parseSyncCode(body.code);
      if (!code) return json({ error: 'A sync code is 8 letters and digits.' }, 400);
      const r = await env.SYNCS.getByName(code).merge(body.data);
      if (r.missing) return json({ error: 'That sync code wasn’t found. Check it and try again.' }, 404);
      return json({ data: r.data });
    }

    const end = url.pathname.match(/^\/api\/session\/([^/]+)\/end$/);
    if (end && request.method === 'POST') {
      const code = end[1].toUpperCase();
      if (!CODE_RE.test(code)) return json({ error: 'Bad session code' }, 400);
      const body = await request.json().catch(() => ({}));
      const r = await gameServer(env, code).end({ code, token: body.token });
      return json(r, r.ok || r.gone ? 200 : 403);
    }

    if (url.pathname === '/api/push/key') {
      const keys = await env.LOBBY.getByName('lobby').vapidKeys();
      return json({ key: keys.publicKey });
    }

    if (url.pathname === '/api/lobby/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket', { status: 426 });
      }
      // The Lobby makes games for matched pairs near the player who waited longest: tell it where
      // this player is.
      const lobbyUrl = new URL(request.url);
      lobbyUrl.searchParams.set('region', regionFor(request.cf));
      return env.LOBBY.getByName('lobby').fetch(new Request(lobbyUrl, request));
    }

    const m = url.pathname.match(/^\/api\/session\/([^/]+)\/ws$/);
    if (m) {
      const code = m[1].toUpperCase();
      if (!CODE_RE.test(code)) return new Response('Bad session code', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected a WebSocket', { status: 426 });
      }
      return gameServer(env, code).fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};

/**
 * The old setup: one session between two players per object. No new sessions are made here; an
 * existing one moves to its game server (handOver) the first time it's opened after the change.
 * Each socket carries an attachment { seat } (null until the player is seated) that survives
 * hibernation, so the object knows who is connected after waking.
 */
export class Session extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.session = null;
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.session = (await ctx.storage.get('session')) ?? null;
    });
  }

  /**
   * RPC from a game server (worker/games.js): hand this session over. Returns { session, push,
   * waitingOn } (or null if there's none), then forgets it and closes its sockets: the players'
   * pages reconnect, to the game server.
   */
  async handOver() {
    if (!this.session) return null;
    const data = {
      session: this.session,
      push: (await this.ctx.storage.get('push')) ?? null,
      waitingOn: (await this.ctx.storage.get('waitingOn')) ?? null,
    };
    this.session = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1012, 'moved'); // "service restart": the page reconnects
      } catch {
        // already closed
      }
    }
    return data;
  }

  /** RPC from the Worker: set up a new session. { ok, token } or { ok: false } if the code is taken. */
  async create({ code, name, options, matched = false }) {
    if (this.session) return { ok: false };
    const token = randomToken();
    try {
      this.session = S.createSession({ code, name, options, token, now: Date.now(), matched });
    } catch (e) {
      return { ok: false, error: e.message };
    }
    await this.save();
    return { ok: true, token };
  }

  /**
   * RPC from the Lobby: seat the second player of a matched pair (nobody's connected yet), which
   * starts the first game. { ok, token } or { ok: false, error }.
   */
  async seatGuest({ name }) {
    if (!this.session || this.session.seats[1]) return { ok: false, error: 'Seat taken' };
    const token = randomToken();
    try {
      this.session = S.join(this.session, {
        seat: 1,
        name,
        token,
        connected: [false, false],
        now: Date.now(),
      });
    } catch (e) {
      return { ok: false, error: e.message };
    }
    this.session = S.logEvents(this.session, [{ type: 'new-game', gameNo: this.session.gameNo }]);
    await this.save();
    return { ok: true, token };
  }

  /**
   * RPC from the Worker: a player (by their seat token) ends the session for both. Once both
   * players have joined it's kept, read-only, so both can still look at the board and the
   * scoreboard; anyone connected sees it end. A session nobody else joined is deleted (anyone
   * connected is sent home). { ok, deleted } | { gone } | { error }.
   */
  async end(token) {
    if (!this.session) return { gone: true };
    const seat = S.seatForToken(this.session, token);
    if (seat === null) return { error: 'Not a player in this session' };
    if (this.session.seats[1]) {
      const r = S.endSession(this.session, seat, { now: Date.now() });
      if (r.session !== this.session) {
        this.session = S.logEvents(r.session, r.events);
        await this.save();
        this.broadcast(r.events);
      }
      return { ok: true, deleted: false };
    }
    const by = this.session.seats[seat].name;
    for (const ws of this.ctx.getWebSockets()) {
      send(ws, { type: 'ended', by, seat });
      try {
        ws.close(4004, 'ended');
      } catch {
        // already closed
      }
    }
    this.session = null;
    await this.ctx.storage.deleteAll();
    return { ok: true, deleted: true };
  }

  /** A WebSocket from a player. They identify themselves with a 'hello' message. */
  async fetch() {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ seat: null });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      msg = null;
    }
    if (!msg || typeof msg !== 'object') {
      return send(ws, { type: 'error', code: 'bad-message', message: 'Bad message' });
    }
    if (!this.session) {
      send(ws, { type: 'error', code: 'not-found', message: 'That session does not exist' });
      return ws.close(4004, 'not found');
    }
    try {
      await this.handle(ws, msg);
    } catch (e) {
      if (e instanceof S.SessionError || e instanceof S.RuleError) {
        send(ws, { type: 'error', code: 'refused', message: e.message, ack: msg.seq });
      } else {
        console.error(e);
        send(ws, { type: 'error', code: 'server', message: 'Something went wrong', ack: msg.seq });
      }
    }
  }

  /** Handle one parsed message from a socket. */
  async handle(ws, msg) {
    const now = Date.now();
    const seat = ws.deserializeAttachment()?.seat ?? null;

    if (msg.type === 'hello') {
      const found = S.seatForToken(this.session, msg.token);
      if (found === null && this.session.ended)
        return send(ws, { type: 'ended-view', state: S.endedView(this.session, this.connected(), now) });
      if (found === null) {
        // Not seated: the seats, plus a look at the table from the free seat (if there is one), to
        // show behind the "your name" prompt.
        const connected = this.connected();
        const free = this.session.seats.findIndex((x) => !x);
        const preview = free >= 0 ? S.viewFor(this.session, free, connected, now) : null;
        return send(ws, { type: 'seats', seats: S.seatsInfo(this.session, connected), preview });
      }
      const renamed = S.rename(this.session, found, msg.name); // they may have changed their name
      if (renamed !== this.session) {
        this.session = renamed;
        await this.save();
      }
      return this.seat(ws, found, msg.token, undefined, msg);
    }

    if (msg.type === 'join') {
      if (seat !== null) throw new S.SessionError('Already seated');
      const token = randomToken();
      const hadGame = !!this.session.game;
      this.session = S.join(this.session, {
        seat: msg.seat,
        name: msg.name,
        token,
        connected: this.connected(),
        now,
      });
      const started = !hadGame && this.session.game;
      if (started)
        this.session = S.logEvents(this.session, [{ type: 'new-game', gameNo: this.session.gameNo }]);
      await this.save();
      return this.seat(
        ws,
        msg.seat,
        token,
        started ? [{ type: 'new-game', gameNo: this.session.gameNo }] : undefined,
      );
    }

    if (seat === null) throw new S.SessionError('Join first');

    switch (msg.type) {
      case 'visible': {
        // Whether the player's page is showing (a hidden one gets turn notifications).
        ws.serializeAttachment({ ...ws.deserializeAttachment(), hidden: !msg.visible });
        return;
      }
      case 'push': {
        return this.subscribe(seat, msg.subscription);
      }
      case 'action': {
        const r = S.act(this.session, seat, msg.action, { now, rng: cryptoRng });
        this.session = S.logEvents(r.session, r.events);
        await this.save();
        return this.broadcast(r.events, { ackWs: ws, ack: msg.seq });
      }
      case 'pause': {
        const r = S.pause(this.session, seat, msg.what, { now });
        this.session = S.logEvents(r.session, r.events);
        await this.save();
        return this.broadcast(r.events);
      }
      case 'ready': {
        const r = S.ready(this.session, seat, { options: msg.options, now });
        this.session = S.logEvents(r.session, r.events);
        await this.save();
        return this.broadcast(r.events);
      }
      case 'chat': {
        const r = S.chat(this.session, seat, msg.text, { now });
        this.session = r.session;
        await this.save();
        return this.sendSeated({ type: 'chat', message: r.message });
      }
      case 'react': {
        this.session = S.react(this.session, seat, msg.emoji, { now });
        return this.sendSeated({ type: 'reaction', seat, emoji: msg.emoji });
      }
      default:
        throw new S.SessionError('Unknown message');
    }
  }

  /** Attach a socket to a seat, welcome it, and tell everyone else (by default, that they're connected). */
  async seat(ws, seat, token, events = [{ type: 'presence' }], hello = {}) {
    ws.serializeAttachment({ seat, hidden: hello.visible === false });
    if (hello.push) await this.subscribe(seat, hello.push);
    const connected = this.connected();
    send(ws, {
      type: 'welcome',
      seat,
      token,
      state: S.viewFor(this.session, seat, connected, Date.now()),
      chat: this.session.chat,
      log: this.session.log ?? [], // the game's events so far, for the game log
    });
    this.broadcast(events, { skip: ws });
  }

  async webSocketClose(ws, code) {
    const seat = ws.deserializeAttachment()?.seat ?? null;
    try {
      ws.close(code === 1005 ? 1000 : code, 'closing');
    } catch {
      // already closed
    }
    if (seat !== null && this.session) this.broadcast([{ type: 'presence' }], { skip: ws, closing: ws });
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1011);
  }

  /** The timer ran out, a no-move roll is due to pass, or the session has expired. */
  async alarm() {
    if (!this.session) return;
    const now = Date.now();
    if (S.isExpired(this.session, now)) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'expired');
      this.session = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    const r = S.tick(this.session, { now, rng: cryptoRng });
    if (r.session !== this.session) {
      this.session = S.logEvents(r.session, r.events);
      await this.save();
      this.broadcast(r.events);
    } else {
      await this.ctx.storage.setAlarm(S.nextAlarm(this.session));
    }
  }

  /** Store the session and set the alarm for whatever's due next. */
  async save() {
    await this.ctx.storage.put('session', this.session);
    await this.ctx.storage.setAlarm(S.nextAlarm(this.session));
  }

  /** Which seats have at least one open socket, leaving out `except` (a socket that's closing). */
  connected(except = null) {
    const c = [false, false];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== 1 /* open */) continue;
      const seat = ws.deserializeAttachment()?.seat;
      if (seat === 0 || seat === 1) c[seat] = true;
    }
    return c;
  }

  /**
   * Send the new state to every socket: seated players get their view plus the events; people still
   * choosing a seat get the updated seat list. `skip` gets nothing; `closing` counts as disconnected;
   * `ackWs` (the socket whose action caused this) also gets `ack`, the seq number it sent.
   */
  broadcast(events, { skip = null, closing = null, ackWs = null, ack } = {}) {
    const connected = this.connected(closing);
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === skip) continue;
      const seat = ws.deserializeAttachment()?.seat ?? null;
      if (seat === null && this.session.ended)
        send(ws, { type: 'ended-view', state: S.endedView(this.session, connected, now) });
      else if (seat === null) send(ws, { type: 'seats', seats: S.seatsInfo(this.session, connected) });
      else {
        const msg = { type: 'state', state: S.viewFor(this.session, seat, connected, now), events };
        if (ws === ackWs && ack !== undefined) msg.ack = ack;
        send(ws, msg);
      }
    }
    // A turn notification, if one is due (in the background: the players' updates are sent).
    if (this.session) this.ctx.waitUntil(this.notifyTurn().catch((e) => console.error('notify', e)));
  }

  /**
   * Keep a player's push subscription (one per device, a few at most) for turn notifications;
   * null or a bad one is ignored.
   */
  async subscribe(seat, subscription) {
    const sub = cleanSubscription(subscription);
    if (!sub) return;
    const all = (await this.ctx.storage.get('push')) ?? [[], []];
    if (all[seat].some((x) => x.endpoint === sub.endpoint)) return;
    all[seat] = [...all[seat], sub].slice(-4);
    await this.ctx.storage.put('push', all);
  }

  /**
   * After a change: if the game has just started waiting on a player (their turn, a double to
   * answer...) in a game without a turn timer, and they have no page showing, send their devices a
   * notification. Subscriptions the push service says are gone are forgotten.
   */
  async notifyTurn() {
    const s = this.session;
    const seat = s ? S.waitingOn(s) : null;
    const last = (await this.ctx.storage.get('waitingOn')) ?? null;
    if (seat === last) return;
    await this.ctx.storage.put('waitingOn', seat);
    if (seat === null || s.options.timer) return;
    const here = this.ctx
      .getWebSockets()
      .some(
        (ws) =>
          ws.readyState === 1 &&
          ws.deserializeAttachment()?.seat === seat &&
          !ws.deserializeAttachment()?.hidden,
      );
    if (here) return;
    const all = (await this.ctx.storage.get('push')) ?? [[], []];
    if (!all[seat].length) return;
    const keys = await this.env.LOBBY.getByName('lobby').vapidKeys();
    const notice = S.turnNotice(s, seat);
    const data = { ...notice, url: `/s/${s.code}`, tag: `turn-${s.code}` };
    const gone = [];
    await Promise.all(
      all[seat].map(async (sub) => {
        try {
          const status = await sendPush(sub, data, keys, { topic: `turn${s.code}` });
          if (status === 404 || status === 410) gone.push(sub.endpoint);
        } catch (e) {
          console.error('push', e);
        }
      }),
    );
    if (gone.length) {
      all[seat] = all[seat].filter((x) => !gone.includes(x.endpoint));
      await this.ctx.storage.put('push', all);
    }
  }

  /** Send a message to every seated socket. */
  sendSeated(msg) {
    for (const ws of this.ctx.getWebSockets()) {
      const seat = ws.deserializeAttachment()?.seat ?? null;
      if (seat !== null) send(ws, msg);
    }
  }
}

/** A random sync code: 8 characters with no 0/O/1/I lookalikes. */
function randomSyncCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(SYNC_CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

/**
 * One sync code's data: a player's name, saved games and settings (shared/sync.js), merged from
 * each of their devices. Kept a year after it was last used.
 */
export class SyncStore extends DurableObject {
  /** Start a new code with a device's data. { ok, data }, or { ok: false } if the code is taken. */
  async start(data) {
    if (await this.ctx.storage.get('data')) return { ok: false };
    return { ok: true, data: await this.save(mergeSync(emptySync(), data)) };
  }

  /** Merge a device's data in and return everything. { data }, or { missing: true }. */
  async merge(data) {
    const cur = await this.ctx.storage.get('data');
    if (!cur) return { missing: true };
    return { data: await this.save(mergeSync(cur, data)) };
  }

  /** Store the data and push back its expiry. */
  async save(data) {
    await this.ctx.storage.put('data', data);
    await this.ctx.storage.setAlarm(Date.now() + 365 * 24 * 3600 * 1000);
    return data;
  }

  /** Unused for a year: forget it. */
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

/** Send JSON on a socket, ignoring sockets that have just closed. */
function send(ws, msg) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // the socket closed; the player gets the full state when they reconnect
  }
}
