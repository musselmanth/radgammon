/*
 * A game server: one Durable Object running many sessions (games between two players), keyed by
 * code. Which server holds which code is worker/shards.js; why there are a few servers rather than
 * one object per game is there too (cost). The session rules are pure functions in
 * worker/sessionState.js; see shared/protocol.js for the messages.
 *
 * - Each session is stored under `s:CODE` (push subscriptions `push:CODE`, who a turn notification
 *   last went to `waiting:CODE`) and kept in memory while it's in use.
 * - Sockets are tagged with their code; each socket's attachment { code, seat, hidden } survives
 *   hibernation, so the server knows who is connected to which game after waking.
 * - An object has one alarm, so each session's next due time (turn timer, auto-pass, expiry) is
 *   kept in a `wake` table and the alarm is set for the earliest.
 * - A session from the old setup (one Session object per code) is moved here the first time its
 *   code is used (adopt): the old object hands it over and closes its sockets, which reconnect here.
 * One object handles one message at a time; a move takes a few milliseconds, so a server has room
 * for a couple of hundred games playing at once (see PLAN.md).
 */
import { DurableObject } from 'cloudflare:workers';
import * as S from './sessionState.js';
import { sendPush, cleanSubscription } from './webpush.js';

const KEEP_IN_MEMORY = 400; // sessions kept in memory (those with players connected always are)

/** A random secret that lets a browser reconnect to its seat. */
const randomToken = () => crypto.randomUUID();

/** Dice and timer randomness: crypto, not Math.random. */
const cryptoRng = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

/** Send JSON on a socket, ignoring sockets that have just closed. */
function send(ws, msg) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // the socket closed; the player gets the full state when they reconnect
  }
}

