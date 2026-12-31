// Tests for the session logic (worker/sessionState.js) and the protocol helpers (shared/protocol.js).
import { describe, it, expect } from 'vitest';
import {
  createSession,
  join,
  act,
  ready,
  rename,
  setAvatar,
  logEvents,
  LOG_KEEP,
  tick,
  pause,
  endSession,
  endedView,
  nextAlarm,
  isExpired,
  chat,
  react,
  viewFor,
  seatForToken,
  seatsInfo,
  clockOn,
  waitingOn,
  turnNotice,
  SessionError,
  AUTO_PASS_MS,
  AUTO_DONE_MS,
  EXPIRE_MS,
  CHAT_KEEP,
} from './sessionState.js';
import { RuleError } from '../shared/game.js';
import {
  parseCode,
  randomCode,
  cleanOptions,
  cleanName,
  stripGame,
  restoreGame,
  CODE_RE,
  REPLAY_ROLL_MS,
  REPLAY_MOVE_MS,
  FORCED_MOVE_MS,
} from '../shared/protocol.js';

/** An rng that produces the given dice values in order. */
const diceRng = (...values) => {
  let i = 0;
  return () => (values[i++ % values.length] - 1) / 6 + 0.01;
};

const NONE = [false, false];
const T0 = 1_000_000;

/** A session with both players seated, the given options, and the first game started. */
function seated(options = {}) {
  let s = createSession({ code: 'ABCDEF', name: 'Ann', options, token: 'tok-a', now: T0 });
  s = join(s, { seat: 1, name: 'Bob', token: 'tok-b', connected: [true, false], now: T0 });
  return s;
}

/** Play the opening roll: Ann (seat 0) rolls a, Bob rolls b. */
function opened(s, a, b, now = T0) {
  s = act(s, 0, { type: 'roll' }, { now, rng: diceRng(a) }).session;
  return act(s, 1, { type: 'roll' }, { now, rng: diceRng(b) }).session;
}

describe('protocol helpers', () => {
  it('random codes are valid and parse back', () => {
    for (let i = 0; i < 50; i++) {
      const c = randomCode();
      expect(c).toMatch(CODE_RE);
      expect(parseCode(c.toLowerCase())).toBe(c);
    }
  });

  it('parses codes from links and messy input, rejects lookalikes', () => {
    expect(parseCode('https://radgammon.example/s/abc234')).toBe('ABC234');
    expect(parseCode(' abc-234 ')).toBe('ABC234');
    expect(parseCode('ABC10O')).toBe(null);
    expect(parseCode('ABC23')).toBe(null);
  });

  it('cleans names and options', () => {
    expect(cleanName('  Dave   the  Rave ')).toBe('Dave the Rave');
    expect(cleanName('   ')).toBe(null);
    expect(cleanName('x'.repeat(50)).length).toBe(20);
    expect(cleanOptions({})).toEqual({
      mode: 'tally',
      matchLength: null,
      crawford: false,
      cube: true,
      timer: 0,
    });
    expect(cleanOptions({ mode: 'match', matchLength: 7, timer: 60 })).toEqual({
      mode: 'match',
      matchLength: 7,
      crawford: true,
      cube: true,
      timer: 60,
    });
    // No cube: no Crawford either. A single game never has a cube.
    expect(cleanOptions({ mode: 'match', matchLength: 7, cube: false })).toMatchObject({
      cube: false,
      crawford: false,
    });
    expect(cleanOptions({ mode: 'match', matchLength: 1 })).toMatchObject({ cube: false, crawford: false });
    // Money games: always a cube; Jacoby and beavers on unless turned off; sensible amounts only.
    expect(cleanOptions({ mode: 'money', stake: 5, bankroll: 250, beaver: false, cube: false })).toEqual({
      mode: 'money',
      matchLength: null,
      crawford: false,
      cube: true,
      stake: 5,
      bankroll: 250,
      jacoby: true,
      beaver: false,
      timer: 0,
    });
    expect(() => cleanOptions({ mode: 'money', stake: 7 })).toThrow();
    expect(() => cleanOptions({ mode: 'money', stake: 10, bankroll: 15 })).toThrow();
    expect(() => cleanOptions({ mode: 'match', matchLength: 4 })).toThrow();
    expect(cleanOptions({ mode: 'match', matchLength: 25 }).matchLength).toBe(25); // tournament length
    expect(cleanOptions({ mode: 'match' }).matchLength).toBe(7); // the default
    expect(() => cleanOptions({ mode: 'match', matchLength: 23 })).toThrow();
    expect(() => cleanOptions({ timer: 45 })).toThrow();
  });

  it('strips and restores the plays list', () => {
    const s = opened(seated(), 6, 1);
    const wire = JSON.parse(JSON.stringify(stripGame(s.game)));
    expect(wire.plays).toBeUndefined();
    expect(restoreGame(wire)).toEqual(s.game);
  });
});

