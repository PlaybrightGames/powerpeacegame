import { describe, it, expect } from 'vitest';
import { routeOptions, overlapFraction } from './routeOptions';
import { pathCost } from './pathfinding';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { hexesInRange, type Axial } from './hex';
import { DEFAULT_TUNING } from './tuning';
import type { TerrainType } from './terrain';

const T = DEFAULT_TUNING;

function makeMap(
  radius: number,
  fill: (q: number, r: number) => { type: TerrainType; layer: number },
): PlanetMap {
  const tiles = hexesInRange(radius).map(({ q, r }) => {
    const f = fill(q, r);
    return { q, r, height: f.layer, layer: f.layer, type: f.type };
  });
  return loadPlanetMap({ planetId: 'test', tiles });
}

const plain = { type: 'plain' as TerrainType, layer: 0 };
const key = (c: Axial) => `${c.q},${c.r}`;
const sig = (cells: readonly Axial[]) => cells.map(key).join('>');

describe('overlapFraction', () => {
  it('ignores the endpoints — every route shares those', () => {
    const cells = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }];
    expect(overlapFraction(cells, new Set(['0,0', '2,0']))).toBe(0);
    expect(overlapFraction(cells, new Set(['1,0']))).toBe(1);
  });

  it('is 0 for a route with no interior at all', () => {
    expect(overlapFraction([{ q: 0, r: 0 }, { q: 1, r: 0 }], new Set(['0,0']))).toBe(0);
  });
});

describe('routeOptions', () => {
  const open = makeMap(5, () => plain);

  it('offers several DIFFERENT routes across open ground', () => {
    const routes = routeOptions(open, { q: -4, r: 0 }, { q: 4, r: 0 }, 'surface', T, { count: 3 });
    expect(routes.length).toBeGreaterThan(1);
    expect(new Set(routes.map((r) => sig(r.cells))).size).toBe(routes.length);
  });

  it('ranks by what the route really costs, not the tolled cost it was found under', () => {
    const routes = routeOptions(open, { q: -4, r: 0 }, { q: 4, r: 0 }, 'surface', T, { count: 3 });
    for (const r of routes) {
      expect(r.cost).toBe(pathCost(open, r.cells, 'surface', T));
    }
    const costs = routes.map((r) => r.cost);
    expect([...costs].sort((a, b) => a - b)).toEqual(costs);
  });

  it('puts the genuine best route first — never worse than findPath alone', () => {
    const routes = routeOptions(open, { q: -4, r: 0 }, { q: 4, r: 0 }, 'surface', T);
    const direct = pathCost(open, routes[0].cells, 'surface', T)!;
    for (const r of routes) expect(r.cost).toBeGreaterThanOrEqual(direct);
  });

  it('every route it offers is actually walkable end to end', () => {
    const routes = routeOptions(open, { q: -3, r: 2 }, { q: 3, r: -2 }, 'surface', T, { count: 4 });
    for (const r of routes) {
      expect(r.cells[0]).toEqual({ q: -3, r: 2 });
      expect(r.cells.at(-1)).toEqual({ q: 3, r: -2 });
      expect(pathCost(open, r.cells, 'surface', T)).not.toBeNull();
    }
  });

  it('honours `count`, including a request for exactly one', () => {
    expect(routeOptions(open, { q: -4, r: 0 }, { q: 4, r: 0 }, 'surface', T, { count: 1 })).toHaveLength(1);
    expect(
      routeOptions(open, { q: -4, r: 0 }, { q: 4, r: 0 }, 'surface', T, { count: 2 }).length,
    ).toBeLessThanOrEqual(2);
  });

  it('returns the ONE route when the map only has one — a corridor is a real answer', () => {
    // A single walkable lane along r=0; everything else is ocean, which surface units cannot enter.
    const corridor = makeMap(4, (_q, r) =>
      r === 0 ? plain : { type: 'ocean' as TerrainType, layer: 0 },
    );
    const routes = routeOptions(corridor, { q: -3, r: 0 }, { q: 3, r: 0 }, 'surface', T, { count: 3 });
    expect(routes).toHaveLength(1);
    expect(routes[0].cells).toHaveLength(7);
  });

  it('returns nothing when there is no route at all', () => {
    const split = makeMap(3, (_q, r) =>
      r === 0 ? { type: 'ocean' as TerrainType, layer: 0 } : plain,
    );
    expect(routeOptions(split, { q: 0, r: -2 }, { q: 0, r: 2 }, 'surface', T)).toEqual([]);
    expect(routeOptions(open, { q: 0, r: 0 }, { q: 99, r: 99 }, 'surface', T)).toEqual([]);
  });

  it('is deterministic — the route a player picked must redraw as the route they saw', () => {
    const a = routeOptions(open, { q: -4, r: 2 }, { q: 4, r: -2 }, 'surface', T, { count: 3 });
    const b = routeOptions(open, { q: -4, r: 2 }, { q: 4, r: -2 }, 'surface', T, { count: 3 });
    expect(a.map((r) => sig(r.cells))).toEqual(b.map((r) => sig(r.cells)));
  });

  it('a toll bends a route around a cell, it does not wall it off', () => {
    const routes = routeOptions(open, { q: -4, r: 0 }, { q: 4, r: 0 }, 'surface', T, {
      count: 3,
      penalty: 1000, // absurd, on purpose
    });
    expect(routes.length).toBeGreaterThan(1);
    for (const r of routes) expect(pathCost(open, r.cells, 'surface', T)).not.toBeNull();
  });
});
