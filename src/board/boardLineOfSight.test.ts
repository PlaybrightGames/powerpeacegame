import { describe, it, expect } from 'vitest';
import { boardLineOfSight } from './boardLineOfSight';
import { loadPlanetMap, type PlanetMap } from '../lib/mapData';
import { hexesInRange } from '../lib/hex';
import type { BoardPieceRow } from './livePieces';

// Magister in slot 1: flat at layer 0, a mountain (layer 4) at (0,0), water (layer 9) at (0,2).
const MAP: PlanetMap = loadPlanetMap({
  planetId: 'p1',
  tiles: hexesInRange(4).map((c) => {
    const mountain = c.q === 0 && c.r === 0;
    const lake = c.q === 0 && c.r === 2;
    return { q: c.q, r: c.r, height: 0, layer: mountain ? 4 : lake ? 9 : 0, type: lake ? ('ocean' as const) : ('plain' as const) };
  }),
});

const row = (kind: string, id: number, type_key: string, q: number, r: number): BoardPieceRow =>
  ({ kind, id, nation: 'B', type_key, planet_id: 'p1', q, r, layer: null }) as BoardPieceRow;

const los = (heightsKnown: boolean, rows: BoardPieceRow[] = []) =>
  boardLineOfSight({
    slotOf: (id) => (id === 'p1' ? 1 : undefined),
    mapFor: (slot) => (slot === 1 ? MAP : null),
    heightsKnown: () => heightsKnown,
    rows,
  });

describe('boardLineOfSight', () => {
  it('high ground blocks when the server holds the same heights', () => {
    expect(los(true)('p1', { q: -2, r: 0 }, { q: 2, r: 0 })).toBe('Blocked: high ground is in the way.');
  });
  it('water never blocks', () => {
    expect(los(true)('p1', { q: -2, r: 2 }, { q: 2, r: 2 })).toBeNull();
  });
  it('without the server’s heights, height never blocks — as on the server', () => {
    expect(los(false)('p1', { q: -2, r: 0 }, { q: 2, r: 0 })).toBeNull();
  });
  it('buildings block either way; units do not', () => {
    const rows = [row('facility', 7, 'Steel Mill', -1, 1), row('unit', 8, 'Tank', 0, 1)];
    expect(los(false, rows)('p1', { q: -2, r: 1 }, { q: 2, r: 1 })).toBe('Blocked: a Steel Mill stands in the way.');
    expect(los(false, [row('unit', 8, 'Tank', 0, 1)])('p1', { q: -2, r: 1 }, { q: 2, r: 1 })).toBeNull();
  });
  it('a planet not on the board: only buildings could block, and there are none', () => {
    expect(los(true)('p9', { q: -2, r: 0 }, { q: 2, r: 0 })).toBeNull();
  });
});
