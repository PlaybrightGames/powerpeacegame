import { describe, it, expect } from 'vitest';
import { mergeCells, type Rect } from './greedyMesh';

/** Every cell a rectangle set covers, for proving the merge changed nothing. */
function covered(rects: Rect[]): string[] {
  const out: string[] = [];
  for (const r of rects) {
    for (let a = 0; a < r.du; a++) for (let b = 0; b < r.dv; b++) out.push(`${r.u + a},${r.v + b}`);
  }
  return out.sort();
}

describe('mergeCells', () => {
  it('collapses a solid block of cells into ONE rectangle', () => {
    const cells: Array<[number, number]> = [];
    for (let u = 0; u < 8; u++) for (let v = 0; v < 5; v++) cells.push([u, v]);
    expect(mergeCells(cells)).toEqual([{ u: 0, v: 0, du: 8, dv: 5 }]);
  });

  it('covers exactly the input — no gaps, no overlaps, nothing invented', () => {
    // An L shape, which cannot be one rectangle.
    const cells: Array<[number, number]> = [
      [0, 0], [0, 1], [0, 2],
      [1, 0],
      [2, 0],
    ];
    const rects = mergeCells(cells);
    expect(covered(rects)).toEqual(cells.map(([u, v]) => `${u},${v}`).sort());
    // and every cell appears once
    expect(new Set(covered(rects)).size).toBe(cells.length);
  });

  it('leaves a hole alone rather than paving over it', () => {
    const cells: Array<[number, number]> = [];
    for (let u = 0; u < 3; u++) for (let v = 0; v < 3; v++) if (!(u === 1 && v === 1)) cells.push([u, v]);
    const rects = mergeCells(cells);
    expect(covered(rects)).not.toContain('1,1');
    expect(covered(rects)).toHaveLength(8);
  });

  it('handles negative coordinates (the art is centred on the origin)', () => {
    const cells: Array<[number, number]> = [
      [-2, -2], [-1, -2], [-2, -1], [-1, -1],
    ];
    expect(mergeCells(cells)).toEqual([{ u: -2, v: -2, du: 2, dv: 2 }]);
  });

  it('ignores duplicate cells', () => {
    expect(mergeCells([[0, 0], [0, 0], [0, 1]])).toEqual([{ u: 0, v: 0, du: 1, dv: 2 }]);
  });

  it('returns nothing for no cells', () => {
    expect(mergeCells([])).toEqual([]);
  });

  it('is deterministic, so a rebuild produces the same mesh', () => {
    const cells: Array<[number, number]> = [];
    for (let u = 0; u < 6; u++) for (let v = 0; v < 4; v++) if ((u * 7 + v * 3) % 5 !== 0) cells.push([u, v]);
    expect(mergeCells(cells)).toEqual(mergeCells([...cells].reverse()));
  });

  it('actually reduces a realistic patch, not just the trivial cases', () => {
    // A 40x40 field with a few scattered holes — terrain-shaped, not adversarial.
    const cells: Array<[number, number]> = [];
    for (let u = 0; u < 40; u++) {
      for (let v = 0; v < 40; v++) {
        if ((u === 10 && v === 10) || (u === 25 && v === 30)) continue;
        cells.push([u, v]);
      }
    }
    const rects = mergeCells(cells);
    expect(covered(rects)).toHaveLength(cells.length);
    expect(rects.length).toBeLessThan(cells.length / 50);
  });
});
