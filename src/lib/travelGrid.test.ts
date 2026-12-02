import { describe, it, expect } from 'vitest';
import { buildTravelGrid } from './travelGrid';
import type { Layout } from './hex';

// A small board with a real ocean gap: 60-unit box, radius-10 planets at (±15, ±15) → adjacent
// disks are 30 apart centre-to-centre, so ~10 units of ocean between rims.
const geometry = { boxSize: 60, planetRadius: 10 };
const layout: Layout = { orientation: 'flat', size: 1, origin: { x: 0, z: 0 } };

describe('buildTravelGrid.isTravelCell', () => {
  const grid = buildTravelGrid(geometry, layout);

  it('counts the board centre (between planets) as travel space', () => {
    // world (0,0): ~21 from each planet centre (>10), inside the box → travel
    const c = grid.fromWorld({ x: 0, z: 0 });
    expect(grid.isTravelCell(c.q, c.r)).toBe(true);
  });

  it('excludes cells inside a planet disk', () => {
    // a point at a planet centre (15,15) is on the planet, not travel space
    const onPlanet = grid.fromWorld({ x: 15, z: 15 });
    expect(grid.isTravelCell(onPlanet.q, onPlanet.r)).toBe(false);
  });

  it('excludes cells outside the box', () => {
    const outside = grid.fromWorld({ x: 50, z: 50 });
    expect(grid.isTravelCell(outside.q, outside.r)).toBe(false);
  });

  it('includes an ocean cell in the channel between two planets', () => {
    // world (15,0): on the axis between (15,15) and (15,-15), 15 from each centre (>10) → ocean
    const midOcean = grid.fromWorld({ x: 15, z: 0 });
    expect(grid.isTravelCell(midOcean.q, midOcean.r)).toBe(true);
  });
});

describe('buildTravelGrid conversions', () => {
  const grid = buildTravelGrid(geometry, layout);

  it('round-trips integer cells through world and back', () => {
    for (const cell of [{ q: 0, r: 0 }, { q: 3, r: -2 }, { q: -4, r: 5 }]) {
      expect(grid.fromWorld(grid.toWorld(cell))).toEqual(cell);
    }
  });
});
