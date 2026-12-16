/**
 * crossFrame.ts — a flight's route: the straight line between two cells.
 *
 * A flyer goes DIRECT (founder, 2026-11-30: "flyers should descend directly to destination cell, no
 * taxiing or on-ground travel at all"). There is no search here any more, and nothing left to
 * search: the route is the straight line from where the craft stands to the cell the player clicked,
 * and it costs that line's length in hexes.
 *
 * What this replaced, and why none of it is coming back: an A* across three frames — planet A's
 * spinning local grid, the static between-planets grid, then planet B's — stitched together at the
 * rim by take-off and landing "handoffs". The planets turn about as fast as a craft flies, so that
 * stitch had to be TIMED, which meant planning against future angles, which drew the destination a
 * third of a turn from the cell the player had clicked. Every flight bug of the last week lived at
 * that stitch, and 60% of a flight was spent crawling hex by hex across the two planet surfaces for
 * no gameplay reason at all. A straight line has no stitch, and is by definition the shortest path.
 *
 * The line's intermediate cells are WAYPOINTS, not corners: they are the cells the line passes over,
 * and they exist only so a flight can be paused somewhere real (`pause_journey` holds a unit at a
 * step of the route the server already has, never at a position the client makes up). The craft is
 * drawn between the route's two ENDS, so a waypoint can never bend its path — see `flightPosition`.
 *
 * Pure: no three.js, no React.
 */
import type { Layout, PlanePoint } from './hex';
import type { PlanetMap } from './mapData';
import type { TravelGrid } from './travelGrid';
import { planetCenter, planetLocalToWorld, worldToPlanetLocal, type BoardGeometry } from './boardGeometry';
import { planetPos, worldPos, type BoardPosition } from './boardPosition';

/** One planet in the routing context: its baked map, board slot, and the angle it faces now. */
export interface RoutePlanet {
  map: PlanetMap;
  slot: number;
  angle: number;
}

/** Everything a flight needs to be measured out. `planets` is keyed by planetId. */
export interface RouteContext {
  planets: Record<string, RoutePlanet>;
  /** The shared planet hex layout (local, origin at the planet centre). */
  planetLayout: Layout;
  travelGrid: TravelGrid;
  geometry: BoardGeometry;
}

/** A planned flight: the cells it runs between, and its cost in travel points. */
export interface CrossRoute {
  path: BoardPosition[];
  cost: number;
  /**
   * How far along the straight line each step of `path` lies, 0 to 1: 0 for the start, `i / legs`
   * for a waypoint sampled at leg `i`, 1 for the destination. Strictly rising, one per step.
   *
   * What the route's stored step costs are made from (`c = cost × at`, MILITARY_GEOMETRY.md §3.2),
   * so the server can time a flight's waypoints the way the board draws them.
   */
  at: number[];
}

const keyOf = (pos: BoardPosition) =>
  pos.frame === 'planet' ? `P:${pos.planetId}:${pos.q},${pos.r}` : `W:${pos.q},${pos.r}`;

/** World XZ of a board position, at the angle its planet faces now. */
function worldAt(pos: BoardPosition, ctx: RouteContext): PlanePoint {
  if (pos.frame === 'planet') {
    const p = ctx.planets[pos.planetId];
    if (!p) return { x: 0, z: 0 };
    return planetLocalToWorld({ q: pos.q, r: pos.r }, p.slot, p.angle, ctx.planetLayout, ctx.geometry);
  }
  return ctx.travelGrid.toWorld({ q: pos.q, r: pos.r });
}

/** A stored route step as a board position: a cell of a planet, or one of the open-space grid. */
export const stepPosition = (step: { p: string | null; q: number; r: number }): BoardPosition =>
  step.p === null ? worldPos(step.q, step.r, 0) : planetPos(step.p, step.q, step.r, 0);

/** One hex of distance, in world units — the unit a flight is priced in. */
const hexSpan = (ctx: RouteContext) => ctx.planetLayout.size * Math.sqrt(3);

/**
 * What a flight between two cells costs: the straight-line distance, in hexes.
 *
 * The same price per hex a flyer pays crossing its own planet, so a trip does not get cheaper or
 * dearer for happening to leave the ground. Never less than one hex — the shortest flight is still
 * a flight.
 */
export function flightCost(from: BoardPosition, to: BoardPosition, ctx: RouteContext): number {
  const a = worldAt(from, ctx);
  const b = worldAt(to, ctx);
  return Math.max(1, Math.hypot(b.x - a.x, b.z - a.z) / hexSpan(ctx));
}

/**
 * The cell a world point is over: a planet's local cell where it is above a disc, an open-space cell
 * where it is not. Null where it is over neither (off the board, or over a hole in a planet's map).
 *
 * The disc that holds the point decides, hole or not: a point over a planet is never reported as
 * open space. The server's `board_cell_under` is this function, and the two are held together by
 * `boardGeometry.parity.test.ts` — it is what decides which cell a flying piece or a missile is
 * over when it is hit (founder, 2026-12-15: a piece is hit "where it's drawn at that moment").
 */
export function cellUnder(p: PlanePoint, ctx: RouteContext): BoardPosition | null {
  for (const [id, planet] of Object.entries(ctx.planets)) {
    const c = planetCenter(planet.slot, ctx.geometry);
    if (Math.hypot(p.x - c.x, p.z - c.z) > ctx.geometry.planetRadius) continue;
    const cell = worldToPlanetLocal(p, planet.slot, planet.angle, ctx.planetLayout, ctx.geometry);
    return planet.map.tileAt(cell.q, cell.r) ? planetPos(id, cell.q, cell.r, 0) : null;
  }
  const w = ctx.travelGrid.fromWorld(p);
  return ctx.travelGrid.isTravelCell(w.q, w.r) ? worldPos(w.q, w.r, 0) : null;
}

/**
 * The flight from one cell to another: both ends, and the cells the straight line between them
 * passes over.
 *
 * Nothing is searched and nothing can block it — a flyer is above the ground and above the
 * buildings. Where a flight may END is a separate question, asked by the board before it ever gets
 * here (`canRest`: nothing that flies may settle on water, and a click on a building is answered
 * with a cell beside it).
 */
export function directFlight(from: BoardPosition, to: BoardPosition, ctx: RouteContext): CrossRoute | null {
  if (keyOf(from) === keyOf(to)) return null;
  const a = worldAt(from, ctx);
  const b = worldAt(to, ctx);
  const span = Math.hypot(b.x - a.x, b.z - a.z);
  const legs = Math.max(1, Math.round(span / hexSpan(ctx)));

  const path: BoardPosition[] = [from];
  const at: number[] = [0];
  const seen = new Set([keyOf(from), keyOf(to)]);
  for (let i = 1; i < legs; i += 1) {
    const t = i / legs;
    const cell = cellUnder({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, ctx);
    if (!cell) continue;
    const key = keyOf(cell);
    if (seen.has(key)) continue;
    seen.add(key);
    path.push(cell);
    at.push(t);
  }
  path.push(to);
  at.push(1);
  return { path, cost: flightCost(from, to, ctx), at };
}
