// Tests for syncing a player's name, saved games and settings across devices (shared/sync.js).
import { describe, it, expect } from 'vitest';
import { mergeSync, cleanSync, emptySync, parseSyncCode, prettySyncCode, SYNC_SESSIONS } from './sync.js';

const game = (at, extra = {}) => ({ token: `t${at}`, seat: 0, opponent: 'Bob', score: '1–0', at, ...extra });

describe('sync', () => {
  it('keeps the newer name and settings', () => {
    const a = { name: { value: 'Ann', at: 5 }, prefs: { sound: { value: false, at: 9 } } };
    const b = {
      name: { value: 'Annie', at: 7 },
      prefs: { sound: { value: true, at: 3 }, singleTap: { value: true, at: 1 } },
    };
    const m = mergeSync(a, b);
    expect(m.name).toEqual({ value: 'Annie', at: 7 });
    expect(m.prefs).toEqual({ sound: { value: false, at: 9 }, singleTap: { value: true, at: 1 } });
  });

  it('keeps the newer avatar', () => {
    const at = (value, t) => ({ prefs: { avatar: { value, at: t } } });
    expect(mergeSync(at('punk', 2), at('miami', 5)).prefs.avatar.value).toBe('miami');
    expect(cleanSync(at('<b>', 2)).prefs.avatar).toBeUndefined();
  });

  it('combines saved games from both devices, the newer copy of each', () => {
    const a = { sessions: { ABC234: game(10), DEF567: game(3) } };
    const b = { sessions: { ABC234: game(4, { score: '0–0' }), GHJ789: game(8) } };
    const m = mergeSync(a, b);
    expect(Object.keys(m.sessions).sort()).toEqual(['ABC234', 'DEF567', 'GHJ789']);
    expect(m.sessions.ABC234.at).toBe(10);
    expect(m.sessions.ABC234.score).toBe('1–0');
  });

  it('merging is the same whichever way round, and never loses anything', () => {
    const a = { name: { value: 'A', at: 1 }, sessions: { ABC234: game(2) } };
    const b = { name: { value: 'B', at: 2 }, sessions: { DEF567: game(1) } };
    expect(mergeSync(a, b)).toEqual(mergeSync(b, a));
    expect(mergeSync(mergeSync(a, b), emptySync())).toEqual(mergeSync(a, b));
  });

  it('an ended game stays ended (syncing never brings it back)', () => {
    const a = { sessions: { ABC234: game(5) } };
    const b = { sessions: { ABC234: game(9, { ended: true }) } };
    expect(mergeSync(a, b).sessions.ABC234.ended).toBe(true);
    expect(mergeSync(b, a).sessions.ABC234.ended).toBe(true);
  });

  it('keeps only the most recently played games', () => {
    const sessions = {};
    for (let i = 0; i < SYNC_SESSIONS + 10; i++) {
      const code = ('ABCDEFGH'[i % 8] + 'J' + String(100 + i).replace(/[01]/g, '2') + 'K').slice(0, 6);
      sessions[code.padEnd(6, 'Z')] = game(i + 1);
    }
    const m = mergeSync({ sessions }, {});
    expect(Object.keys(m.sessions).length).toBeLessThanOrEqual(SYNC_SESSIONS);
  });

  it('drops malformed data', () => {
    const m = cleanSync({
      name: { value: '  ', at: 1 },
      prefs: { sound: { value: 'yes' }, other: { value: true } },
      sessions: {
        bad: game(1),
        ABC234: { token: 5, seat: 0 },
        DEF567: game(2, { seat: 3 }),
        GHJ789: game(3),
      },
    });
    expect(m.name).toBe(null);
    expect(m.prefs).toEqual({});
    expect(Object.keys(m.sessions)).toEqual(['GHJ789']);
  });

  it('reads codes however they are typed', () => {
    expect(parseSyncCode(' k7q4-mx2p ')).toBe('K7Q4MX2P');
    expect(parseSyncCode('K7Q4MX2')).toBe(null);
    expect(parseSyncCode('K7Q4MX20')).toBe(null); // no zero
    expect(prettySyncCode('K7Q4MX2P')).toBe('K7Q4 MX2P');
  });
});

describe('ended sessions', () => {
  it('keeps the over and ended flags', () => {
    const s = { token: 't', seat: 0, at: 5 };
    const d = cleanSync({
      sessions: { ABCDEF: { ...s, over: true }, GHJKLM: { ...s, ended: true, over: 'x' } },
    });
    expect(d.sessions.ABCDEF.over).toBe(true);
    expect(d.sessions.GHJKLM).toEqual({ ...s, opponent: null, score: null, ended: true });
  });
});

describe('the colour theme setting', () => {
  it('syncs as a short id, not as on/off', () => {
    const m = cleanSync({ prefs: { theme: { value: 'sunset', at: 3 }, sound: { value: 'sunset' } } });
    expect(m.prefs).toEqual({ theme: { value: 'sunset', at: 3 } });
    expect(cleanSync({ prefs: { theme: { value: true } } }).prefs).toEqual({});
  });
});
