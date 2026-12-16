import { describe, it, expect } from 'vitest';
import {
  HIGH_GROUND_REASON,
  buildingIndex,
  buildingName,
  buildingReason,
  cellsBetween,
  lineOfSightBlock,
  losApplies,
  withArticle,
  type LosGround,
  type LosWorld,
} from './lineOfSight';
import { axialLine } from './hex';

/** A world from a table of layers (`"q,r" → layer`), water cells and buildings. */
function world(
  layers: Record<string, number>,
  opts: { water?: string[]; buildings?: Record<string, string>; flat?: number | null } = {},
): LosWorld {
  const water = new Set(opts.water ?? []);
  return {
    groundAt: (q, r): LosGround | undefined => {
      const key = `${q},${r}`;
      if (key in layers) return { layer: layers[key], water: water.has(key) };
      return opts.flat === undefined || opts.flat === null ? undefined : { layer: opts.flat, water: water.has(key) };
    },
    buildingAt: (q, r) => opts.buildings?.[`${q},${r}`] ?? null,
  };
}

const A = { q: -2, r: 0 };
const B = { q: 2, r: 0 };

describe('cellsBetween', () => {
  it('is axialLine without its two ends', () => {
    expect(cellsBetween(A, B)).toEqual([{ q: -1, r: 0 }, { q: 0, r: 0 }, { q: 1, r: 0 }]);
    expect(cellsBetween(A, B)).toEqual(axialLine(A, B).slice(1, -1));
  });
  it('is empty for the same or touching cells', () => {
    expect(cellsBetween(A, A)).toEqual([]);
    expect(cellsBetween(A, { q: -1, r: 0 })).toEqual([]);
  });
});

describe('lineOfSightBlock — "Taller than both ends" (founder, 2026-12-16)', () => {
  it('a mountain higher than both ends blocks', () => {
    expect(lineOfSightBlock(A, B, world({ '-2,0': 1, '0,0': 3, '2,0': 2 }, { flat: 0 }))).toEqual({
      kind: 'high_ground',
      reason: HIGH_GROUND_REASON,
    });
  });
  it('a hill higher than one end but not the other does not block', () => {
    expect(lineOfSightBlock(A, B, world({ '-2,0': 1, '0,0': 2, '2,0': 3 }, { flat: 0 }))).toBeNull();
  });
  it('a cell level with the higher end does not block (strictly higher)', () => {
    expect(lineOfSightBlock(A, B, world({ '-2,0': 1, '0,0': 3, '2,0': 3 }, { flat: 0 }))).toBeNull();
  });
  it('water never blocks, whatever its layer', () => {
    expect(lineOfSightBlock(A, B, world({ '-2,0': 0, '0,0': 9, '2,0': 0 }, { water: ['0,0'], flat: 0 }))).toBeNull();
  });
  it('a building in between blocks, any nation, named with the right article', () => {
    expect(lineOfSightBlock(A, B, world({}, { flat: 0, buildings: { '0,0': 'Steel Mill' } }))?.reason).toBe(
      'Blocked: a Steel Mill stands in the way.',
    );
    expect(lineOfSightBlock(A, B, world({}, { flat: 0, buildings: { '1,0': 'Oil Refinery' } }))?.reason).toBe(
      'Blocked: an Oil Refinery stands in the way.',
    );
  });
  it('a building on either END does not block', () => {
    expect(lineOfSightBlock(A, B, world({}, { flat: 0, buildings: { '2,0': 'Steel Mill', '-2,0': 'City' } }))).toBeNull();
  });
  it('names the first blocker from the shooter’s side; a building wins on its own cell', () => {
    const w = world({ '-1,0': 5 }, { flat: 0, buildings: { '1,0': 'Steel Mill' } });
    expect(lineOfSightBlock(A, B, w)?.kind).toBe('high_ground');
    expect(lineOfSightBlock(B, A, w)?.kind).toBe('building');
    const both = world({ '0,0': 5 }, { flat: 0, buildings: { '0,0': 'City' } });
    expect(lineOfSightBlock(A, B, both)).toEqual({ kind: 'building', name: 'City', reason: 'Blocked: a City stands in the way.' });
  });
  it('unknown heights never block — an end, or the cell itself', () => {
    expect(lineOfSightBlock(A, B, world({ '0,0': 9, '2,0': 0 }))).toBeNull(); // shooter end unknown
    expect(lineOfSightBlock(A, B, world({ '-2,0': 0, '2,0': 0 }))).toBeNull(); // the cells between unknown
    expect(lineOfSightBlock(A, B, { groundAt: () => ({ layer: null, water: false }), buildingAt: () => null })).toBeNull();
  });
  it('buildings still block when no heights are known', () => {
    expect(lineOfSightBlock(A, B, world({}, { buildings: { '0,0': 'Launcher' } }))?.kind).toBe('building');
  });
  it('touching cells are never blocked', () => {
    expect(lineOfSightBlock(A, { q: -1, r: 0 }, world({}, { flat: 99 }))).toBeNull();
  });
});

describe('losApplies — ground gun attacks on one planet only', () => {
  it('applies to a ground or sea attacker aiming at its own planet', () => {
    expect(losApplies('surface', 'p1', 'p1')).toBe(true);
    expect(losApplies('sea', 'p1', 'p1')).toBe(true);
    expect(losApplies(null, 'p1', 'p1')).toBe(true);
  });
  it('never to a flyer ("One air level for now")', () => {
    expect(losApplies('air', 'p1', 'p1')).toBe(false);
  });
  it('never across frames or in open space', () => {
    expect(losApplies('surface', 'p1', 'p2')).toBe(false);
    expect(losApplies('surface', 'p1', null)).toBe(false);
    expect(losApplies('surface', null, null)).toBe(false);
  });
});

describe('buildings', () => {
  it('a facility by its type, a settlement by its type, nothing for a unit', () => {
    expect(buildingName('facility', 'Steel Mill')).toBe('Steel Mill');
    expect(buildingName('settlement', null)).toBe('Settlement');
    expect(buildingName('unit', 'Tank')).toBeNull();
  });
  it('picks the same building the server names: facilities first, then the lowest id', () => {
    const at = buildingIndex(
      [
        { kind: 'settlement', id: 1, type_key: 'City', planet_id: 'p1', q: 0, r: 0 },
        { kind: 'facility', id: 9, type_key: 'Oil Refinery', planet_id: 'p1', q: 0, r: 0 },
        { kind: 'facility', id: 7, type_key: 'Steel Mill', planet_id: 'p1', q: 0, r: 0 },
        { kind: 'unit', id: 3, type_key: 'Tank', planet_id: 'p1', q: 1, r: 0 },
        { kind: 'facility', id: 4, type_key: 'Launcher', planet_id: 'p2', q: 1, r: 0 },
      ],
      'p1',
    );
    expect(at(0, 0)).toBe('Steel Mill');
    expect(at(1, 0)).toBeNull();
  });
  it('withArticle / reasons match the server sentences', () => {
    expect(withArticle('ICBM Silo')).toBe('an ICBM Silo');
    expect(buildingReason('Military Base')).toBe('Blocked: a Military Base stands in the way.');
  });
});