describe('seats', () => {
  it('creator gets seat 0; the game starts when the second player joins', () => {
    let s = createSession({ code: 'ABCDEF', name: 'Ann', options: {}, token: 'tok-a', now: T0 });
    expect(s.game).toBe(null);
    expect(seatsInfo(s, NONE)).toEqual([
      { name: 'Ann', connected: false },
      { name: null, connected: false },
    ]);
    expect(() => act(s, 0, { type: 'roll' }, { now: T0, rng: Math.random })).toThrow(SessionError);
    s = join(s, { seat: 1, name: 'Bob', token: 'tok-b', connected: NONE, now: T0 });
    expect(s.game.phase).toBe('opening');
    expect(s.gameNo).toBe(1);
    expect(seatForToken(s, 'tok-b')).toBe(1);
    expect(seatForToken(s, 'nope')).toBe(null);
  });

  it('an empty seat needs a name', () => {
    const s = createSession({ code: 'ABCDEF', name: 'Ann', options: {}, token: 'tok-a', now: T0 });
    expect(() => join(s, { seat: 1, name: ' ', token: 't', connected: NONE, now: T0 })).toThrow(SessionError);
  });

  it('a seat nobody is connected to can be claimed from a new browser', () => {
    const s = seated();
    expect(() => join(s, { seat: 0, name: 'Eve', token: 'new', connected: [true, false], now: T0 })).toThrow(
      /already playing/,
    );
    const s2 = join(s, { seat: 0, name: undefined, token: 'new', connected: [false, true], now: T0 });
    expect(s2.seats[0]).toEqual({ name: 'Ann', token: 'new' }); // no name given: keeps the seat's
    expect(seatForToken(s2, 'tok-a')).toBe(null);
    expect(s2.game).toEqual(s.game); // claiming doesn't restart the game
  });

  it('a player can change their name; claiming a seat with a name renames it', () => {
    let s = seated();
    expect(rename(s, 1, '  Bobby ')).not.toBe(s);
    expect(rename(s, 1, '  Bobby ').seats[1].name).toBe('Bobby');
    expect(rename(s, 1, 'Bob')).toBe(s); // unchanged: same object
    expect(rename(s, 1, '   ')).toBe(s);
    s = join(s, { seat: 0, name: 'Annie', token: 'new', connected: NONE, now: T0 });
    expect(s.seats[0]).toEqual({ name: 'Annie', token: 'new' });
  });

  it('the view hides tokens and the plays list', () => {
    const s = opened(seated(), 6, 1);
    const v = viewFor(s, 1, [true, false], T0);
    const text = JSON.stringify(v);
    expect(text).not.toContain('tok-');
    expect(v.game.plays).toBeUndefined();
    expect(v.you).toBe(1);
    expect(v.seats).toEqual([
      { name: 'Ann', avatar: null, connected: true },
      { name: 'Bob', avatar: null, connected: false },
    ]);
    expect(v.chat).toBeUndefined();
  });
});

