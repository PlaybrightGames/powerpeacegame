/**
 * boardFrames.ts — every board cell as a point in the WORLD at a given GAME time, and back.
 *
 * The board has two kinds of frame: each planet's own spinning hex grid, and the still open-space
 * grid between the planets (`travelGrid`). A piece is stored in one of them; to say where it is
 * DRAWN — and so where it is hit (founder, 2026-12-15: a piece is hit "where it's drawn at that
 * moment") — the board and the server must turn a cell into the same world point at the same game
 * time. This module is the client's half of that agreement. Its server half is the B1 geometry
 * migration (`MILITARY_GEOMETRY.md` §2):
 *
 *   | here                    | server                  |
 *   |-------------------------|-------------------------|
 *   | `hexXZ`                 | `board_hex_xz`          |
 *   | `angleAt`               | `board_spin_angle`      |
 *   | `planetToWorld`/`cellXZ`| `board_cell_xz`, `board_position_xz` |
 *   | `xzCell`                | `board_xz_cell`         |
 *   | `cellUnder`             | `board_cell_under`      |
 *   | `isPlanetCell`          | `board_is_planet_cell`  |
 *   | `isSpaceCell`           | `board_is_space_cell`   |
 *
 * `boardGeometry.parity.test.ts` runs both on the same inputs and holds them to 1e-9.
 *
 * Time is GAME time (`gameTime()` / `game_time()`, the interval counter with its fraction), never
 * the wall clock: the planets turn one full turn per cycle of the counter, so a pause freezes them
 * and the server can ask where anything was at any past moment.
 *
 * Pure: no React, no three.js, no I/O.
 */
import { axialDistance, axialToWorld, hexesInRange, type Axial, type Layout, type PlanePoint } from './hex';
import {
  DEFAULT_GEOMETRY,
  planetCenter,
  rotateXZ,
  SLOT_COUNT,
  worldToPlanetLocal,
  type BoardGeometry,
} from './boardGeometry';
import { buildTravelGrid } from './travelGrid';
import { cellUnder as crossFrameCellUnder, type RouteContext, type RoutePlanet } from './crossFrame';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { DEFAULT_HEX_CELL_SIZE, hexRadiusCells, planetLayout } from './planetPresets';
import { resolveSpinDirection, spinAngleAt, type SpinDirection } from './rotation';

/** A cell of the board: a planet's local cell, or (`planetId` null) a cell of open space. */
export interface DrawnCell {
  planetId: string | null;
  q: number;
  r: number;
}

/** What the frames need to know about a planet: where it sits and which way it turns. */
export interface FramePlanet {
  planet_id: string;
  /** Board slot 0..3 (`planets.slot`). A planet with any other slot is not on the board. */
  slot: number;
  /** `planets.spin_direction`; anything but `'clockwise'` (null included) turns counterclockwise. */
  spin_direction?: string | null;
}

/** The world as a function of game time. */
export interface BoardFrames {
  /** The hex layout every frame shares (flat-top, cell size `DEFAULT_HEX_CELL_SIZE`, 1.125). */
  layout: Layout;
  /** One cell of distance in world units — neighbour centre spacing, `size · √3`. */
  cellSpan: number;
  /** A cell's centre in its OWN frame: planet-local (no spin, no slot), or open-space world. */
  hexXZ(q: number, r: number): PlanePoint;
  /** The angle (engine convention) a planet faces at game time `t`; null for a planet not on the board. */
  angleAt(planetId: string, t: number): number | null;
  /**
   * A planet-local point as world XZ at game time `t`. A planet not on the board answers the origin,
   * the client's long-standing fallback (the server raises instead — `MILITARY_GEOMETRY.md` E5).
   */
  planetToWorld(planetId: string, local: PlanePoint, t: number): PlanePoint;
  /** A board cell as world XZ at game time `t`: a planet cell turns with its planet, open space never moves. */
  cellXZ(planetId: string | null, q: number, r: number, t: number): PlanePoint;
  /**
   * The cell of ONE given frame a world point falls in at game time `t` — a planet's local cell
   * (whether or not the planet has it), or an open-space cell when `planetId` is null. Null for a
   * planet not on the board.
   */
  xzCell(planetId: string | null, p: PlanePoint, t: number): Axial | null;
  /** True for a cell of a planet's grid: within `hexRadiusCells()` rings of its centre (721 cells). */
  isPlanetCell(q: number, r: number): boolean;
  /** True for a cell of open space: inside the board box and off every planet's disc. */
  isSpaceCell(q: number, r: number): boolean;
  /**
   * The cell a world point is over at game time `t` — the disc that holds the point decides, hole
   * or not; otherwise open space, where there is any. Null over no cell at all.
   */
  cellUnder(p: PlanePoint, t: number): DrawnCell | null;
}

