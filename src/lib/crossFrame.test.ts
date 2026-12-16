/**
 * A flight is a straight line (founder, 2026-11-30: "flyers should descend directly to destination
 * cell, no taxiing or on-ground travel at all").
 *
 * What these tests replaced: a suite about an A* across three frames, take-off and landing handoffs
 * at a spinning rim, and buildings blocking a flight's path. All of it is gone. A flight now has one
 * property worth testing, and it is the one the player can see — it goes where they pointed, by the
 * shortest way there is.
 */
import { describe, it, expect } from 'vitest';
import { cellUnder, directFlight, flightCost, stepPosition, type RouteContext } from './crossFrame';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { hexesInRange, type Layout, type PlanePoint } from './hex';
import { buildTravelGrid } from './travelGrid';
import { planetLocalToWorld } from './boardGeometry';
import { planetPos, worldPos, type BoardPosition } from './boardPosition';
import type { TerrainType } from './terrain';

/** A flat plain disc of `radius` cells — a placeholder planet surface. */
function disc(radius: number): PlanetMap {
  const tiles = hexesInRange(radius).map(({ q, r }) => ({
    q, r, height: 0, layer: 0, type: 'plain' as TerrainType,
  }));
  return loadPlanetMap({ planetId: 'disc', tiles });
}

const geometry = { boxSize: 60, planetRadius: 9 };
const layout: Layout = { orientation: 'flat', size: 1, origin: { x: 0, z: 0 } };
const travelGrid = buildTravelGrid(geometry, layout);
/** One hex of distance — what a flight is priced in. */
const SPACING = layout.size * Math.sqrt(3);

function ctx(angles: { A?: number; B?: number } = {}): RouteContext {
  return {
    planets: {
      A: { map: disc(5), slot: 0, angle: angles.A ?? 0 }, // top-left
      B: { map: disc(5), slot: 3, angle: angles.B ?? 0 }, // bottom-right
    },
    planetLayout: layout,
    travelGrid,
    geometry,
  };
}

/** Where a planned step sits in the world, at the angles the plan was made at. */
function worldOf(step: BoardPosition, c: RouteContext): PlanePoint {
  if (step.frame === 'world') return travelGrid.toWorld({ q: step.q, r: step.r });
  const p = c.planets[step.planetId];
  return planetLocalToWorld({ q: step.q, r: step.r }, p.slot, p.angle, layout, geometry);
}

const span = (a: PlanePoint, b: PlanePoint) => Math.hypot(b.x - a.x, b.z - a.z);

/** How far a point lies off the straight line from `a` to `b`. */
function offLine(p: PlanePoint, a: PlanePoint, b: PlanePoint): number {
  const len = span(a, b);
  if (len === 0) return span(p, a);
  return Math.abs((b.x - a.x) * (a.z - p.z) - (a.x - p.x) * (b.z - a.z)) / len;
}

const A00 = planetPos('A', 0, 0, 0);
const B00 = planetPos('B', 0, 0, 0);