describe('game actions and scoring', () => {
  it('rejects illegal actions with a RuleError', () => {
    const s = opened(seated(), 6, 1);
    expect(() => act(s, 1, { type: 'confirm' }, { now: T0, rng: Math.random })).toThrow(RuleError);
  });

  it('counts dice statistics', () => {
    let s = opened(seated(), 6, 1);
    s = act(s, 0, { type: 'move', from: 13, to: 7, die: 6 }, { now: T0, rng: Math.random }).session;
    s = act(s, 0, { type: 'move', from: 8, to: 7, die: 1 }, { now: T0, rng: Math.random }).session;
    s = act(s, 0, { type: 'confirm' }, { now: T0, rng: Math.random }).session;
    s = act(s, 1, { type: 'roll' }, { now: T0, rng: diceRng(3, 3) }).session;
    expect(s.dice[1]).toEqual({ rolls: 1, doubles: 1, total: 6, faces: [0, 0, 2, 0, 0, 0] });
    expect(s.dice[0].rolls).toBe(0); // the opening roll isn't counted as a roll
  });

  it('a finished game is added to the series once; the next starts when both are ready', () => {
    const opts = { now: T0, rng: Math.random };
    let s = opened(seated({ mode: 'match', matchLength: 3 }), 6, 1);
    expect(() => ready(s, 0, opts)).toThrow(SessionError); // not over yet
    s = act(s, 0, { type: 'resign', level: 2 }, opts).session;
    const r = act(s, 1, { type: 'accept-resign' }, opts);
    s = r.session;
    expect(s.game.phase).toBe('over');
    expect(s.series.points).toEqual([0, 2]);
    expect(s.series.history).toHaveLength(1);
    expect(s.series.nextIsCrawford).toBe(true);
    expect(s.clock.deadline).toBe(null);
    const one = ready(s, 1, opts); // Bob first: nothing starts until Ann is ready too
    expect(one.events).toEqual([{ type: 'ready', player: 1 }]);
    expect(one.session.game.phase).toBe('over');
    expect(viewFor(one.session, 0, NONE, T0).ready).toEqual([false, true]);
    const n = ready(one.session, 0, opts);
    expect(n.events).toEqual([
      { type: 'ready', player: 0 },
      { type: 'new-game', gameNo: 2 },
    ]);
    expect(n.session.ready).toEqual([false, false]);
    expect(n.session.game.phase).toBe('opening');
    expect(n.session.game.crawford).toBe(true); // Bob is at match point: Crawford game
    expect(n.session.series.history).toHaveLength(1);
  });

  it('reports the match winner', () => {
    const opts = { now: T0, rng: Math.random };
    let s = opened(seated({ mode: 'match', matchLength: 3 }), 6, 1);
    const r = act(s, 1, { type: 'resign', level: 3 }, opts); // (settles at once: nothing better to win)
    expect(r.events).toContainEqual({ type: 'match-won', player: 0 });
    expect(r.session.lastMatchWinner).toBe(0);
    expect(r.session.series.matchesWon).toEqual([1, 0]);
  });

  it('a resignation the other player could still do better than waits for their answer', () => {
    const opts = { now: T0, rng: Math.random };
    const s = act(opened(seated(), 6, 1), 1, { type: 'resign', level: 2 }, opts).session;
    expect(s.game.resign).toEqual({ from: 1, level: 2 });
    expect(act(s, 0, { type: 'reject-resign' }, opts).session.game.phase).toBe('moving');
  });

  it('a resignation for all there is to win is accepted at once', () => {
    const opts = { now: T0, rng: Math.random };
    const resigns = (s, level) => act(s, 1, { type: 'resign', level }, opts);
    // The most a game can bring.
    const r = resigns(opened(seated(), 6, 1), 3);
    expect(r.events.map((e) => e.type)).toEqual(['resign-offer', 'resign-accepted']);
    expect(r.session.game.result).toMatchObject({ winner: 0, points: 3, resignedAs: 'backgammon' });
    expect(r.session.series.points).toEqual([3, 0]);
    // Jacoby with the cube in the middle: any win is a single.
    const money = { mode: 'money', stake: 10, bankroll: 200 };
    expect(resigns(opened(seated(money), 6, 1), 1).session.game.phase).toBe('over');
    const gammons = opened(seated({ ...money, jacoby: false }), 6, 1);
    expect(resigns(gammons, 1).session.game.phase).toBe('moving');
    // All the money the player resigning has left.
    gammons.series.balance = [390, 10];
    expect(resigns(gammons, 1).session.lastMatchWinner).toBe(0);
    // The match.
    const match = opened(seated({ mode: 'match', matchLength: 3 }), 6, 1);
    expect(resigns(match, 1).session.game.phase).toBe('moving');
    match.series.points = [2, 0];
    expect(resigns(match, 1).session.lastMatchWinner).toBe(0);
  });

  it('rematch: the guest asks, the host chooses the format, the guest accepts it, then it starts', () => {
    const opts = { now: T0, rng: Math.random };
    let s = opened(seated({ mode: 'match', matchLength: 3, timer: 30 }), 6, 1);
    s = act(s, 1, { type: 'resign', level: 3 }, opts).session; // Ann wins the match
    expect(s.series.points).toEqual([3, 0]); // the final score stays up until the rematch starts
    // The guest asks first: no game yet, the host still has to choose.
    s = ready(s, 1, opts).session;
    expect(s.game.phase).toBe('over');
    expect(s.proposal).toBe(null);
    const options = { mode: 'match', matchLength: 7, crawford: false, cube: true, timer: 60 };
    s = ready(s, 0, { ...opts, options }).session;
    expect(s.game.phase).toBe('over'); // the guest still has to accept this format
    expect(s.ready).toEqual([true, false]);
    const r = ready(s, 1, opts);
    expect(r.events.at(-1)).toEqual({ type: 'new-game', gameNo: 2 });
    const n = r.session;
    expect(n.options).toEqual(options);
    expect(n.series.matchLength).toBe(7);
    expect(n.series.crawford).toBe(false);
    expect(n.series.points).toEqual([0, 0]);
    expect(n.series.matchesWon).toEqual([1, 0]); // the record is kept
    expect(n.lastMatchWinner).toBe(null);
  });

  it('games get the cube the format says', () => {
    const money = seated({ mode: 'money', stake: 10, bankroll: 200, beaver: false }).game;
    expect(money).toMatchObject({ noCube: false, maxCube: 32, jacoby: true, beaver: false });
    expect(seated({ mode: 'match', matchLength: 1 }).game.noCube).toBe(true);
    expect(seated({ mode: 'tally', cube: false }).game.noCube).toBe(true);
    expect(seated({ mode: 'match', matchLength: 5 }).game).toMatchObject({ noCube: false, maxCube: 64 });
  });

  it('rematch: the host proposes first, and it waits for the guest', () => {
    const opts = { now: T0, rng: Math.random };
    let s = opened(seated({ mode: 'match', matchLength: 3 }), 6, 1);
    s = act(s, 0, { type: 'resign', level: 3 }, opts).session; // Bob wins the match
    s = ready(s, 0, { ...opts, options: { mode: 'tally' } }).session;
    expect(s.game.phase).toBe('over');
    expect(viewFor(s, 1, NONE, T0).proposal).toEqual({
      mode: 'tally',
      matchLength: null,
      crawford: false,
      cube: true,
      timer: 0,
    });
    s = ready(s, 1, opts).session;
    expect(s.game.phase).toBe('opening');
    expect(s.series.mode).toBe('tally');
  });
});