export class Games extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.games = new Map(); // code -> session (or null: no such session), most recently used last
    this.loading = new Map(); // code -> promise of the session, while it's being loaded
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS wake (code TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    });
  }

  // ---- Sessions in storage and memory ----

  /** The session for `code` (from memory, storage, or the old setup), or null. */
  async load(code) {
    if (this.games.has(code)) {
      const s = this.games.get(code);
      this.games.delete(code); // most recently used goes last
      this.games.set(code, s);
      return s;
    }
    if (!this.loading.has(code)) {
      const p = (async () => {
        const s = (await this.ctx.storage.get(`s:${code}`)) ?? (await this.adopt(code));
        if (s !== undefined) this.remember(code, s); // (undefined: couldn't ask the old setup; try again later)
        return s ?? null;
      })().finally(() => this.loading.delete(code));
      this.loading.set(code, p);
    }
    return this.loading.get(code);
  }

  /** Keep a session in memory, letting go of the least recently used ones nobody is connected to. */
  remember(code, s) {
    this.games.delete(code);
    this.games.set(code, s);
    if (this.games.size <= KEEP_IN_MEMORY) return;
    for (const old of this.games.keys()) {
      if (this.games.size <= KEEP_IN_MEMORY * 0.8) break;
      if (old !== code && !this.ctx.getWebSockets(old).length) this.games.delete(old);
    }
  }

  /**
   * A session still on the old setup (its own Session object): move it here. The old object hands
   * over its session and push subscriptions, deletes them and closes its sockets (the players'
   * pages reconnect, here). Null if there's none; undefined if the old object couldn't be asked.
   */
  async adopt(code) {
    if (!this.env.SESSIONS) return null;
    let data;
    try {
      data = await this.env.SESSIONS.getByName(code).handOver();
    } catch (e) {
      console.error('adopt', code, e);
      return undefined;
    }
    if (!data?.session) return null;
    const put = { [`s:${code}`]: data.session };
    if (data.push) put[`push:${code}`] = data.push;
    if (data.waitingOn !== undefined) put[`waiting:${code}`] = data.waitingOn;
    await this.ctx.storage.put(put);
    await this.setWake(code, data.session);
    return data.session;
  }

  /** Store a session and its next due time. */
  async save(code, s) {
    this.remember(code, s);
    await this.ctx.storage.put(`s:${code}`, s);
    await this.setWake(code, s);
  }

  /** Delete a session altogether. */
  async forget(code) {
    this.remember(code, null);
    await this.ctx.storage.delete([`s:${code}`, `push:${code}`, `waiting:${code}`]);
    this.ctx.storage.sql.exec('DELETE FROM wake WHERE code = ?', code);
    await this.armAlarm();
  }

  /** Note when session `code` next needs waking (timer, auto-pass, expiry) and set the alarm. */
  async setWake(code, s) {
    this.ctx.storage.sql.exec(
      'INSERT INTO wake (code, at) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET at = excluded.at',
      code,
      S.nextAlarm(s),
    );
    await this.armAlarm();
  }

  /** Set the object's one alarm for the earliest session due. */
  async armAlarm() {
    const at = this.ctx.storage.sql.exec('SELECT MIN(at) AS at FROM wake').one().at;
    if (at === null) return this.ctx.storage.deleteAlarm();
    if ((await this.ctx.storage.getAlarm()) !== at) await this.ctx.storage.setAlarm(at);
  }

  /** Timers ran out, no-move rolls are due to pass, or sessions have expired: deal with each due. */
  async alarm() {
    const now = Date.now();
    const due = this.ctx.storage.sql
      .exec('SELECT code FROM wake WHERE at <= ?', now)
      .toArray()
      .map((r) => r.code);
    for (const code of due) {
      try {
        await this.wake(code, now);
      } catch (e) {
        console.error('alarm', code, e);
      }
    }
    await this.armAlarm();
  }

  /** One session's due time has come. */
  async wake(code, now) {
    const s = await this.load(code);
    if (!s) {
      this.ctx.storage.sql.exec('DELETE FROM wake WHERE code = ?', code);
      return;
    }
    if (S.isExpired(s, now)) {
      for (const ws of this.ctx.getWebSockets(code)) ws.close(4004, 'expired');
      return this.forget(code);
    }
    const r = S.tick(s, { now, rng: cryptoRng });
    if (r.session === s) return this.setWake(code, s);
    const next = S.logEvents(r.session, r.events);
    await this.save(code, next);
    this.broadcast(code, r.events);
  }

  // ---- RPC from the Worker and the Lobby ----

  /** Set up a new session. { ok, token }, { ok: false } if the code is taken, or { ok: false, error }. */
  async create({ code, name, options, matched = false }) {
    if (await this.load(code)) return { ok: false };
    const token = randomToken();
    let s;
    try {
      s = S.createSession({ code, name, options, token, now: Date.now(), matched });
    } catch (e) {
      return { ok: false, error: e.message };
    }
    await this.save(code, s);
    return { ok: true, token };
  }

  /**
   * Seat the second player of a pair matched by the Lobby (nobody's connected yet), which starts
   * the first game. { ok, token } or { ok: false, error }.
   */
  async seatGuest({ code, name }) {
    const s = await this.load(code);
    if (!s || s.seats[1]) return { ok: false, error: 'Seat taken' };
    const token = randomToken();
    let next;
    try {
      next = S.join(s, { seat: 1, name, token, connected: [false, false], now: Date.now() });
    } catch (e) {
      return { ok: false, error: e.message };
    }
    next = S.logEvents(next, [{ type: 'new-game', gameNo: next.gameNo }]);
    await this.save(code, next);
    return { ok: true, token };
  }

  /**
   * A player (by their seat token) ends the session for both. Once both players have joined it's
   * kept, read-only, so both can still look at the board and the scoreboard; anyone connected sees
   * it end. A session nobody else joined is deleted (anyone connected is sent home).
   * { ok, deleted } | { gone } | { error }.
   */
  async end({ code, token }) {
    const s = await this.load(code);
    if (!s) return { gone: true };
    const seat = S.seatForToken(s, token);
    if (seat === null) return { error: 'Not a player in this session' };
    if (s.seats[1]) {
      const r = S.endSession(s, seat, { now: Date.now() });
      if (r.session !== s) {
        await this.save(code, S.logEvents(r.session, r.events));
        this.broadcast(code, r.events);
      }
      return { ok: true, deleted: false };
    }
    const by = s.seats[seat].name;
    for (const ws of this.ctx.getWebSockets(code)) {
      send(ws, { type: 'ended', by, seat });
      try {
        ws.close(4004, 'ended');
      } catch {
        // already closed
      }
    }
    await this.forget(code);
    return { ok: true, deleted: true };
  }

  // ---- Players' connections ----

  /** A WebSocket from a player, for the code in the URL. They identify themselves with 'hello'. */
  async fetch(request) {
    const code = new URL(request.url).pathname.match(/^\/api\/session\/([^/]+)\/ws$/)?.[1]?.toUpperCase();
    if (!code) return new Response('Bad session code', { status: 400 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [code]);
    pair[1].serializeAttachment({ code, seat: null });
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
    const code = ws.deserializeAttachment()?.code;
    if (!code || !(await this.load(code))) {
      send(ws, { type: 'error', code: 'not-found', message: 'That session does not exist' });
      return ws.close(4004, 'not found');
    }
    try {
      await this.handle(ws, code, msg);
    } catch (e) {
      if (e instanceof S.SessionError || e instanceof S.RuleError) {
        send(ws, { type: 'error', code: 'refused', message: e.message, ack: msg.seq });
      } else {
        console.error(e);
        send(ws, { type: 'error', code: 'server', message: 'Something went wrong', ack: msg.seq });
      }
    }
  }

  /** Handle one parsed message from a socket on session `code`. */
  async handle(ws, code, msg) {
    const now = Date.now();
    const seat = ws.deserializeAttachment()?.seat ?? null;
    const s = this.games.get(code);

    if (msg.type === 'hello') {
      const found = S.seatForToken(s, msg.token);
      if (found === null && s.ended)
        return send(ws, { type: 'ended-view', state: S.endedView(s, this.connected(code), now) });
      if (found === null) {
        // Not seated: the seats, plus a look at the table from the free seat (if there is one), to
        // show behind the "your name" prompt.
        const connected = this.connected(code);
        const free = s.seats.findIndex((x) => !x);
        const preview = free >= 0 ? S.viewFor(s, free, connected, now) : null;
        return send(ws, { type: 'seats', seats: S.seatsInfo(s, connected), preview });
      }
      // They may have changed their name or avatar.
      const renamed = S.setAvatar(S.rename(s, found, msg.name), found, msg.avatar);
      if (renamed !== s) await this.save(code, renamed);
      return this.seat(ws, code, found, msg.token, undefined, msg);
    }

    if (msg.type === 'join') {
      if (seat !== null) throw new S.SessionError('Already seated');
      const token = randomToken();
      let next = S.join(s, {
        seat: msg.seat,
        name: msg.name,
        avatar: msg.avatar,
        token,
        connected: this.connected(code),
        now,
      });
      const started = !s.game && next.game;
      if (started) next = S.logEvents(next, [{ type: 'new-game', gameNo: next.gameNo }]);
      await this.save(code, next);
      return this.seat(
        ws,
        code,
        msg.seat,
        token,
        started ? [{ type: 'new-game', gameNo: next.gameNo }] : undefined,
      );
    }

    if (seat === null) throw new S.SessionError('Join first');

    switch (msg.type) {
      case 'visible': {
        // Whether the player's page is showing (a hidden one gets turn notifications).
        ws.serializeAttachment({ ...ws.deserializeAttachment(), hidden: !msg.visible });
        return;
      }
      case 'avatar': {
        const next = S.setAvatar(s, seat, msg.avatar);
        if (next === s) return;
        await this.save(code, next);
        return this.broadcast(code, [{ type: 'presence' }]);
      }
      case 'push': {
        return this.subscribe(code, seat, msg.subscription);
      }
      case 'action': {
        const r = S.act(s, seat, msg.action, { now, rng: cryptoRng });
        await this.save(code, S.logEvents(r.session, r.events));
        return this.broadcast(code, r.events, { ackWs: ws, ack: msg.seq });
      }
      case 'pause': {
        const r = S.pause(s, seat, msg.what, { now });
        await this.save(code, S.logEvents(r.session, r.events));
        return this.broadcast(code, r.events);
      }
      case 'ready': {
        const r = S.ready(s, seat, { options: msg.options, now });
        await this.save(code, S.logEvents(r.session, r.events));
        return this.broadcast(code, r.events);
      }
      case 'chat': {
        const r = S.chat(s, seat, msg.text, { now });
        await this.save(code, r.session);
        return this.sendSeated(code, { type: 'chat', message: r.message });
      }
      case 'react': {
        this.remember(code, S.react(s, seat, msg.emoji, { now })); // (rate limit only: not stored)
        return this.sendSeated(code, { type: 'reaction', seat, emoji: msg.emoji });
      }
      default:
        throw new S.SessionError('Unknown message');
    }
  }

  /** Attach a socket to a seat, welcome it, and tell everyone else (by default, that they're connected). */
  async seat(ws, code, seat, token, events = [{ type: 'presence' }], hello = {}) {
    ws.serializeAttachment({ code, seat, hidden: hello.visible === false });
    if (hello.push) await this.subscribe(code, seat, hello.push);
    const s = this.games.get(code);
    send(ws, {
      type: 'welcome',
      seat,
      token,
      state: S.viewFor(s, seat, this.connected(code), Date.now()),
      chat: s.chat,
      log: s.log ?? [], // the game's events so far, for the game log
    });
    this.broadcast(code, events, { skip: ws });
  }

  async webSocketClose(ws, closeCode) {
    const { code, seat = null } = ws.deserializeAttachment() ?? {};
    try {
      ws.close(closeCode === 1005 ? 1000 : closeCode, 'closing');
    } catch {
      // already closed
    }
    if (seat !== null && code && (await this.load(code)))
      this.broadcast(code, [{ type: 'presence' }], { skip: ws, closing: ws });
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1011);
  }

  /** Which seats of session `code` have an open socket, leaving out `except` (one that's closing). */
  connected(code, except = null) {
    const c = [false, false];
    for (const ws of this.ctx.getWebSockets(code)) {
      if (ws === except || ws.readyState !== 1 /* open */) continue;
      const seat = ws.deserializeAttachment()?.seat;
      if (seat === 0 || seat === 1) c[seat] = true;
    }
    return c;
  }

  /**
   * Send session `code`'s new state to its sockets: seated players get their view plus the events;
   * people still choosing a seat get the updated seat list. `skip` gets nothing; `closing` counts
   * as disconnected; `ackWs` (the socket whose action caused this) also gets `ack`, its seq number.
   */
  broadcast(code, events, { skip = null, closing = null, ackWs = null, ack } = {}) {
    const s = this.games.get(code);
    if (!s) return;
    const connected = this.connected(code, closing);
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets(code)) {
      if (ws === skip) continue;
      const seat = ws.deserializeAttachment()?.seat ?? null;
      if (seat === null && s.ended) send(ws, { type: 'ended-view', state: S.endedView(s, connected, now) });
      else if (seat === null) send(ws, { type: 'seats', seats: S.seatsInfo(s, connected) });
      else {
        const msg = { type: 'state', state: S.viewFor(s, seat, connected, now), events };
        if (ws === ackWs && ack !== undefined) msg.ack = ack;
        send(ws, msg);
      }
    }
    // A turn notification, if one is due (in the background: the players' updates are sent).
    this.ctx.waitUntil(this.notifyTurn(code).catch((e) => console.error('notify', e)));
  }

  /** Send a message to every seated socket of session `code`. */
  sendSeated(code, msg) {
    for (const ws of this.ctx.getWebSockets(code)) {
      if ((ws.deserializeAttachment()?.seat ?? null) !== null) send(ws, msg);
    }
  }

  // ---- Turn notifications (Web Push) ----

  /**
   * Keep a player's push subscription (one per device, a few at most) for turn notifications;
   * null or a bad one is ignored.
   */
  async subscribe(code, seat, subscription) {
    const sub = cleanSubscription(subscription);
    if (!sub) return;
    const all = (await this.ctx.storage.get(`push:${code}`)) ?? [[], []];
    if (all[seat].some((x) => x.endpoint === sub.endpoint)) return;
    all[seat] = [...all[seat], sub].slice(-4);
    await this.ctx.storage.put(`push:${code}`, all);
  }

  /**
   * After a change: if session `code` has just started waiting on a player (their turn, a double
   * to answer...) in a game without a turn timer, and they have no page showing, send their devices
   * a notification. Subscriptions the push service says are gone are forgotten.
   */
  async notifyTurn(code) {
    const s = this.games.get(code);
    if (!s) return;
    const seat = S.waitingOn(s);
    const last = (await this.ctx.storage.get(`waiting:${code}`)) ?? null;
    if (seat === last) return;
    await this.ctx.storage.put(`waiting:${code}`, seat);
    if (seat === null || s.options.timer) return;
    const here = this.ctx.getWebSockets(code).some((ws) => {
      const a = ws.deserializeAttachment();
      return ws.readyState === 1 && a?.seat === seat && !a?.hidden;
    });
    if (here) return;
    const all = (await this.ctx.storage.get(`push:${code}`)) ?? [[], []];
    if (!all[seat].length) return;
    const keys = await this.env.LOBBY.getByName('lobby').vapidKeys();
    const data = { ...S.turnNotice(s, seat), url: `/s/${code}`, tag: `turn-${code}` };
    const gone = [];
    await Promise.all(
      all[seat].map(async (sub) => {
        try {
          const status = await sendPush(sub, data, keys, { topic: `turn${code}` });
          if (status === 404 || status === 410) gone.push(sub.endpoint);
        } catch (e) {
          console.error('push', e);
        }
      }),
    );
    if (gone.length) {
      all[seat] = all[seat].filter((x) => !gone.includes(x.endpoint));
      await this.ctx.storage.put(`push:${code}`, all);
    }
  }
}