export interface BoardFramesOptions {
  /**
   * Which cells a planet has, for `cellUnder`. Default: the full disc of `hexRadiusCells()` rings
   * (721 cells) — what the server's `board_is_planet_cell` assumes. The board passes its baked maps,
   * which the parity work found to be full discs too (`MILITARY_GEOMETRY.md` E4).
   */
  mapFor?: (planetId: string, slot: number) => PlanetMap | null | undefined;
  geometry?: BoardGeometry;
  /** Hex cell size, world units. Default {@link DEFAULT_HEX_CELL_SIZE}. */
  cellSize?: number;
}

interface PlanetFrame {
  slot: number;
  direction: SpinDirection;
  map: PlanetMap;
}

/** A planet whose every cell within `rings` of its centre exists — what the server assumes. */
function fullDisc(planetId: string, rings: number): PlanetMap {
  return loadPlanetMap({
    planetId,
    tiles: hexesInRange(rings).map(({ q, r }) => ({ q, r, height: 0, layer: 0, type: 'plain' })),
  });
}

/** Build the frames for these planets. Cheap to call; build once per change of planets/maps. */
export function boardFrames(planets: readonly FramePlanet[], options: BoardFramesOptions = {}): BoardFrames {
  const geometry = options.geometry ?? DEFAULT_GEOMETRY;
  const cellSize = options.cellSize ?? DEFAULT_HEX_CELL_SIZE;
  const layout = planetLayout(cellSize);
  const travelGrid = buildTravelGrid(geometry, { orientation: 'flat', size: cellSize, origin: { x: 0, z: 0 } });
  const rings = hexRadiusCells(cellSize, geometry.planetRadius);

  // Slot order, as the server walks `planets` (`order by slot`); the discs never overlap, so the
  // order cannot change an answer — it only keeps the two walks alike.
  const frames = new Map<string, PlanetFrame>();
  for (const p of [...planets].sort((a, b) => a.slot - b.slot)) {
    if (!Number.isInteger(p.slot) || p.slot < 0 || p.slot >= SLOT_COUNT) continue;
    frames.set(p.planet_id, {
      slot: p.slot,
      direction: resolveSpinDirection(p.spin_direction),
      map: options.mapFor?.(p.planet_id, p.slot) ?? fullDisc(p.planet_id, rings),
    });
  }

  const hexXZ = (q: number, r: number): PlanePoint => axialToWorld({ q, r }, layout);

  const angleAt = (planetId: string, t: number): number | null => {
    const f = frames.get(planetId);
    return f ? spinAngleAt(t, f.direction) : null;
  };

  // Rotate, then add the slot centre — the order `board_cell_xz` uses.
  const planetToWorld = (planetId: string, local: PlanePoint, t: number): PlanePoint => {
    const f = frames.get(planetId);
    if (!f) return { x: 0, z: 0 };
    const spun = rotateXZ(local, spinAngleAt(t, f.direction));
    const c = planetCenter(f.slot, geometry);
    return { x: spun.x + c.x, z: spun.z + c.z };
  };

  const cellXZ = (planetId: string | null, q: number, r: number, t: number): PlanePoint =>
    planetId === null ? travelGrid.toWorld({ q, r }) : planetToWorld(planetId, hexXZ(q, r), t);

  const xzCell = (planetId: string | null, p: PlanePoint, t: number): Axial | null => {
    if (planetId === null) return travelGrid.fromWorld(p);
    const f = frames.get(planetId);
    return f ? worldToPlanetLocal(p, f.slot, spinAngleAt(t, f.direction), layout, geometry) : null;
  };

  const isPlanetCell = (q: number, r: number): boolean => axialDistance({ q, r }, { q: 0, r: 0 }) <= rings;

  const cellUnder = (p: PlanePoint, t: number): DrawnCell | null => {
    const routePlanets: Record<string, RoutePlanet> = {};
    for (const [id, f] of frames) routePlanets[id] = { map: f.map, slot: f.slot, angle: spinAngleAt(t, f.direction) };
    const ctx: RouteContext = { planets: routePlanets, planetLayout: layout, travelGrid, geometry };
    const at = crossFrameCellUnder(p, ctx);
    if (!at) return null;
    return at.frame === 'planet' ? { planetId: at.planetId, q: at.q, r: at.r } : { planetId: null, q: at.q, r: at.r };
  };

  return {
    layout,
    cellSpan: cellSize * Math.sqrt(3),
    hexXZ,
    angleAt,
    planetToWorld,
    cellXZ,
    xzCell,
    isPlanetCell,
    isSpaceCell: travelGrid.isTravelCell,
    cellUnder,
  };
}