describe('avatars', () => {
  it('are set on joining or later, shown to both, and only ones we have', () => {
    let s = createSession({ code: 'ABCDEF', name: 'Ann', options: {}, token: 'a', now: T0 });
    s = join(s, { seat: 1, name: 'Bob', avatar: 'punk', token: 'b', connected: NONE, now: T0 });
    expect(viewFor(s, 0, NONE, T0).seats.map((x) => x.avatar)).toEqual([null, 'punk']);
    s = setAvatar(s, 0, 'miami');
    expect(viewFor(s, 1, NONE, T0).seats[0].avatar).toBe('miami');
    expect(setAvatar(s, 0, '<svg>')).toBe(s);
    expect(setAvatar(s, 0, undefined)).toBe(s); // an older page doesn't send one
  });
});

describe('turn timer', () => {
  it('no timer: no deadline', () => {
    const s = opened(seated(), 6, 1);
    expect(s.clock.deadline).toBe(null);
    expect(nextAlarm(s)).toBe(T0 + EXPIRE_MS);
  });

  it("doesn't start until someone makes the opening roll, then runs for the other player", () => {
    let s = seated({ timer: 30 });
    expect(s.clock.deadline).toBe(null);
    expect(nextAlarm(s)).toBe(T0 + EXPIRE_MS);
    expect(tick(s, { now: T0 + 60_000, rng: diceRng(2) }).session).toBe(s);
    s = act(s, 0, { type: 'roll' }, { now: T0 + 5000, rng: diceRng(6) }).session;
    expect(clockOn(s.game)).toBe(1);
    expect(s.clock.deadline).toBe(T0 + 5000 + 30_000);
    expect(tick(s, { now: T0 + 30_000, rng: diceRng(2) }).session).toBe(s); // not due yet
    const r = tick(s, { now: T0 + 35_000, rng: diceRng(2) });
    expect(r.events[0]).toEqual({ type: 'timeout', player: 1, count: 1 });
    expect(r.session.game.phase).toBe('moving');
    expect(r.session.game.turn).toBe(0);
    // Ann's clock starts after the replay of Bob's roll.
    expect(r.session.clock.deadline).toBe(T0 + 35_000 + REPLAY_ROLL_MS + 30_000);
  });

  it('after an opening tie the clock waits for a roll again', () => {
    let s = seated({ timer: 30 });
    s = act(s, 0, { type: 'roll' }, { now: T0, rng: diceRng(3) }).session;
    s = act(s, 1, { type: 'roll' }, { now: T0, rng: diceRng(3) }).session;
    expect(s.clock.deadline).toBe(null);
  });

  it('runs out mid-turn: finishes the move, confirms, and the next player gets a fresh clock', () => {
    let s = opened(seated({ timer: 60 }), 6, 1, T0);
    expect(clockOn(s.game)).toBe(0);
    s = act(s, 0, { type: 'move', from: 13, to: 7, die: 6 }, { now: T0 + 10_000, rng: Math.random }).session;
    expect(s.clock.deadline).toBe(T0 + 60_000); // moving doesn't reset the clock
    expect(nextAlarm(s)).toBe(T0 + 60_000);
    const r = tick(s, { now: T0 + 60_000, rng: Math.random });
    expect(r.events).toContainEqual({ type: 'turn', player: 1 });
    expect(r.session.game.phase).toBe('start');
    expect(r.session.game.turn).toBe(1);
    // The next clock starts once clients have replayed the timer's move.
    expect(r.session.clock.deadline).toBe(T0 + 120_000 + REPLAY_MOVE_MS);
    // Kept the move already made: the timeout only added one move, with the other die.
    const added = r.events.filter((e) => e.type === 'move');
    expect(added).toHaveLength(1);
    expect(added[0].move.die).toBe(1);
  });

  it('a pending double times out as taken, on the receiver clock', () => {
    let s = opened(seated({ timer: 30 }), 6, 1);
    const o = { now: T0, rng: Math.random };
    s = act(s, 0, { type: 'move', from: 13, to: 7, die: 6 }, o).session;
    s = act(s, 0, { type: 'move', from: 8, to: 7, die: 1 }, o).session;
    s = act(s, 0, { type: 'confirm' }, o).session;
    s = act(s, 1, { type: 'double' }, { now: T0 + 1000, rng: Math.random }).session;
    expect(clockOn(s.game)).toBe(0);
    const r = tick(s, { now: T0 + 31_000, rng: Math.random });
    expect(r.session.game.cube).toEqual({ value: 2, owner: 0 });
    expect(r.session.game.phase).toBe('start');
    expect(r.session.game.turn).toBe(1);
  });
});

