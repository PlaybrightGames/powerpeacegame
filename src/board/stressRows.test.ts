import { describe, it, expect } from 'vitest';
import { hexRadiusCells } from '../lib/planetPresets';
import {
  hexSpiral,
  stressRows,
  stressCountFromUrl,
  stressHeavyFromUrl,
  STRESS_MIX,
  STRESS_MIX_HEAVY,
} from './stressRows';

describe('hexSpiral', () => {
  it('starts at the origin and returns exactly the count asked for', () => {
    expect(hexSpiral(0)).toEqual([]);
    expect(hexSpiral(1)).toEqual([{ q: 0, r: 0 }]);
    expect(hexSpiral(50)).toHaveLength(50);
    expect(hexSpiral(50)[0]).toEqual({ q: 0, r: 0 });
  });

  it('emits no duplicate cells — two pieces in one cell would understate the draw count', () => {
    const cells = hexSpiral(200);
    const keys = new Set(cells.map((c) => `${c.q},${c.r}`));
    expect(keys.size).toBe(200);
  });

  it('stays well inside a planet disc (hexRadiusCells() rings: 15 at the 1.125 cell)', () => {
    // Cube distance from the origin is the ring index; 50 cells must stay on the planet.
    const ring = (q: number, r: number) => Math.max(Math.abs(q), Math.abs(r), Math.abs(-q - r));
    for (const c of hexSpiral(50)) expect(ring(c.q, c.r)).toBeLessThanOrEqual(hexRadiusCells());
  });
});

describe('stressRows', () => {
  const planetIds = ['acra', 'magister', 'quoron', 'zy'];
  const nations = ['A', 'B', 'C'];

  it('builds perPlanet rows for every planet', () => {
    const rows = stressRows({ planetIds, perPlanet: 50, nations });
    expect(rows).toHaveLength(200);
    for (const id of planetIds) {
      expect(rows.filter((r) => r.planet_id === id)).toHaveLength(50);
    }
  });

  it('uses negative ids so a synthetic row can never collide with a real one', () => {
    const rows = stressRows({ planetIds, perPlanet: 10, nations });
    expect(rows.every((r) => r.id < 0)).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  it('spreads ownership so the team-colour shader runs for more than one nation', () => {
    const rows = stressRows({ planetIds, perPlanet: 12, nations });
    expect(new Set(rows.map((r) => r.nation))).toEqual(new Set(nations));
  });

  it('cycles the type mix rather than drawing one asset repeatedly', () => {
    const rows = stressRows({ planetIds: ['acra'], perPlanet: STRESS_MIX.length, nations });
    expect(new Set(rows.map((r) => r.type_key)).size).toBe(STRESS_MIX.length);
  });

  it('keeps Oil Refinery out of the default mix and in the heavy one', () => {
    expect(STRESS_MIX.some((t) => t.type_key === 'Oil Refinery')).toBe(false);
    expect(STRESS_MIX_HEAVY.some((t) => t.type_key === 'Oil Refinery')).toBe(true);
  });

  it('returns nothing for a zero or negative count, or with no planets', () => {
    expect(stressRows({ planetIds, perPlanet: 0, nations })).toEqual([]);
    expect(stressRows({ planetIds: [], perPlanet: 50, nations })).toEqual([]);
  });

  it('places every piece on a distinct cell within a planet', () => {
    const rows = stressRows({ planetIds: ['acra'], perPlanet: 50, nations });
    const keys = new Set(rows.map((r) => `${r.q},${r.r}`));
    expect(keys.size).toBe(50);
  });
});

describe('stressCountFromUrl', () => {
  it('is inert outside a dev build, whatever the URL says', () => {
    expect(stressCountFromUrl('http://x/#/board?stress=50', false)).toBe(0);
  });

  it('reads the count from a hash route query', () => {
    expect(stressCountFromUrl('http://x/#/board?stress=50', true)).toBe(50);
  });

  it('is 0 when absent, malformed or non-positive', () => {
    expect(stressCountFromUrl('http://x/#/board', true)).toBe(0);
    expect(stressCountFromUrl('http://x/#/board?stress=abc', true)).toBe(0);
    expect(stressCountFromUrl('http://x/#/board?stress=-5', true)).toBe(0);
  });

  it('caps the count so a typo cannot hang the tab', () => {
    expect(stressCountFromUrl('http://x/#/board?stress=99999', true)).toBe(400);
  });

  it('reads the heavy flag independently', () => {
    expect(stressHeavyFromUrl('http://x/#/board?stress=50&heavy=1')).toBe(true);
    expect(stressHeavyFromUrl('http://x/#/board?stress=50')).toBe(false);
  });
});