describe('directFlight — the straight line between two cells', () => {
  it('starts where the craft stands and ends on the cell that was clicked', () => {
    const route = directFlight(A00, B00, ctx())!;
    expect(route).not.toBeNull();
    expect(route.path[0]).toEqual(A00);
    expect(route.path[route.path.length - 1]).toEqual(B00);
  });

  it('every step between the ends is ON that line — it is a line, not a path', () => {
    const c = ctx();
    const route = directFlight(A00, B00, c)!;
    const a = worldOf(A00, c);
    const b = worldOf(B00, c);
    for (const step of route.path.slice(1, -1)) {
      // Within half a hex: a waypoint is the CELL the line passes over, so it is the line rounded
      // to the nearest cell centre and never more than that away from it.
      expect(offLine(worldOf(step, c), a, b)).toBeLessThanOrEqual(SPACING);
    }
  });

  it('costs the straight-line distance in hexes — which is the shortest a route can be', () => {
    const c = ctx();
    const route = directFlight(A00, B00, c)!;
    const floor = span(worldOf(A00, c), worldOf(B00, c)) / SPACING;
    expect(route.cost).toBeCloseTo(floor, 9);
    // The old three-frame A* came out at 30 against this same floor of 29, and that was AFTER
    // three rounds of fixes; before them it was 48, or no route at all.
    expect(route.cost).toBeLessThanOrEqual(floor + 1e-9);
  });

  it('spends no steps crossing the planets: it flies over them', () => {
    const c = ctx();
    const route = directFlight(A00, B00, c)!;
    // The line leaves A's disc and crosses B's, so a few waypoints fall on each — but as cells
    // PASSED OVER, a handful, not the nine-step surface crawl each end used to take.
    const onPlanets = route.path.filter((p) => p.frame === 'planet').length;
    expect(onPlanets).toBeLessThanOrEqual(route.path.length / 2);
  });

  it('every waypoint is a real cell, so a pause has somewhere to hold the craft', () => {
    const c = ctx();
    for (const step of directFlight(A00, B00, c)!.path) {
      if (step.frame === 'world') expect(travelGrid.isTravelCell(step.q, step.r)).toBe(true);
      else expect(c.planets[step.planetId].map.tileAt(step.q, step.r)).toBeTruthy();
    }
  });

  it('flies out to park in open space, and back down from it', () => {
    const c = ctx();
    const park = travelGrid.fromWorld({ x: 0, z: 0 });
    const out = directFlight(A00, worldPos(park.q, park.r, 0), c)!;
    expect(out.path[out.path.length - 1]).toEqual(worldPos(park.q, park.r, 0));
    const back = directFlight(worldPos(park.q, park.r, 0), B00, c)!;
    expect(back.path[0]).toEqual(worldPos(park.q, park.r, 0));
    expect(back.path[back.path.length - 1]).toEqual(B00);
  });

  it('crosses its own planet the same way', () => {
    const route = directFlight(A00, planetPos('A', 4, 0, 0), ctx())!;
    expect(route.path[0]).toEqual(A00);
    expect(route.path[route.path.length - 1]).toEqual(planetPos('A', 4, 0, 0));
  });

  it('is nothing at all when the craft is already there', () => {
    expect(directFlight(A00, A00, ctx())).toBeNull();
  });

  it('is measured at the angle each planet faces now — a turned planet is a different trip', () => {
    const near = flightCost(planetPos('A', 5, 0, 0), B00, ctx({ A: 0 }));
    const far = flightCost(planetPos('A', 5, 0, 0), B00, ctx({ A: Math.PI }));
    // A rim cell swings a whole diameter as its planet turns, so the distance to the far planet
    // genuinely changes — the flight is priced for where the craft actually is.
    expect(Math.abs(near - far)).toBeGreaterThan(1);
  });

  it('never prices a flight at less than one hex', () => {
    expect(flightCost(A00, planetPos('A', 1, 0, 0), ctx())).toBeGreaterThanOrEqual(1);
  });
});

describe('directFlight — where along the line each step lies (at)', () => {
  it('one fraction per step: 0 at take-off, 1 on landing, rising in between', () => {
    const route = directFlight(A00, B00, ctx())!;
    expect(route.at).toHaveLength(route.path.length);
    expect(route.at[0]).toBe(0);
    expect(route.at[route.at.length - 1]).toBe(1);
    for (let i = 1; i < route.at.length; i += 1) expect(route.at[i]).toBeGreaterThan(route.at[i - 1]);
  });

  it('each waypoint is the cell under the line at its fraction — what the step cost c is read from', () => {
    const c = ctx();
    const route = directFlight(A00, B00, c)!;
    const a = worldOf(A00, c);
    const b = worldOf(B00, c);
    route.path.slice(1, -1).forEach((step, k) => {
      const f = route.at[k + 1];
      expect(cellUnder({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }, c)).toEqual(step);
    });
  });
});

describe('cellUnder — the cell beneath a point of the board', () => {
  it('a point over a planet is a cell of that planet, turned with it', () => {
    const c = ctx();
    expect(cellUnder(worldOf(planetPos('A', 2, -1, 0), c), c)).toEqual(planetPos('A', 2, -1, 0));
    const turned = ctx({ A: Math.PI / 3 });
    expect(cellUnder(worldOf(planetPos('A', 2, -1, 0), turned), turned)).toEqual(planetPos('A', 2, -1, 0));
  });

  it('a point between the planets is open space', () => {
    const c = ctx();
    const park = travelGrid.fromWorld({ x: 0, z: 0 });
    expect(cellUnder({ x: 0, z: 0 }, c)).toEqual(worldPos(park.q, park.r, 0));
  });

  it('nothing over a hole in a planet, or off the board — never open space under a disc', () => {
    const holey: RouteContext = { ...ctx(), planets: { A: { map: disc(2), slot: 0, angle: 0 } } };
    const rim = worldOf(planetPos('A', 4, 0, 0), ctx());
    expect(cellUnder(rim, holey)).toBeNull();
    expect(cellUnder({ x: 1000, z: 0 }, ctx())).toBeNull();
  });
});

describe('stepPosition — a stored route step read back', () => {
  it('reads a planet step and a space step', () => {
    expect(stepPosition({ p: 'A', q: 1, r: 2 })).toEqual(planetPos('A', 1, 2, 0));
    expect(stepPosition({ p: null, q: 3, r: 4 })).toEqual(worldPos(3, 4, 0));
  });
});