describe('rolls with no legal moves', () => {
  it('pass automatically after a short pause', () => {
    let s = opened(seated(), 6, 1);
    // Ann on the bar against Bob's closed home board: no roll can enter.
    const pos = [new Array(26).fill(0), new Array(26).fill(0)];
    pos[0][25] = 1;
    pos[0][6] = 14;
    for (let i = 1; i <= 6; i++) pos[1][i] = 2;
    pos[1][13] = 3;
    s = { ...s, game: { ...s.game, phase: 'start', turn: 0, dice: null, plays: null, played: [], pos } };
    s = act(s, 0, { type: 'roll' }, { now: T0, rng: diceRng(5, 2) }).session;
    expect(s.autoPassAt).toBe(T0 + AUTO_PASS_MS);
    expect(nextAlarm(s)).toBe(T0 + AUTO_PASS_MS);
    const r = tick(s, { now: T0 + AUTO_PASS_MS, rng: Math.random });
    expect(r.events[0]).toEqual({ type: 'pass', player: 0 });
    expect(r.session.game.turn).toBe(1);
    expect(r.session.game.phase).toBe('start');
    expect(r.session.autoPassAt).toBe(null);
  });
});

describe('chat and reactions', () => {
  it('stores messages, caps the history, rate-limits', () => {
    let s = seated();
    const m = chat(s, 0, '  gg  ', { now: T0 });
    expect(m.message).toEqual({ id: 1, seat: 0, text: 'gg', at: T0 });
    expect(() => chat(s, 0, '   ', { now: T0 })).toThrow(SessionError);
    s = m.session;
    for (let i = 0; i < 4; i++) s = chat(s, 0, 'hi', { now: T0 }).session;
    expect(() => chat(s, 0, 'hi', { now: T0 })).toThrow(/Slow down/);
    s = chat(s, 1, 'hi', { now: T0 }).session; // the other player has their own limit
    for (let i = 0; i < CHAT_KEEP + 10; i++) s = chat(s, 1, `m${i}`, { now: T0 + 10_000 * (i + 1) }).session;
    expect(s.chat).toHaveLength(CHAT_KEEP);
    expect(s.chat.at(-1).text).toBe(`m${CHAT_KEEP + 9}`);
  });

  it('a game between strangers from the lobby has no typed chat, only reactions', () => {
    let s = createSession({ code: 'ABCDEF', name: 'Ann', options: {}, token: 'a', now: T0, matched: true });
    s = join(s, { seat: 1, name: 'Bob', token: 'b', connected: NONE, now: T0 });
    expect(() => chat(s, 0, 'hi', { now: T0 })).toThrow(/Chat is off/);
    expect(() => react(s, 0, '🔥', { now: T0 })).not.toThrow();
    expect(viewFor(s, 1, NONE, T0).matched).toBe(true);
    expect(viewFor(seated(), 1, NONE, T0).matched).toBe(false);
  });

  it('only known reactions, rate-limited', () => {
    let s = seated();
    expect(() => react(s, 0, '💩', { now: T0 })).toThrow(SessionError);
    for (let i = 0; i < 3; i++) s = react(s, 0, '🔥', { now: T0 });
    expect(() => react(s, 0, '🔥', { now: T0 })).toThrow(/Slow down/);
    expect(() => react(s, 0, '🔥', { now: T0 + 3000 })).not.toThrow();
  });
});

