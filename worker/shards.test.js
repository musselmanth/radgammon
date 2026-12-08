// Tests for which game server holds a game (worker/shards.js).
import { describe, it, expect } from 'vitest';
import { REGIONS, SLOTS, regionOfCode, serverName, regionFor, codeInRegion } from './shards.js';
import { randomCode } from '../shared/protocol.js';

describe('game servers', () => {
  it('always sends a code to the same server, in its region', () => {
    const code = 'ABC234';
    expect(serverName(code)).toBe(serverName(code));
    expect(serverName(code)).toMatch(new RegExp(`^games-${regionOfCode(code)}-[0-${SLOTS - 1}]$`));
  });

  it('spreads codes over every region and slot', () => {
    const seen = new Set();
    for (let i = 0; i < 5000; i++) seen.add(serverName(randomCode()));
    expect(seen.size).toBe(REGIONS.length * SLOTS);
  });

  it('makes codes for the region asked for', () => {
    for (const region of REGIONS) expect(regionOfCode(codeInRegion(region, randomCode))).toBe(region);
  });

  it('finds the nearest region from where the request comes from', () => {
    expect(regionFor({ continent: 'NA', longitude: '-122.4' })).toBe('wnam');
    expect(regionFor({ continent: 'NA', longitude: '-74.0' })).toBe('enam');
    expect(regionFor({ continent: 'EU', longitude: '2.3' })).toBe('weur');
    expect(regionFor({ continent: 'EU', longitude: '37.6' })).toBe('eeur');
    expect(regionFor({ continent: 'AS', country: 'AE' })).toBe('me');
    expect(regionFor({ continent: 'AS', country: 'JP' })).toBe('apac');
    expect(regionFor({ continent: 'OC' })).toBe('oc');
    expect(regionFor({ continent: 'SA' })).toBe('sam');
    expect(regionFor({ continent: 'AF' })).toBe('afr');
    expect(regionFor(undefined)).toBe('enam');
  });
});
