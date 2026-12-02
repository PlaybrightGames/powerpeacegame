import { describe, it, expect } from 'vitest';
import {
  Axial,
  Layout,
  axialToCube,
  cubeToAxial,
  axialEquals,
  axialAdd,
  AXIAL_DIRECTIONS,
  axialNeighbor,
  axialNeighbors,
  axialLine,
  cubeDistance,
  axialDistance,
  cubeRound,
  axialRound,
  axialToWorld,
  worldToAxial,
  worldToAxialFractional,
  hexesInRange,
  axialDistance as dist,
} from './hex';

describe('axial ↔ cube', () => {
  it('round-trips axial → cube → axial', () => {
    const cases: Axial[] = [
      { q: 0, r: 0 },
      { q: 3, r: -2 },
      { q: -5, r: 4 },
      { q: 7, r: 0 },
    ];
    for (const a of cases) {
      expect(cubeToAxial(axialToCube(a))).toEqual(a);
    }
  });

  it('keeps the cube invariant x + y + z === 0', () => {
    const c = axialToCube({ q: 4, r: -1 });
    expect(c.x + c.y + c.z).toBe(0);
    expect(c).toEqual({ x: 4, y: -3, z: -1 });
  });
});

describe('neighbours', () => {
  it('has exactly six unique directions', () => {
    expect(AXIAL_DIRECTIONS).toHaveLength(6);
    const keys = new Set(AXIAL_DIRECTIONS.map((d) => `${d.q},${d.r}`));
    expect(keys.size).toBe(6);
  });

  it('every direction is a cube unit vector (distance 1 from origin)', () => {
    for (const d of AXIAL_DIRECTIONS) {
      expect(axialDistance({ q: 0, r: 0 }, d)).toBe(1);
    }
  });

  it('returns all six neighbours of a cell', () => {
    const n = axialNeighbors({ q: 2, r: 2 });
    expect(n).toHaveLength(6);
    // Each neighbour is one step away.
    for (const cell of n) {
      expect(axialDistance({ q: 2, r: 2 }, cell)).toBe(1);
    }
  });

  it('axialNeighbor wraps the direction index modulo 6', () => {
    const base = { q: 1, r: 1 };
    expect(axialNeighbor(base, 0)).toEqual(axialNeighbor(base, 6));
    expect(axialNeighbor(base, -1)).toEqual(axialNeighbor(base, 5));
  });
});

describe('distance', () => {
  it('is 0 to itself', () => {
    expect(axialDistance({ q: 3, r: -1 }, { q: 3, r: -1 })).toBe(0);
  });

  it('matches known cube distances', () => {
    expect(cubeDistance({ x: 0, y: 0, z: 0 }, { x: 3, y: -3, z: 0 })).toBe(3);
    expect(axialDistance({ q: 0, r: 0 }, { q: 3, r: 0 })).toBe(3);
    expect(axialDistance({ q: 0, r: 0 }, { q: -2, r: -2 })).toBe(4);
  });

  it('is symmetric', () => {
    const a = { q: 1, r: 5 };
    const b = { q: -3, r: 2 };
    expect(axialDistance(a, b)).toBe(axialDistance(b, a));
  });
});

describe('rounding', () => {
  it('snaps a near-centre fractional axial to that hex', () => {
    expect(axialRound({ q: 2.02, r: -0.98 })).toEqual({ q: 2, r: -1 });
  });

  it('preserves the cube invariant after rounding', () => {
    const c = cubeRound({ x: 1.4, y: -2.3, z: 0.9 });
    expect(c.x + c.y + c.z).toBe(0);
  });

  it('leaves an exact hex unchanged', () => {
    expect(axialRound({ q: -4, r: 6 })).toEqual({ q: -4, r: 6 });
  });
});