describe('game log', () => {
  it('keeps game events (not presence), the most recent LOG_KEEP', () => {
    let s = seated();
    s = logEvents(s, [{ type: 'presence' }]);
    expect(s.log).toBeUndefined();
    s = logEvents(s, [{ type: 'roll', player: 0, dice: [3, 1] }, { type: 'presence' }]);
    expect(s.log).toEqual([{ type: 'roll', player: 0, dice: [3, 1] }]);
    for (let i = 0; i < LOG_KEEP + 5; i++) s = logEvents(s, [{ type: 'turn', player: i % 2, n: i }]);
    expect(s.log).toHaveLength(LOG_KEEP);
    expect(s.log.at(-1).n).toBe(LOG_KEEP + 4);
  });
});

describe('expiry', () => {
  it('expires ~90 days after the last activity', () => {
    let s = seated();
    expect(isExpired(s, T0 + EXPIRE_MS - 1)).toBe(false);
    s = chat(s, 0, 'still here', { now: T0 + 1000 }).session;
    expect(isExpired(s, T0 + EXPIRE_MS)).toBe(false);
    expect(isExpired(s, T0 + 1000 + EXPIRE_MS)).toBe(true);
  });
});

describe('forfeit after timeouts in a row', () => {
  /** Let the clock run out once (at its deadline). */
  const expire = (s) => tick(s, { now: s.clock.deadline, rng: diceRng(3, 2) });

  it('the third timeout in a row forfeits, scored by the board as it stands', () => {
    let s = opened(seated({ timer: 30 }), 6, 1);
    let r = expire(s); // Ann's first turn
    expect(r.session.timeouts).toEqual([1, 0]);
    s = act(
      r.session,
      1,
      { type: 'roll' },
      { now: r.session.clock.deadline - 1000, rng: diceRng(5, 4) },
    ).session;
    s = expire(s).session; // Bob runs out mid-turn
    expect(s.timeouts).toEqual([1, 1]);
    s = expire(s).session; // Ann again
    expect(s.timeouts).toEqual([2, 1]);
    s = expire(s).session; // Bob again
    r = expire(s); // Ann's third in a row
    expect(r.events[0]).toEqual({ type: 'timeout', player: 0, count: 3 });
    expect(r.events[1].type).toBe('forfeit');
    const g = r.session.game;
    expect(g.phase).toBe('over');
    // Ann still has checkers in Bob's home board, but a forfeit is at most a gammon.
    expect(g.result).toMatchObject({ winner: 1, kind: 'forfeit', forfeitAs: 'gammon', points: 2 });
    expect(r.session.series.points).toEqual([0, 2]);
  });

  it('acting resets the count', () => {
    let s = opened(seated({ timer: 30 }), 6, 1);
    s = expire(s).session; // Ann
    s = expire(s).session; // Bob
    s = act(s, 0, { type: 'roll' }, { now: s.clock.deadline - 1000, rng: diceRng(3, 2) }).session;
    expect(s.timeouts).toEqual([0, 1]);
  });
});

