import { describe, it, expect } from 'vitest';
import {
  BRIDGE_ART_CUTS,
  BROKEN_SHORTFALL,
  clipSoup,
  composeSection,
  extentX,
  roadHeightAt,
  slabX,
  transformX,
  triangleCount,
  type TriangleSoup,
} from './bridgeGeometry';

/** A box from x = -h to h (y 0..8, z ±20) made of thin slices, standing in for the bridge model. */
function boxArt(h = BRIDGE_ART_CUTS.halfLength): TriangleSoup {
  const soup: TriangleSoup = { position: [], normal: [], uv: [] };
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[]) => {
    for (const v of [a, b, c, a, c, d]) {
      soup.position.push(...v);
      soup.normal!.push(...n);
      soup.uv!.push((v[0] + h) / (2 * h), v[1] / 8);
    }
  };
  // one long top and bottom spanning the whole length — like the art's deck, which crosses every cut
  quad([-h, 8, -20], [h, 8, -20], [h, 8, 20], [-h, 8, 20], [0, 1, 0]);
  quad([-h, 0, 20], [h, 0, 20], [h, 0, -20], [-h, 0, -20], [0, -1, 0]);
  return soup;
}

describe('clipSoup', () => {
  it('cuts triangles that cross a plane, keeping attributes interpolated', () => {
    const art = boxArt();
    const slab = clipSoup(art, slabX(-10, 5));
    expect(extentX(slab)).toEqual([-10, 5]);
    // uvs follow the cut: u at x = -10 is (−10 + h) / 2h
    const us = slab.uv!.filter((_, i) => i % 2 === 0);
    expect(Math.min(...us)).toBeCloseTo((-10 + BRIDGE_ART_CUTS.halfLength) / (2 * BRIDGE_ART_CUTS.halfLength), 6);
    expect(slab.normal!.length / 3).toBe(slab.position.length / 3);
  });

  it('keeps everything, untouched, when nothing crosses', () => {
    const art = boxArt();
    expect(clipSoup(art, slabX(-1000, 1000)).position).toEqual(art.position);
    expect(triangleCount(clipSoup(art, slabX(500, 600)))).toBe(0);
  });
});

describe('transformX', () => {
  it('moves and stretches along the length only', () => {
    const s = transformX(clipSoup(boxArt(), slabX(-10, 10)), 2, 100);
    expect(extentX(s)).toEqual([80, 120]);
  });
});

describe('composeSection — one cell long, whatever its ends', () => {
  const art = boxArt();
  const L = 109.74;

  it('fills its cell edge to edge with ramps or joins', () => {
    for (const ends of [
      { minus: 'ramp', plus: 'ramp' },
      { minus: 'ramp', plus: 'join' },
      { minus: 'join', plus: 'join' },
      { minus: 'join', plus: 'ramp' },
    ] as const) {
      const [lo, hi] = extentX(composeSection(art, { length: L, ends }));
      expect(lo, JSON.stringify(ends)).toBeCloseTo(-L / 2, 6);
      expect(hi, JSON.stringify(ends)).toBeCloseTo(L / 2, 6);
    }
  });

  it('two joined sections meet exactly at their shared edge — no seam, no overlap', () => {
    const a = composeSection(art, { length: L, ends: { minus: 'ramp', plus: 'join' } });
    const b = transformX(composeSection(art, { length: L, ends: { minus: 'join', plus: 'ramp' } }), 1, L);
    expect(extentX(a)[1]).toBeCloseTo(extentX(b)[0], 6);
  });

  it('a broken end stops short of the cell edge, even at its angled corner, leaving a gap', () => {
    for (const ends of [{ minus: 'ramp', plus: 'broken' }, { minus: 'broken', plus: 'ramp' }] as const) {
      const [lo, hi] = extentX(composeSection(art, { length: L, ends }));
      const reach = ends.plus === 'broken' ? hi : -lo;
      expect(reach).toBeLessThan(L / 2 - L * BROKEN_SHORTFALL * 0.5);
      expect(reach).toBeGreaterThan(0);
    }
  });

  it('a ramp reaching lower land is lowered at its foot only', () => {
    const level = composeSection(art, { length: L, ends: { minus: 'ramp', plus: 'ramp' } });
    const dropped = composeSection(art, { length: L, ends: { minus: 'ramp', plus: 'ramp' }, drop: { plus: 5 } });
    const minYAt = (s: TriangleSoup, pick: (x: number) => boolean) => {
      let m = Infinity;
      for (let i = 0; i < s.position.length; i += 3) if (pick(s.position[i])) m = Math.min(m, s.position[i + 1]);
      return m;
    };
    expect(minYAt(dropped, (x) => x > L / 2 - 0.01)).toBeCloseTo(minYAt(level, (x) => x > L / 2 - 0.01) - 5, 6);
    expect(minYAt(dropped, (x) => x < 0)).toBeCloseTo(minYAt(level, (x) => x < 0), 6);
  });
});

describe('roadHeightAt — where a driving piece rides', () => {
  const L = 109.74;
  const c = BRIDGE_ART_CUTS;

  it('is level along the deck and down at each ramp foot', () => {
    const shape = { length: L, ends: { minus: 'ramp', plus: 'ramp' } } as const;
    expect(roadHeightAt(0, shape)).toBe(c.roadTop);
    expect(roadHeightAt(L / 2, shape)).toBeCloseTo(c.foot, 6);
    expect(roadHeightAt(-L / 2, shape)).toBeCloseTo(c.foot, 6);
    const mid = roadHeightAt(L / 2 - (c.halfLength - c.rampStart) / 2, shape);
    expect(mid).toBeCloseTo((c.foot + c.roadTop) / 2, 6);
  });

  it('stays level right to a joined end, and reaches lower land at a dropped ramp', () => {
    expect(roadHeightAt(L / 2, { length: L, ends: { minus: 'ramp', plus: 'join' } })).toBe(c.roadTop);
    expect(roadHeightAt(L / 2, { length: L, ends: { minus: 'ramp', plus: 'ramp' }, drop: { plus: 3 } })).toBeCloseTo(c.foot - 3, 6);
  });
});
