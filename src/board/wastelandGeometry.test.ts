// The charred overlay's geometry (founder's pick, 2026-12-25): touching wasteland cells are drawn as
// ONE burnt area with ONE rim around its outside, so two warheads side by side read as one scar.
import { describe, it, expect } from 'vitest';
import { wastelandAreas, wastelandFootprint } from './wastelandGeometry';
import { axialNeighbors, type Axial } from '../lib/hex';

const blast = (c: Axial): Axial[] => [c, ...axialNeighbors(c)];

describe('wastelandAreas', () => {
  it('one blast is one area of 7 cells', () => {
    const areas = wastelandAreas(blast({ q: 0, r: 0 }));
    expect(areas).toHaveLength(1);
    expect(areas[0]).toHaveLength(7);
  });

  it('two blasts far apart are two areas; two that touch are one', () => {
    expect(wastelandAreas([...blast({ q: 0, r: 0 }), ...blast({ q: 8, r: 0 })])).toHaveLength(2);
    const touching = wastelandAreas([...blast({ q: 0, r: 0 }), ...blast({ q: 3, r: 0 })]);
    expect(touching).toHaveLength(1);
    expect(touching[0]).toHaveLength(14);
  });

  it('no cells, no areas', () => {
    expect(wastelandAreas([])).toEqual([]);
  });
});

describe('wastelandFootprint', () => {
  it('a 7-cell blast has an 18-edge rim (only the outside edges) and fits in its square', () => {
    const fp = wastelandFootprint(blast({ q: 0, r: 0 }), 1);
    expect(fp.hexes).toHaveLength(7);
    expect(fp.rim).toHaveLength(18);
    for (const h of fp.hexes) {
      for (const [x, z] of h.corners) {
        expect(x).toBeGreaterThanOrEqual(fp.minX);
        expect(x).toBeLessThanOrEqual(fp.minX + fp.size);
        expect(z).toBeGreaterThanOrEqual(fp.minZ);
        expect(z).toBeLessThanOrEqual(fp.minZ + fp.size);
      }
    }
  });

  it('a single cell has all six of its edges on the rim', () => {
    expect(wastelandFootprint([{ q: 2, r: -1 }], 1).rim).toHaveLength(6);
  });
});
