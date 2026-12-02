/**
 * A flight between two SPINNING planets, planned by the real planner and drawn by the real
 * `flightPosition`, sampled over its whole trip.
 *
 * Regression (founder, 2026-09-11): "the transport halfway through its route jumps to a new place".
 * A flight used to be stitched out of per-planet hex paths joined to the open-space grid at the
 * spinning rim, and the joins were paired with the rim at the wrong moment — so the craft crossed
 * several cells in no time at all.
 *
 * A direct flight has no joins (founder, 2026-11-30). It is one straight line from the spot it took
 * off at to the cell it is aimed at, read live, so these tests now guard the two things that matters
 * about it: the craft never jumps, and it arrives exactly where the player pointed however far that
 * planet has turned on the way.
 */
import { describe, it, expect } from 'vitest';
import { directFlight, type RouteContext } from '../lib/crossFrame';
import { loadPlanetMap, type PlanetMap } from '../lib/mapData';
import { hexesInRange, type Layout } from '../lib/hex';
import { buildTravelGrid } from '../lib/travelGrid';
import { planetPos, worldPos, type BoardPosition } from '../lib/boardPosition';
import { planetLocalToWorld } from '../lib/boardGeometry';
import { INTERVALS_PER_CYCLE } from '../lib/rotation';
import { flightPath, flightPosition, type CrossJourney, type PointAt, type WorldPoint } from './journey';
import type { TerrainType } from '../lib/terrain';

function disc(radius: number): PlanetMap {
  const tiles = hexesInRange(radius).map(({ q, r }) => ({ q, r, height: 0, layer: 0, type: 'plain' as TerrainType }));
  return loadPlanetMap({ planetId: 'disc', tiles });
}

const geometry = { boxSize: 60, planetRadius: 9 };
const layout: Layout = { orientation: 'flat', size: 1, origin: { x: 0, z: 0 } };
const travelGrid = buildTravelGrid(geometry, layout);
const INTERVAL_MS = 60_000;
const SPEED = 4; // a Command Ship — the slowest cargo flyer, so its planets turn furthest under it
const OMEGA = (2 * Math.PI) / (INTERVALS_PER_CYCLE * INTERVAL_MS); // one turn per cycle
const SLOT: Record<string, number> = { A: 0, B: 3 };
const SPIN: Record<string, number> = { A: 1, B: -1 }; // one each way
/** The interval the flight sets off in. */
const I0 = 10;
/** A planet's angle at a game time, in intervals — one full turn per cycle, each its own way. */
const angleAt = (id: string, gameInterval: number) =>
  SPIN[id] * OMEGA * (gameInterval - I0) * INTERVAL_MS;

const ctx = (): RouteContext => ({
  planets: {
    A: { map: disc(5), slot: SLOT.A, angle: angleAt('A', I0) },
    B: { map: disc(5), slot: SLOT.B, angle: angleAt('B', I0) },
  },
  planetLayout: layout,
  travelGrid,
  geometry,
});

function fly(from: BoardPosition, to: BoardPosition): CrossJourney {
  const route = directFlight(from, to, ctx());
  expect(route).not.toBeNull();
  return {
    steps: route!.path.map((p) =>
      p.frame === 'planet' ? { p: p.planetId, q: p.q, r: p.r } : { p: null, q: p.q, r: p.r },
    ),
    departedInterval: I0,
    arrivesInterval: I0 + route!.cost / SPEED,
  };
}

/** A step in the world at a game time — the board's own rule: a planet step turns with its planet. */
const pointAt: PointAt = (s, gameInterval): WorldPoint => {
  if (s.p === null) {
    const w = travelGrid.toWorld({ q: s.q, r: s.r });
    return [w.x, 0, w.z];
  }
  const w = planetLocalToWorld({ q: s.q, r: s.r }, SLOT[s.p], angleAt(s.p, gameInterval), layout, geometry);
  return [w.x, 0, w.z];
};

const dist = (a: WorldPoint, b: WorldPoint) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const space = travelGrid.fromWorld({ x: 0, z: 0 });
const FLIGHTS: [string, BoardPosition, BoardPosition][] = [
  ['planet to planet', planetPos('A', 0, 0, 0), planetPos('B', 0, 0, 0)],
  ['planet to planet, off-centre', planetPos('A', -3, 1, 0), planetPos('B', 2, 2, 0)],
  ['rim to rim — the fastest-moving cells there are', planetPos('A', 5, 0, 0), planetPos('B', -5, 0, 0)],
  ['planet out to open space', planetPos('A', 0, 0, 0), worldPos(space.q, space.r, 0)],
  ['across its own planet', planetPos('A', -4, 0, 0), planetPos('A', 4, 0, 0)],
];