describe('world mapping', () => {
  const layouts: Record<string, Layout> = {
    pointy: { orientation: 'pointy', size: 1 },
    flat: { orientation: 'flat', size: 1 },
  };

  it('maps the origin hex to the layout origin', () => {
    for (const layout of Object.values(layouts)) {
      expect(axialToWorld({ q: 0, r: 0 }, layout)).toEqual({ x: 0, z: 0 });
    }
    const shifted: Layout = { orientation: 'pointy', size: 1, origin: { x: 5, z: -3 } };
    expect(axialToWorld({ q: 0, r: 0 }, shifted)).toEqual({ x: 5, z: -3 });
  });

  it('round-trips axial → world → axial for both orientations and sizes', () => {
    const cells: Axial[] = [
      { q: 0, r: 0 },
      { q: 2, r: -1 },
      { q: -3, r: 4 },
      { q: 5, r: 5 },
    ];
    for (const orientation of ['pointy', 'flat'] as const) {
      for (const size of [0.5, 1, 5]) {
        const layout: Layout = { orientation, size, origin: { x: 2, z: 7 } };
        for (const cell of cells) {
          const back = worldToAxial(axialToWorld(cell, layout), layout);
          expect(back).toEqual(cell);
        }
      }
    }
  });

  it('spaces adjacent hexes by the correct world distance', () => {
    // Pointy-top: horizontal neighbour (q+1) is sqrt(3)*size apart in x.
    const layout: Layout = { orientation: 'pointy', size: 2 };
    const a = axialToWorld({ q: 0, r: 0 }, layout);
    const b = axialToWorld({ q: 1, r: 0 }, layout);
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    expect(dist).toBeCloseTo(Math.sqrt(3) * 2, 6);
  });

  it('worldToAxialFractional returns the exact centre for a hex centre point', () => {
    const layout: Layout = { orientation: 'flat', size: 3 };
    const centre = axialToWorld({ q: 2, r: -1 }, layout);
    const frac = worldToAxialFractional(centre, layout);
    expect(frac.q).toBeCloseTo(2, 6);
    expect(frac.r).toBeCloseTo(-1, 6);
  });
});

describe('helpers', () => {
  it('axialEquals compares by value', () => {
    expect(axialEquals({ q: 1, r: 2 }, { q: 1, r: 2 })).toBe(true);
    expect(axialEquals({ q: 1, r: 2 }, { q: 2, r: 1 })).toBe(false);
  });

  it('axialAdd is component-wise', () => {
    expect(axialAdd({ q: 1, r: 2 }, { q: -3, r: 4 })).toEqual({ q: -2, r: 6 });
  });
});

describe('hexesInRange', () => {
  it('returns just the centre for radius 0', () => {
    expect(hexesInRange(0)).toEqual([{ q: 0, r: 0 }]);
  });

  it('returns nothing for a negative radius', () => {
    expect(hexesInRange(-1)).toEqual([]);
  });

  it('has the hex-disc count 3r(r+1)+1', () => {
    for (const r of [1, 2, 3, 6]) {
      expect(hexesInRange(r)).toHaveLength(3 * r * (r + 1) + 1);
    }
  });

  it('contains only cells within `radius` steps of the centre', () => {
    const radius = 4;
    for (const cell of hexesInRange(radius)) {
      expect(dist({ q: 0, r: 0 }, cell)).toBeLessThanOrEqual(radius);
    }
  });

  it('offsets every cell by a non-zero centre', () => {
    const centred = hexesInRange(1, { q: 10, r: -5 });
    expect(centred).toContainEqual({ q: 10, r: -5 });
    expect(centred).toHaveLength(7);
  });
});

describe('axialLine — the cells a ruler laid between two cells crosses', () => {
  it('runs from one end to the other, both included', () => {
    const line = axialLine({ q: 0, r: 0 }, { q: 4, r: 0 });
    expect(line[0]).toEqual({ q: 0, r: 0 });
    expect(line[line.length - 1]).toEqual({ q: 4, r: 0 });
  });

  it('is as long as the hex distance — a flight pays one hex per cell of it', () => {
    const pairs: [Axial, Axial][] = [
      [{ q: 0, r: 0 }, { q: 5, r: -2 }],
      [{ q: -3, r: 4 }, { q: 2, r: -1 }],
      [{ q: 7, r: 7 }, { q: -7, r: 0 }],
    ];
    for (const [a, b] of pairs) {
      expect(axialLine(a, b)).toHaveLength(axialDistance(a, b) + 1);
    }
  });

  it('steps one cell at a time, never skipping and never doubling back', () => {
    const line = axialLine({ q: -4, r: 6 }, { q: 5, r: -3 });
    for (let i = 1; i < line.length; i += 1) {
      expect(axialDistance(line[i - 1], line[i])).toBe(1);
    }
  });

  it('is a single cell when both ends are the same one', () => {
    expect(axialLine({ q: 2, r: 3 }, { q: 2, r: 3 })).toEqual([{ q: 2, r: 3 }]);
  });

  it('reads the same line backwards as forwards', () => {
    const a = { q: 0, r: 0 };
    const b = { q: 6, r: -3 };
    expect(axialLine(b, a).reverse()).toEqual(axialLine(a, b));
  });
});
