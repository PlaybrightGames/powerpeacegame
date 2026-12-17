/**
 * boardGeometry.ts — the FRAME BRIDGE: planet-local `(q, r)` ⇄ world `(x, z)`.
 *
 * Planets spin independently, so a piece's position is stored in one of two frames
 * (`./boardPosition.ts`): planet-local (rotates with the tile) or world (the static travel
 * space). To render, to draw a flight between planets, and to find the cell under a point, we
 * convert between them. That conversion needs exactly two things:
 *   1. each planet's fixed CENTER in the world frame — from the 2×2 board layout, and
 *   2. the planet's live rotation ANGLE(t) — from `./rotation.ts` (passed in here).
 *
 *   worldXZ = planetCenter(slot) + Rot(angle) · axialToWorld(localHex)
 *
 * The four planets sit in a square box centred at the origin, split into four equal
 * sections; each planet's centre is its section's centre (per the founder's layout). Box
 * size is 150 — it sets the width of open space between the planets; the datum radius is
 * locked at 25 (`ART_SPEC.md` §2). The server holds its own copy of both (`board_box_size()`,
 * `board_planet_radius()`, migration 20261215210000) to find where a piece is when it is hit, so
 * change them together; `boardGeometry.parity.test.ts` fails if they drift. Pure: takes the angle
 * as a parameter, no clock, no three.js, no React.
 */
import {
  axialToWorld,
  worldToAxial,
  type Axial,
  type Layout,
  type PlanePoint,
} from './hex';
import { layerToHeight } from './layers';
import type { Vec3 } from './movement';

/** The square board's dimensions. */
export interface BoardGeometry {
  /** Full width/depth of the board box in world units (sets the open space between planets). */
  boxSize: number;
  /** Planet datum radius — locked 25 (§2). Used for gap/adjacency reasoning, not the math. */
  planetRadius: number;
}

/** The live board: 150-unit box, locked radius 25 — mirrored by the server (see the file header). */
export const DEFAULT_GEOMETRY: BoardGeometry = { boxSize: 150, planetRadius: 25 };

/** Number of planet slots on the board. */
export const SLOT_COUNT = 4;

/**
 * World-XZ centre of a planet SLOT, box centred at the origin.
 *
 * Slots are row-major, matching `boardLayout.ts`: 0 = top-left, 1 = top-right, 2 =
 * bottom-left, 3 = bottom-right. Columns map to X (left −, right +), rows to Z (top −,
 * bottom +). Each centre sits at ±`boxSize / 4` — the middle of its quadrant.
 */
export function planetCenter(
  slot: number,
  geo: BoardGeometry = DEFAULT_GEOMETRY,
): PlanePoint {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) {
    throw new Error(`boardGeometry: slot must be an integer 0..3, got ${slot}`);
  }
  const off = geo.boxSize / 4;
  const col = slot % 2; // 0 = left, 1 = right
  const row = Math.floor(slot / 2); // 0 = top, 1 = bottom
  return {
    x: col === 0 ? -off : off,
    z: row === 0 ? -off : off,
  };
}

/**
 * Rotate an XZ point by `angle` radians about the +Y axis (a planet's spin). `rotateXZ(p,
 * -angle)` is its exact inverse — the property the local⇄world round-trip relies on.
 */
export function rotateXZ(p: PlanePoint, angle: number): PlanePoint {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: p.x * c - p.z * s, z: p.x * s + p.z * c };
}

/**
 * Planet-local hex → world XZ, honouring the planet's live spin and its slot centre.
 *
 * @param localHex axial cell on the planet's own grid.
 * @param slot     which planet (0..3).
 * @param angle    the planet's current rotation, radians (from `planetRotationAngle`).
 * @param layout   the hex layout (size/orientation) — the same spec for every planet.
 */
export function planetLocalToWorld(
  localHex: Axial,
  slot: number,
  angle: number,
  layout: Layout,
  geo: BoardGeometry = DEFAULT_GEOMETRY,
): PlanePoint {
  return planetPointToWorld(axialToWorld(localHex, layout), slot, angle, geo);
}

/**
 * A POINT of a planet's own plane → world XZ: spin it, then add the planet's centre. What
 * {@link planetLocalToWorld} does for a cell's centre, for any point — a unit held part-way between
 * two cells is drawn exactly where it was paused (`pause_journey`, 20261216210000).
 */
export function planetPointToWorld(
  local: PlanePoint,
  slot: number,
  angle: number,
  geo: BoardGeometry = DEFAULT_GEOMETRY,
): PlanePoint {
  const spun = rotateXZ(local, angle);
  const center = planetCenter(slot, geo);
  return { x: spun.x + center.x, z: spun.z + center.z };
}

/**
 * World XZ → the planet-local hex it lands on (the inverse of {@link planetLocalToWorld}).
 *
 * Because the planet is spinning, WHICH cell a world point maps to depends on `angle` — this
 * is the rotation-dependent landing (`ART_SPEC.md` §10.5). Undo the centre and the spin, then
 * round to the nearest cell.
 */
export function worldToPlanetLocal(
  worldXZ: PlanePoint,
  slot: number,
  angle: number,
  layout: Layout,
  geo: BoardGeometry = DEFAULT_GEOMETRY,
): Axial {
  const center = planetCenter(slot, geo);
  const centered: PlanePoint = { x: worldXZ.x - center.x, z: worldXZ.z - center.z };
  const unspun = rotateXZ(centered, -angle);
  return worldToAxial(unspun, layout);
}

/**
 * Full 3D world position of a planet-local cell: XZ from {@link planetLocalToWorld}, Y from
 * the discrete layer (`layerToHeight`). Spin is about +Y, so it never affects Y — height and
 * rotation are independent. This is the value a renderer seats a piece at.
 */
export function planetLocalToWorld3(
  localHex: Axial,
  layer: number,
  slot: number,
  angle: number,
  layout: Layout,
  layerSize: number,
  geo: BoardGeometry = DEFAULT_GEOMETRY,
): Vec3 {
  const xz = planetLocalToWorld(localHex, slot, angle, layout, geo);
  return { x: xz.x, y: layerToHeight(layer, layerSize), z: xz.z };
}