describe('a flight between spinning planets', () => {
  it.each(FLIGHTS)('%s: never jumps — the drawn craft moves smoothly the whole way', (_name, from, to) => {
    const f = fly(from, to);
    const step = 50 / INTERVAL_MS; // sample every 50 ms of real time, expressed in intervals
    let prev = flightPosition(f, f.departedInterval, pointAt, 0).position;
    let worst = 0;
    for (let t = f.departedInterval + step; t <= f.arrivesInterval + step; t += step) {
      const cur = flightPosition(f, t, pointAt, 0).position;
      worst = Math.max(worst, dist(prev, cur));
      prev = cur;
    }
    // Honest motion in 50 ms is a few hundredths of a unit (a hex takes 15 s at this speed); a
    // teleport is a whole cell or more.
    expect(worst).toBeLessThan(0.1);
  });

  it.each(FLIGHTS)('%s: holds a steady pace — no dart at either end', (_name, from, to) => {
    // The old take-off was one fast ~15-unit step, because the craft walked to the rim while the
    // planet turned out from under it and the hop past the rim then had to cover the difference.
    // A straight line has nothing to make up.
    const f = fly(from, to);
    const legs = 60;
    const span = f.arrivesInterval - f.departedInterval;
    const moved: number[] = [];
    for (let i = 0; i < legs; i += 1) {
      const a = flightPosition(f, f.departedInterval + (span * i) / legs, pointAt, 0).position;
      const b = flightPosition(f, f.departedInterval + (span * (i + 1)) / legs, pointAt, 0).position;
      moved.push(dist(a, b));
    }
    // Some variation is honest: the destination cell is itself moving, fastest of all on a rim, so
    // a craft chasing it covers more ground early and less late. The DART this guards was an order
    // of magnitude — a ~15-unit hop inside a one-hex time slot.
    expect(Math.max(...moved)).toBeLessThan(Math.min(...moved) * 3);
  });

  it.each(FLIGHTS)('%s: touches down exactly on the cell that was clicked', (_name, from, to) => {
    // The founder's report (2026-11-29): "when i click on a spot on a different planet, the path's
    // destination goes to some other part of the planet, not where i clicked". The far end is read
    // at the moment it is drawn, so the craft tracks that cell round and lands on it — not near it.
    const f = fly(from, to);
    const landed = flightPosition(f, f.arrivesInterval, pointAt, 6).position;
    const cell = pointAt(f.steps[f.steps.length - 1], f.arrivesInterval);
    // Over the cell exactly. Height is the lift profile's business: a trip that lands comes down
    // to the ground, one that ends in open space stays at its cruise.
    expect(Math.hypot(landed[0] - cell[0], landed[2] - cell[2])).toBeLessThan(1e-9);
  });
});

describe('the drawn line ends where the player clicked', () => {
  const DEST = planetPos('B', 2, 2, 0);
  const f = fly(planetPos('A', 0, 0, 0), DEST);

  it('the last point of the line is the destination cell, as drawn NOW', () => {
    // Plotting each step at the angle its planet would have ON ARRIVAL is where the flight is
    // really aimed, and it put the drawn destination a third of a turn from the cursor.
    for (const now of [I0, I0 + 1, (I0 + f.arrivesInterval) / 2]) {
      const line = flightPath(f, now, pointAt, 0, 40);
      const want = pointAt({ p: 'B', q: 2, r: 2 }, now);
      expect(dist(line[line.length - 1], want)).toBeLessThan(1e-9);
    }
  });

  it('and the craft is on that line the whole way', () => {
    for (const now of [f.departedInterval, (f.departedInterval + f.arrivesInterval) / 2]) {
      const line = flightPath(f, now, pointAt, 4, 40);
      const craft = flightPosition(f, now, pointAt, 4).position;
      expect(Math.min(...line.map((p) => dist(p, craft)))).toBeLessThan(1e-6);
    }
  });

  it('is straight: no waypoint between the ends pulls it sideways', () => {
    const line = flightPath(f, I0, pointAt, 0, 40);
    const a = line[0];
    const b = line[line.length - 1];
    const len = dist(a, b);
    for (const p of line) {
      // Distance from the segment a→b, in the plane the flight crosses.
      const off = Math.abs((b[0] - a[0]) * (a[2] - p[2]) - (a[0] - p[0]) * (b[2] - a[2])) / len;
      expect(off).toBeLessThan(1e-9);
    }
  });
});