describe('pausing', () => {
  const at = (now) => ({ now });

  it('needs a timer', () => {
    expect(() => pause(opened(seated(), 6, 1), 0, 'ask', at(T0))).toThrow(SessionError);
  });

  it('pauses once the other player agrees, and resumes when both are ready, with the time left', () => {
    let s = opened(seated({ timer: 60 }), 6, 1); // Ann's clock: deadline T0 + 60 s
    s = pause(s, 0, 'ask', at(T0 + 10_000)).session;
    expect(() => pause(s, 0, 'agree', at(T0 + 10_000))).toThrow(SessionError); // not your own
    expect(s.clock.deadline).toBe(T0 + 60_000); // still running while asked
    s = pause(s, 1, 'agree', at(T0 + 20_000)).session;
    expect(s.pause).toMatchObject({ paused: true, clockLeft: 40_000 });
    expect(s.clock.deadline).toBe(null);
    expect(tick(s, { now: T0 + 999_000, rng: Math.random }).session).toBe(s); // nothing runs out
    expect(() => act(s, 0, { type: 'move', from: 13, to: 7, die: 6 }, { now: T0, rng: Math.random })).toThrow(
      SessionError,
    );
    s = pause(s, 1, 'resume', at(T0 + 500_000)).session;
    expect(s.pause.paused).toBe(true); // Ann hasn't said yet
    const r = pause(s, 0, 'resume', at(T0 + 600_000));
    expect(r.events.at(-1)).toEqual({ type: 'resumed' });
    expect(r.session.pause).toBe(null);
    expect(r.session.clock.deadline).toBe(T0 + 640_000);
  });

  it('can be declined or withdrawn', () => {
    let s = opened(seated({ timer: 30 }), 6, 1);
    s = pause(s, 0, 'ask', at(T0)).session;
    expect(pause(s, 1, 'decline', at(T0)).session.pause).toBe(null);
    expect(() => pause(s, 1, 'cancel', at(T0))).toThrow(SessionError);
    expect(pause(s, 0, 'cancel', at(T0)).session.pause).toBe(null);
  });
});

