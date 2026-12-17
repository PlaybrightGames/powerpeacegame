// The board's crowds: only Troops and Tanks standing on the ground share a cell (founder,
// 2026-12-16), and a piece eases into its spot.
import { describe, expect, it } from 'vitest';
import { boardCrowds, crowdCell, easeToward } from './pieceCrowds';
import type { LivePiece } from './livePieces';
import type { CrossJourney, Journey } from './journey';

const piece = (id: number, over: Partial<LivePiece> = {}): LivePiece => ({
  key: `unit:${id}`,
  kind: 'unit',
  globalId: id,
  slot: 0,
  q: 1,
  r: 2,
  layer: 0,
  nationId: 'A',
  typeKey: 'Troops',
  planetId: 'acra',
  facing: 0,
  ...over,
});

describe('crowdCell', () => {
  it('puts a standing Troops or Tank on its cell', () => {
    expect(crowdCell(piece(1))).toBe('acra:1:2');
    expect(crowdCell(piece(1, { typeKey: 'Tank' }))).toBe('acra:1:2');
  });
  it('leaves every other piece out: other units, structures', () => {
    expect(crowdCell(piece(1, { typeKey: 'Truck' }))).toBeNull();
    expect(crowdCell(piece(1, { kind: 'facility', typeKey: 'Troops' }))).toBeNull();
  });
  it('leaves out a piece on the move, in the air, or in open space', () => {
    expect(crowdCell(piece(1, { journey: {} as Journey }))).toBeNull();
    expect(crowdCell(piece(1, { crossJourney: {} as CrossJourney }))).toBeNull();
    expect(crowdCell(piece(1, { hover: 5 }))).toBeNull();
    expect(crowdCell(piece(1, { planetId: null }))).toBeNull();
  });
});

describe('boardCrowds', () => {
  it('fans out two Troops on one cell; one alone stays centred', () => {
    const plan = boardCrowds([piece(1), piece(2), piece(3, { q: 9 })]);
    expect(plan.offsets.get('unit:1')).not.toEqual(plan.offsets.get('unit:2'));
    expect(plan.offsets.has('unit:3')).toBe(false);
  });

  it('mixes Troops and Tanks', () => {
    const plan = boardCrowds([piece(1), piece(2, { typeKey: 'Tank' })]);
    expect(plan.offsets.size).toBe(2);
  });

  it('draws old data as before: two Trucks together, or a unit on a structure, stay centred and are never hidden', () => {
    const factory = piece(7, { key: 'facility:7', kind: 'facility', typeKey: 'Tier I Factory' });
    const plan = boardCrowds([piece(1, { typeKey: 'Truck' }), piece(2, { typeKey: 'Truck' }), factory, piece(3)]);
    expect(plan.offsets.size).toBe(0);
    expect(plan.hidden.size).toBe(0);
    expect(plan.overflow).toEqual([]);
  });

  it('lays a ghost out with the living, so it stays where its piece stood', () => {
    const before = boardCrowds([piece(1), piece(2)]);
    const after = boardCrowds([piece(1), { ...piece(2), frozenAt: 3 }]);
    expect(after.offsets).toEqual(before.offsets);
  });

  it('counts the seventh and on in a "+N"', () => {
    const plan = boardCrowds(Array.from({ length: 8 }, (_, i) => piece(i + 1)));
    expect(plan.overflow).toHaveLength(1);
    expect(plan.overflow[0].count).toBe(2);
  });
});

describe('easeToward', () => {
  it('moves part of the way each frame, independent of frame rate, and arrives', () => {
    const one = easeToward([0, 0, 0], [1, 0, -1], 0.1);
    expect(one[0]).toBeGreaterThan(0);
    expect(one[0]).toBeLessThan(1);
    const half = easeToward(easeToward([0, 0, 0], [1, 0, -1], 0.05), [1, 0, -1], 0.05);
    expect(half[0]).toBeCloseTo(one[0], 9);
    let p = [0, 0, 0];
    for (let i = 0; i < 200; i += 1) p = easeToward(p, [1, 0, -1], 1 / 60);
    expect(p).toEqual([1, 0, -1]);
  });
  it('snaps on an unusable step', () => {
    expect(easeToward([0, 0], [2, 3], 0)).toEqual([2, 3]);
    expect(easeToward([0, 0], [2, 3], Number.NaN)).toEqual([2, 3]);
  });
});
