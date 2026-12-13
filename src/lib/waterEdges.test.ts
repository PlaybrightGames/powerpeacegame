import { describe, it, expect } from 'vitest';
import { waterEdgeMask, edgeCrossesWater } from './waterEdges';
import { generatePlanet } from './generatePlanet';
import { planetParams, planetLayout, DEFAULT_HEX_CELL_SIZE } from './planetPresets';
import { axialToWorld, AXIAL_DIRECTIONS } from './hex';
import { isWater, type TerrainType } from './terrain';
import { findPath } from './pathfinding';
import { DEFAULT_TUNING } from './tuning';

const LAYOUT = planetLayout(DEFAULT_HEX_CELL_SIZE);

describe('waterEdgeMask', () => {
  it('marks no edges when there is no water anywhere', () => {
    expect(waterEdgeMask({ q: 0, r: 0 }, LAYOUT, () => 'plain')).toBe(0);
  });

  it('marks every edge when everything between the centres is water', () => {
    // All six bits: 0b111111.
    expect(waterEdgeMask({ q: 0, r: 0 }, LAYOUT, () => 'ocean')).toBe(0b111111);
  });

  it('marks only the edge the channel actually crosses', () => {
    // A channel running across one step: water only near the midpoint toward direction 0.
    const centre = axialToWorld({ q: 0, r: 0 }, LAYOUT);
    const east = axialToWorld({ q: 1, r: 0 }, LAYOUT);
    const mx = (centre.x + east.x) / 2;
    const mz = (centre.z + east.z) / 2;
    const sample = (x: number, z: number): TerrainType =>
      Math.hypot(x - mx, z - mz) < 0.25 ? 'ocean' : 'plain';
    const mask = waterEdgeMask({ q: 0, r: 0 }, LAYOUT, sample);
    expect(edgeCrossesWater(mask, 0)).toBe(true);
    for (let i = 1; i < 6; i += 1) expect(edgeCrossesWater(mask, i)).toBe(false);
  });

  it('is symmetric — the same channel blocks the step from either end', () => {
    const centre = axialToWorld({ q: 0, r: 0 }, LAYOUT);
    const east = axialToWorld({ q: 1, r: 0 }, LAYOUT);
    const mx = (centre.x + east.x) / 2;
    const mz = (centre.z + east.z) / 2;
    const sample = (x: number, z: number): TerrainType =>
      Math.hypot(x - mx, z - mz) < 0.25 ? 'ocean' : 'plain';
    // Direction 0 is +q; coming back from (1,0) that same edge is direction 3.
    expect(edgeCrossesWater(waterEdgeMask({ q: 0, r: 0 }, LAYOUT, sample), 0)).toBe(true);
    expect(edgeCrossesWater(waterEdgeMask({ q: 1, r: 0 }, LAYOUT, sample), 3)).toBe(true);
  });

  it('treats a missing mask as "nothing known", not "everything blocked"', () => {
    // A map baked before this existed must still route.
    expect(edgeCrossesWater(undefined, 0)).toBe(false);
  });
});

/**
 * The founder's report, 2026-12-12: a truck drove over a thin strip of water that completely
 * separates two land masses. Before the fix there were 20 such steps on planet 1 alone.
 */
describe('a thin channel separates the land it runs between', () => {
  const planet = generatePlanet(planetParams(1, 'terran', DEFAULT_HEX_CELL_SIZE));

  it('leaves NO land-to-land step that crosses water', () => {
    let crossings = 0;
    for (const cell of planet.cells) {
      if (isWater(cell.type)) continue;
      for (let i = 0; i < AXIAL_DIRECTIONS.length; i += 1) {
        const dir = AXIAL_DIRECTIONS[i];
        const nb = planet.typeAt(cell.q + dir.q, cell.r + dir.r);
        if (nb === undefined || isWater(nb)) continue;
        // Unblocked land-to-land steps must not cross water.
        if (edgeCrossesWater(cell.waterEdges, i)) continue;
        const a = axialToWorld({ q: cell.q, r: cell.r }, LAYOUT);
        const b = axialToWorld({ q: cell.q + dir.q, r: cell.r + dir.r }, LAYOUT);
        for (let t = 0.3; t <= 0.7; t += 0.1) {
          if (isWater(planet.sampleType(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t))) {
            crossings += 1;
            break;
          }
        }
      }
    }
    expect(crossings).toBe(0);
  });

  it('records channels that the per-cell types alone miss', () => {
    // Guards the guard: if this were 0 the test above would pass vacuously.
    const marked = planet.cells.filter((c) => !isWater(c.type) && (c.waterEdges ?? 0) !== 0);
    expect(marked.length).toBeGreaterThan(0);
  });

  /** A marked channel whose far side is actually on the map, so a route can be asked for. */
  const pair = (() => {
    const map = planet.toMapData('p-test');
    for (const c of planet.cells) {
      if (isWater(c.type) || (c.waterEdges ?? 0) === 0) continue;
      for (let i = 0; i < AXIAL_DIRECTIONS.length; i += 1) {
        if (!edgeCrossesWater(c.waterEdges, i)) continue;
        const across = { q: c.q + AXIAL_DIRECTIONS[i].q, r: c.r + AXIAL_DIRECTIONS[i].r };
        if (map.tileAt(across.q, across.r)) return { from: { q: c.q, r: c.r }, across, map };
      }
    }
    return null;
  })();

  it('found a marked channel with both sides on the map', () => {
    expect(pair).not.toBeNull();
  });

  it('a truck cannot step straight across a marked channel', () => {
    const { from, across, map } = pair!;
    const direct = findPath(map, from, across, 'surface', DEFAULT_TUNING);
    // Either there is no way round at all, or the way round is longer than the single step.
    if (direct) expect(direct.cells.length).toBeGreaterThan(2);
  });

  it('a flyer is NOT stopped by it', () => {
    const { from, across, map } = pair!;
    const air = findPath(map, from, across, 'air', DEFAULT_TUNING);
    expect(air?.cells.length).toBe(2);
  });
});