describe('ending a session', () => {
  it('keeps it read-only: nothing can be played, the clock stops, the view says who ended it', () => {
    let s = opened(seated({ timer: 30 }), 6, 1);
    const r = endSession(s, 1, { now: T0 + 1000 });
    s = r.session;
    expect(r.events).toEqual([{ type: 'session-ended', player: 1 }]);
    expect(s.clock.deadline).toBe(null);
    expect(nextAlarm(s)).toBe(T0 + 1000 + EXPIRE_MS);
    const o = { now: T0 + 2000, rng: Math.random };
    expect(() => act(s, 0, { type: 'move', from: 13, to: 7, die: 6 }, o)).toThrow(SessionError);
    expect(() => chat(s, 0, 'hi', o)).toThrow(SessionError);
    expect(() => join(s, { seat: 1, name: 'Eve', token: 't', connected: NONE, now: T0 })).toThrow(
      SessionError,
    );
    expect(tick(s, { now: T0 + 999_000, rng: Math.random }).session).toBe(s);
    expect(viewFor(s, 0, NONE, T0).ended).toEqual({ by: 1, at: T0 + 1000 });
    const v = endedView(s, NONE, T0);
    expect(v.you).toBe(null);
    expect(v.series.points).toEqual([0, 0]);
    expect(endSession(s, 0, { now: T0 }).session).toBe(s); // already ended
  });
});

describe('a turn with no choices', () => {
  it('ends by itself once clients have shown the forced moves', () => {
    let s = opened(seated(), 6, 1);
    // Ann (seat 0) has two on the bar; Bob blocks every entry point but her 20 (a 5).
    const side = (o) => Object.assign(new Array(26).fill(0), o);
    s = {
      ...s,
      game: {
        ...s.game,
        phase: 'start',
        turn: 0,
        dice: null,
        plays: null,
        played: [],
        auto: [],
        pos: [side({ 25: 2, 6: 13 }), side({ 6: 2, 4: 2, 3: 2, 2: 2, 1: 2, 13: 5 })],
      },
    };
    const r = act(s, 0, { type: 'roll' }, { now: T0, rng: diceRng(5, 3) });
    expect(r.events.filter((e) => e.forced)).toHaveLength(1); // only one can enter, with the 5
    const due = T0 + REPLAY_ROLL_MS + FORCED_MOVE_MS + AUTO_DONE_MS;
    expect(r.session.autoPassAt).toBe(due);
    expect(tick(r.session, { now: due - 1, rng: Math.random }).session).toBe(r.session);
    const t = tick(r.session, { now: due, rng: Math.random });
    expect(t.events.map((e) => e.type)).toEqual(['turn']); // not 'pass': she did move
    expect(t.session.game.turn).toBe(1);
  });
});

describe('turn notifications', () => {
  const opts = { now: T0, rng: Math.random };
  it('waits on whoever has to decide: the other opening roller, the mover, the doubled player', () => {
    let s = seated();
    expect(waitingOn(s)).toBe(null); // nobody has rolled for the start
    s = act(s, 0, { type: 'roll' }, { now: T0, rng: diceRng(6) }).session;
    expect(waitingOn(s)).toBe(1);
    expect(turnNotice(s, 1)).toEqual({
      title: 'Your turn vs. Ann',
      body: 'Ann rolled for the start: your roll',
    });
    s = act(s, 1, { type: 'roll' }, { now: T0, rng: diceRng(1) }).session;
    expect(waitingOn(s)).toBe(0); // Ann moves her 6-1
    s = act(s, 0, { type: 'move', from: 13, to: 7, die: 6 }, opts).session;
    s = act(s, 0, { type: 'move', from: 8, to: 7, die: 1 }, opts).session;
    s = act(s, 0, { type: 'confirm' }, opts).session;
    expect(waitingOn(s)).toBe(1);
    expect(turnNotice(s, 1).body).toBe('Your roll');
    s = act(s, 1, { type: 'double' }, opts).session;
    expect(waitingOn(s)).toBe(0);
    expect(turnNotice(s, 0)).toEqual({ title: 'Your turn vs. Bob', body: 'Bob doubled to 2: take or drop?' });
  });

  it('waits on nobody when the game is over or the session has ended', () => {
    let s = opened(seated(), 6, 1);
    s = act(s, 0, { type: 'resign', level: 1 }, opts).session;
    expect(waitingOn(s)).toBe(1);
    expect(turnNotice(s, 1).body).toBe('Ann offers to resign');
    s = act(s, 1, { type: 'accept-resign' }, opts).session;
    expect(waitingOn(s)).toBe(null);
    s = endSession(opened(seated(), 6, 1), 0, opts).session;
    expect(waitingOn(s)).toBe(null);
  });
});
