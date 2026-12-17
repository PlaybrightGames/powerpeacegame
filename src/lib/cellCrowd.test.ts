// Troops and Tanks sharing a cell fan out round it (founder, 2026-12-16: "i need to be able to see
// them separately so I know there are two"; "Only troops and tanks should ever be placed in the same
// cell. They can follow the overlap but visible suggestion").
import { describe, expect, it } from 'vitest';
import {
  CROWD_SPACING,
  MAX_SPREAD,
  MIN_RING,
  crowds,
  layoutCell,
  overflowLabel,
  planCrowds,
  ringRadius,
  type CrowdMember,
} from './cellCrowd';

const unit = (id: number, over: Partial<CrowdMember> = {}): CrowdMember => ({
  key: `unit:${id}`,
  nationId: 'A',
  typeKey: 'Troops',
  id,
  ...over,
});
const troops = (n: number) => Array.from({ length: n }, (_, i) => unit(i + 1));

/** Every drawn piece at a DIFFERENT spot, neighbours at least the spacing apart (visible, clickable). */
function expectSeparate(offsets: Map<string, readonly [number, number]>) {
  const spots = [...offsets.values()];
  for (let i = 0; i < spots.length; i += 1) {
    for (let j = i + 1; j < spots.length; j += 1) {
      expect(Math.hypot(spots[i][0] - spots[j][0], spots[i][1] - spots[j][1])).toBeGreaterThanOrEqual(Math.min(CROWD_SPACING, 2 * MIN_RING) - 1e-9);
    }
  }
}

describe('crowds', () => {
  it('lets only Troops and Tanks share a cell', () => {
    expect(crowds('Troops')).toBe(true);
    expect(crowds('Tank')).toBe(true);
    for (const t of ['Truck', 'Worker', 'Plane', 'Space Fighter', 'City', null, undefined]) expect(crowds(t)).toBe(false);
  });
});

describe('ringRadius', () => {
  it('is 0 for one, never under the minimum, and GROWS with the count', () => {
    expect(ringRadius(1)).toBe(0);
    expect(ringRadius(2)).toBe(MIN_RING);
    for (let k = 3; k < MAX_SPREAD; k += 1) expect(ringRadius(k + 1)).toBeGreaterThan(ringRadius(k));
  });
});

describe('layoutCell', () => {
  it('leaves ONE piece centred — exactly as before', () => {
    const laid = layoutCell([unit(1)]);
    expect(laid.offsets.get('unit:1')).toEqual([0, 0]);
    expect(laid.overflow).toBe(0);
  });

  it('fans two, three and six out round the centre, each at its own spot', () => {
    for (const n of [2, 3, 6]) {
      const laid = layoutCell(troops(n));
      expect(laid.offsets.size).toBe(n);
      expect(laid.overflow).toBe(0);
      for (const [x, z] of laid.offsets.values()) expect(Math.hypot(x, z)).toBeCloseTo(ringRadius(n), 9);
      expectSeparate(laid.offsets);
    }
  });

  it(`draws at most ${MAX_SPREAD}: from seven on, the rest are counted as "+N"`, () => {
    for (const n of [7, 10]) {
      const m = troops(n);
      const laid = layoutCell(m);
      expect(laid.offsets.size).toBe(MAX_SPREAD);
      expect(laid.overflow).toBe(n - MAX_SPREAD);
      expect(laid.hidden).toEqual(m.slice(MAX_SPREAD).map((x) => x.key));
    }
  });

  it('mixes Troops and Tanks in one crowd', () => {
    const laid = layoutCell([unit(1), unit(2, { typeKey: 'Tank' })]);
    expect(laid.offsets.size).toBe(2);
    expectSeparate(laid.offsets);
  });

  it('is deterministic: the same spots whatever order they arrive in, ordered nation → type → id', () => {
    const m = [unit(3, { nationId: 'B' }), unit(2), unit(1), unit(4, { typeKey: 'Tank' })];
    const a = layoutCell(m);
    expect(layoutCell([...m].reverse()).offsets).toEqual(a.offsets);
    // First in order (A / Tank) takes the first spot, along +x.
    const [x, z] = a.offsets.get('unit:4')!;
    expect(x).toBeGreaterThan(0);
    expect(z).toBeCloseTo(0, 9);
  });
});

describe('planCrowds', () => {
  type P = { key: string; cell: string; id: number; inCrowd?: boolean };
  const describePiece = (p: P) => (p.inCrowd === false ? null : { key: p.key, cell: p.cell, nationId: 'A', typeKey: 'Troops', id: p.id });

  it('fans out a shared cell and leaves a lone piece, and a piece in no crowd, alone', () => {
    const plan = planCrowds<P>(
      [
        { key: 'a', cell: 'acra:0:0', id: 1 },
        { key: 'b', cell: 'acra:0:0', id: 2 },
        { key: 'c', cell: 'acra:0:0', id: 3, inCrowd: false },
        { key: 'd', cell: 'acra:1:0', id: 4 },
      ],
      describePiece,
    );
    expect([...plan.offsets.keys()].sort()).toEqual(['a', 'b']);
    expect(plan.hidden.size).toBe(0);
    expect(plan.overflow).toEqual([]);
  });

  it('reports one "+N" per cell with more than six, with a member to place it by', () => {
    const items: P[] = Array.from({ length: 8 }, (_, i) => ({ key: `t${i}`, cell: 'acra:2:2', id: i }));
    const plan = planCrowds(items, describePiece);
    expect(plan.overflow).toHaveLength(1);
    expect(plan.overflow[0]).toMatchObject({ cell: 'acra:2:2', count: 2 });
    expect(plan.overflow[0].at.cell).toBe('acra:2:2');
    expect(plan.hidden.size).toBe(2);
  });

  it('counts a piece listed twice once', () => {
    const t: P = { key: 'dup', cell: 'c', id: 1 };
    const plan = planCrowds([t, t, { ...t, key: 'other', id: 2 }], describePiece);
    expect(plan.offsets.size).toBe(2);
  });
});

describe('overflowLabel', () => {
  it('says what the "+N" means', () => {
    expect(overflowLabel(1)).toBe('1 more piece on this cell, not drawn');
    expect(overflowLabel(3)).toBe('3 more pieces on this cell, not drawn');
  });
});
