// Backend smoke test: two WebSocket clients create, join, play the opening, chat, reconnect and
// claim a seat against a running dev server. Usage: node scripts/smoke.mjs [http://localhost:5173]
const base = process.argv[2] ?? 'http://localhost:5173';
const wsBase = base.replace(/^http/, 'ws');

/** A WebSocket client that queues incoming messages so the test can await them in order. */
function client(code) {
  const ws = new WebSocket(`${wsBase}/api/session/${code}/ws`);
  const queue = [];
  const waiters = [];
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    const i = waiters.findIndex((w) => w.pred(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else queue.push(msg);
  };
  const opened = new Promise((r) => (ws.onopen = r));
  return {
    ws,
    opened,
    send: (m) => ws.send(JSON.stringify(m)),
    /** The next message matching pred (default: any), within 3 seconds. */
    next(pred = () => true) {
      const i = queue.findIndex(pred);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        waiters.push({ pred, resolve });
        setTimeout(() => reject(new Error('timed out waiting for a message')), 3000);
      });
    },
    close: () => ws.close(),
  };
}

const check = (cond, what) => {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`ok - ${what}`);
};
const type = (t) => (m) => m.type === t;

const res = await fetch(`${base}/api/session`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Ann', options: { mode: 'match', matchLength: 5, timer: 30 } }),
});
const created = await res.json();
check(res.ok && /^[A-HJ-NP-Z2-9]{6}$/.test(created.code) && created.token, `created session ${created.code}`);

const bad = await fetch(`${base}/api/session`, { method: 'POST', body: JSON.stringify({ name: '' }) });
check(bad.status === 400, 'creating without a name is refused');

const a = client(created.code);
await a.opened;
a.send({ type: 'hello', token: created.token });
const wa = await a.next(type('welcome'));
check(wa.seat === 0 && wa.state.game === null, 'Ann reconnects to seat 0 with her token');

const b = client(created.code);
await b.opened;
b.send({ type: 'hello', token: null });
const seats = await b.next(type('seats'));
check(
  seats.seats[0].name === 'Ann' && seats.seats[0].connected && seats.seats[1].name === null,
  'Bob sees the seats',
);
b.send({ type: 'join', seat: 0, name: 'Bob' });
check(
  (await b.next(type('error'))).message.includes('already playing'),
  "Bob can't take Ann's connected seat",
);
b.send({ type: 'join', seat: 1, name: 'Bob' });
const wb = await b.next(type('welcome'));
check(wb.seat === 1 && wb.state.game?.phase === 'opening', 'Bob joins seat 1 and the game starts');
const sa = await a.next((m) => m.type === 'state' && m.state.game);
check(sa.state.seats[1].connected && sa.state.clock.deadline > sa.state.now, 'Ann sees Bob and the timer');

// Opening roll until someone wins it.
let st;
for (;;) {
  a.send({ type: 'action', action: { type: 'roll' } });
  await a.next(
    (m) => m.type === 'state' && m.events.some((e) => e.type === 'opening-roll' && e.player === 0),
  );
  b.send({ type: 'action', action: { type: 'roll' } });
  st = await a.next(
    (m) => m.type === 'state' && m.events.some((e) => e.player === 1 || e.type === 'opening-tie'),
  );
  if (st.state.game.phase === 'moving') break;
}
check(
  st.state.game.plays === undefined && st.state.game.dice.length === 2,
  `opening done, seat ${st.state.game.turn} to move`,
);

const mover = st.state.game.turn === 0 ? a : b;
const waiter = mover === a ? b : a;
waiter.send({ type: 'action', action: { type: 'confirm' } });
check((await waiter.next(type('error'))).code === 'refused', 'moving out of turn is refused');

a.send({ type: 'chat', text: 'good luck' });
const cm = await b.next(type('chat'));
check(cm.message.text === 'good luck' && cm.message.seat === 0, 'chat reaches the other player');
b.send({ type: 'react', emoji: '🔥' });
check((await a.next(type('reaction'))).emoji === '🔥', 'reaction reaches the other player');

// Bob drops; Ann sees him disconnected; a third browser claims his seat.
b.close();
const pres = await a.next((m) => m.type === 'state' && !m.state.seats[1].connected);
check(pres.events[0].type === 'presence', 'Ann sees Bob disconnect');
const c = client(created.code);
await c.opened;
c.send({ type: 'hello', token: 'not-a-token' });
await c.next(type('seats'));
c.send({ type: 'join', seat: 1 });
const wc = await c.next(type('welcome'));
check(
  wc.seat === 1 && wc.state.seats[1].name === 'Bob' && wc.chat.length === 1,
  'new browser claims Bob seat with chat history',
);
const b2 = client(created.code);
await b2.opened;
b2.send({ type: 'hello', token: wb.token });
check((await b2.next()).type === 'seats', "Bob's old token no longer works");

const nf = client('ZZZZZZ');
await nf.opened;
nf.send({ type: 'hello', token: null });
check((await nf.next()).code === 'not-found', 'unknown session code says not found');

for (const x of [a, b2, c, nf]) x.close();
console.log('all good');
