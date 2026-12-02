import { describe, it, expect } from 'vitest';
import { routeLinePoints } from './routeLine';
import type { Axial } from '../lib/hex';

// A straight route across flat ground at y = 0, four cells apart on x.
const cells: Axial[] = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }, { q: 3, r: 0 }];
const cellPos = (q: number): [number, number, number] => [q * 10, 0, 0];
const flat = () => 0;
const hill = (x: number) => (x > 15 ? 5 : 0); // a step up half way along

describe('routeLinePoints — a road follows the ground', () => {
  it('sits on the sampled ground, with only its clearance above it', () => {
    const pts = routeLinePoints(cells, cellPos, flat, { lift: 0.16, samplesPerSegment: 4 });
    for (const p of pts) expect(p[1]).toBeCloseTo(0.16);
  });

  it('climbs the terrain it crosses rather than cutting through it', () => {
    const pts = routeLinePoints(cells, cellPos, hill, { lift: 0, samplesPerSegment: 4 });
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(5);
    expect(Math.min(...pts.map((p) => p[1]))).toBeCloseTo(0);
  });

  it('starts and ends on the route’s own cells', () => {
    const pts = routeLinePoints(cells, cellPos, flat, { lift: 0, samplesPerSegment: 3 });
    expect(pts[0][0]).toBeCloseTo(0);
    expect(pts[pts.length - 1][0]).toBeCloseTo(30);
  });

  it('draws nothing for a route with nowhere to go', () => {
    expect(routeLinePoints([{ q: 0, r: 0 }], cellPos, flat, { lift: 1, samplesPerSegment: 4 })).toEqual([]);
  });
});

describe('routeLinePoints — a flyer’s route is the arc it flies', () => {
  it('climbs onto its cruise and settles again, holding altitude over the middle', () => {
    const pts = routeLinePoints(cells, cellPos, flat, { lift: 0, cruise: 6, samplesPerSegment: 8 });
    const ys = pts.map((p) => p[1]);
    expect(ys[0]).toBeCloseTo(0);                      // on the ground where it starts
    expect(ys[ys.length - 1]).toBeCloseTo(0);          // and where it lands
    expect(Math.max(...ys)).toBeCloseTo(6);            // cruising in between

    // One climb and one descent over the WHOLE route, not one per hex: the profile never dips
    // back down and up again in the middle.
    const peak = ys.indexOf(Math.max(...ys));
    const lastPeak = ys.lastIndexOf(Math.max(...ys));
    for (let i = 1; i <= peak; i += 1) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1] - 1e-9);
    for (let i = lastPeak + 1; i < ys.length; i += 1) expect(ys[i]).toBeLessThanOrEqual(ys[i - 1] + 1e-9);
  });

  it('still clears the ground it flies over', () => {
    const pts = routeLinePoints(cells, cellPos, hill, { lift: 0, cruise: 6, samplesPerSegment: 8 });
    // Measured from the terrain, so a hill under the cruise raises the line rather than meeting it.
    const overHill = pts.filter((p) => p[0] > 15);
    for (const p of overHill) expect(p[1]).toBeGreaterThanOrEqual(5);
  });

  it('is a road again when nothing is flying', () => {
    const road = routeLinePoints(cells, cellPos, flat, { lift: 0.1, cruise: 0, samplesPerSegment: 4 });
    for (const p of road) expect(p[1]).toBeCloseTo(0.1);
  });
});
