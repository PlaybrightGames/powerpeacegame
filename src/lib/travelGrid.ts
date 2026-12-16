/**
 * travelGrid.ts — the STATIC global hex grid of open space: the air between the planets.
 *
 * Planets spin, but the space between them does NOT (`ART_SPEC.md` §1, [[game-board-geometry]]), so
 * a single world-fixed hex grid is valid here — the counterpart to each planet's own spinning local
 * grid. A world hex is an open-space cell when it's inside the board box AND outside every planet
 * disk (planet interiors are the planets' own cells). A flyer parks on one, a flight's waypoints
 * fall on them, and a missile can be aimed at one; the server's `board_is_space_cell` is this
 * predicate, held to it by `boardGeometry.parity.test.ts` (2509 cells on the live board).
 *
 * The grid is defined by a PREDICATE (`isTravelCell`), not a big enumerated list, so nothing has
 * to materialise every cell. Uses the same hex size as the planets so one step means the same
 * thing everywhere. Pure: no three.js, no React.
 */
import {
  axialToWorld,
  worldToAxial,
  type Axial,
  type Layout,
  type PlanePoint,
} from './hex';
import {
  planetCenter,
  SLOT_COUNT,
  DEFAULT_GEOMETRY,
  type BoardGeometry,
} from './boardGeometry';
import { DEFAULT_HEX_CELL_SIZE } from './planetPresets';

/**
 * The global travel-grid hex layout — origin at world (0,0), the planets' own cell size (1.5, the
 * server's `board_cell_size()`), so a cell of open space is the size of a cell of a planet.
 */
export const DEFAULT_TRAVEL_LAYOUT: Layout = {
  orientation: 'flat',
  size: DEFAULT_HEX_CELL_SIZE,
  origin: { x: 0, z: 0 },
};

/** The static travel-space grid: a predicate plus world ↔ cell conversions. */
export interface TravelGrid {
  layout: Layout;
  geometry: BoardGeometry;
  /** True when world hex `(q, r)` is travel space (in the box, outside every planet disk). */
  isTravelCell(q: number, r: number): boolean;
  /** World XZ centre of a travel cell. */
  toWorld(cell: Axial): PlanePoint;
  /** The travel-grid cell containing a world XZ point. */
  fromWorld(p: PlanePoint): Axial;
}

/**
 * Build the travel grid for a board `geometry` and hex `layout`. The predicate excludes any cell
 * whose centre falls inside a planet disk (distance to a planet centre ≤ `planetRadius`) or outside
 * the square box (half-extent `boxSize / 2`).
 */
export function buildTravelGrid(
  geometry: BoardGeometry = DEFAULT_GEOMETRY,
  layout: Layout = DEFAULT_TRAVEL_LAYOUT,
): TravelGrid {
  const half = geometry.boxSize / 2;
  const centers: PlanePoint[] = [];
  for (let slot = 0; slot < SLOT_COUNT; slot++) centers.push(planetCenter(slot, geometry));

  const isTravelCell = (q: number, r: number): boolean => {
    const p = axialToWorld({ q, r }, layout);
    if (Math.abs(p.x) > half || Math.abs(p.z) > half) return false; // outside the box
    for (const c of centers) {
      if (Math.hypot(p.x - c.x, p.z - c.z) <= geometry.planetRadius) return false; // on a planet
    }
    return true;
  };

  return {
    layout,
    geometry,
    isTravelCell,
    toWorld: (cell) => axialToWorld(cell, layout),
    fromWorld: (p) => worldToAxial(p, layout),
  };
}
