/**
 * Pure hex-grid coordinate math for the board.
 *
 * Groundwork for the 3D `/board` (`src/board/Board.tsx`) and future piece
 * placement. Follows the standard axial/cube conventions from the Red Blob Games
 * hex guide (https://www.redblobgames.com/grids/hexagons/).
 *
 * Board conventions (see `ART_SPEC.md` §2–§3): hex cells lie on the **XZ plane**
 * (a planet's top surface); **+Y is up / elevation** and is handled elsewhere, so
 * world mapping here is 2D `(x, z)`. Units are "board metres" (1 unit = 1 metre).
 *
 * DELIBERATELY NOT decided here (pending game-design): grid **extent** (how many
 * cells per planet). Hex **orientation** (pointy- vs flat-top) and **size** are
 * parameters on the `Layout`, never hardcoded. Pure: no React, no three.js, no
 * `Date.now()`.
 */

// ── Coordinate types ─────────────────────────────────────────────────────────

/** Axial hex coordinate `(q, r)` — the compact 2-axis form used for storage. */
export interface Axial {
  q: number;
  r: number;
}

/** Cube hex coordinate with the invariant `x + y + z === 0`. */
export interface Cube {
  x: number;
  y: number;
  z: number;
}

/** A point on the board's XZ plane (world space; Y/elevation handled elsewhere). */
export interface PlanePoint {
  x: number;
  z: number;
}

/** Hex orientation: flat edge up (`flat`) or pointed corner up (`pointy`). */
export type Orientation = 'pointy' | 'flat';

/**
 * How a hex grid maps to/from world space.
 * @property orientation  pointy-top or flat-top.
 * @property size         hex "radius" (centre → corner) in world units.
 * @property origin       world position of hex `(0, 0)` (defaults to 0,0).
 */
export interface Layout {
  orientation: Orientation;
  size: number;
  origin?: PlanePoint;
}

// ── Axial ↔ cube ─────────────────────────────────────────────────────────────

/** Convert an axial coordinate to cube form (`x = q`, `z = r`, `y = -x - z`). */
export function axialToCube({ q, r }: Axial): Cube {
  return { x: q, y: -q - r, z: r };
}

/** Convert a cube coordinate to axial form. */
export function cubeToAxial({ x, z }: Cube): Axial {
  return { q: x, r: z };
}

// ── Equality, arithmetic ─────────────────────────────────────────────────────

/** True when two axial coordinates refer to the same cell. */
export function axialEquals(a: Axial, b: Axial): boolean {
  return a.q === b.q && a.r === b.r;
}

/** Add two axial coordinates component-wise. */
export function axialAdd(a: Axial, b: Axial): Axial {
  return { q: a.q + b.q, r: a.r + b.r };
}

// ── Neighbours ───────────────────────────────────────────────────────────────

/**
 * The six axial neighbour directions, in a consistent order. These are
 * orientation-independent — orientation only changes the *pixel* layout, not
 * which cells are adjacent.
 */
export const AXIAL_DIRECTIONS: readonly Axial[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
] as const;

/** The neighbour of `hex` in direction `index` (0–5, wraps via modulo). */
export function axialNeighbor(hex: Axial, index: number): Axial {
  const dir = AXIAL_DIRECTIONS[((index % 6) + 6) % 6];
  return axialAdd(hex, dir);
}

/** All six neighbours of `hex`, in `AXIAL_DIRECTIONS` order. */
export function axialNeighbors(hex: Axial): Axial[] {
  return AXIAL_DIRECTIONS.map((dir) => axialAdd(hex, dir));
}

// ── Distance ─────────────────────────────────────────────────────────────────

/** Cube distance (number of steps) between two cube coordinates. */
export function cubeDistance(a: Cube, b: Cube): number {
  return (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z)) / 2;
}

/** Hex distance (number of steps) between two axial coordinates. */
export function axialDistance(a: Axial, b: Axial): number {
  return cubeDistance(axialToCube(a), axialToCube(b));
}

// ── Rounding (fractional → nearest hex) ──────────────────────────────────────

/** Round a fractional cube coordinate to the nearest valid hex (keeps x+y+z=0). */
export function cubeRound({ x, y, z }: Cube): Cube {
  let rx = Math.round(x);
  let ry = Math.round(y);
  let rz = Math.round(z);

  const dx = Math.abs(rx - x);
  const dy = Math.abs(ry - y);
  const dz = Math.abs(rz - z);

  if (dx > dy && dx > dz) {
    rx = -ry - rz;
  } else if (dy > dz) {
    ry = -rx - rz;
  } else {
    rz = -rx - ry;
  }

  return { x: rx, y: ry, z: rz };
}

/** Round a fractional axial coordinate to the nearest valid hex. */
export function axialRound(hex: Axial): Axial {
  const { q, r } = cubeToAxial(cubeRound(axialToCube(hex)));
  // Normalise negative zero (Math.round(-0.2) === -0) so callers never see -0, which
  // breaks Object.is / deep-equality and can split Map keys ("0,-0" vs "0,0").
  return { q: q === 0 ? 0 : q, r: r === 0 ? 0 : r };
}

/**
 * The straight line of cells from `a` to `b`, both ends included — the hexes a ruler laid between
 * two cells would cross.
 *
 * What a FLYER's route is (founder, 2026-11-30: "flyers should descend directly to destination cell,
 * no taxiing or on-ground travel at all"). Nothing on the ground deflects a flight, so there is no
 * path to search for: a flyer's route is this line, and its cost is the line's length.
 */
export function axialLine(a: Axial, b: Axial): Axial[] {
  const n = axialDistance(a, b);
  if (n === 0) return [{ q: a.q, r: a.r }];
  const ca = axialToCube(a);
  const cb = axialToCube(b);
  const out: Axial[] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    // A hair off the exact centre, so a line running along a cell boundary rounds one way the
    // whole length of it instead of jittering between the two sides.
    out.push(
      axialRound({
        q: ca.x + (cb.x - ca.x) * t + 1e-6,
        r: ca.z + (cb.z - ca.z) * t + 2e-6,
      }),
    );
  }
  return out;
}

// ── World mapping (axial ↔ XZ plane) ─────────────────────────────────────────

// Forward orientation matrices [f0, f1, f2, f3] mapping (q, r) → (x, z)/size.
const FORWARD: Record<Orientation, [number, number, number, number]> = {
  pointy: [Math.sqrt(3), Math.sqrt(3) / 2, 0, 3 / 2],
  flat: [3 / 2, 0, Math.sqrt(3) / 2, Math.sqrt(3)],
};

// Inverse orientation matrices [b0, b1, b2, b3] mapping (x, z)/size → (q, r).
const INVERSE: Record<Orientation, [number, number, number, number]> = {
  pointy: [Math.sqrt(3) / 3, -1 / 3, 0, 2 / 3],
  flat: [2 / 3, 0, -1 / 3, Math.sqrt(3) / 3],
};

/** Map an axial hex to its centre point on the board's XZ plane. */
export function axialToWorld(hex: Axial, layout: Layout): PlanePoint {
  const [f0, f1, f2, f3] = FORWARD[layout.orientation];
  const origin = layout.origin ?? { x: 0, z: 0 };
  return {
    x: (f0 * hex.q + f1 * hex.r) * layout.size + origin.x,
    z: (f2 * hex.q + f3 * hex.r) * layout.size + origin.z,
  };
}

/**
 * Map a point on the board's XZ plane to a *fractional* axial coordinate
 * (before rounding). Useful when you need sub-cell precision.
 */
export function worldToAxialFractional(point: PlanePoint, layout: Layout): Axial {
  const [b0, b1, b2, b3] = INVERSE[layout.orientation];
  const origin = layout.origin ?? { x: 0, z: 0 };
  const px = (point.x - origin.x) / layout.size;
  const pz = (point.z - origin.z) / layout.size;
  return {
    q: b0 * px + b1 * pz,
    r: b2 * px + b3 * pz,
  };
}

/** Map a point on the board's XZ plane to the axial hex that contains it. */
export function worldToAxial(point: PlanePoint, layout: Layout): Axial {
  return axialRound(worldToAxialFractional(point, layout));
}

// ── Ranges (a hex disc of cells) ─────────────────────────────────────────────

/**
 * Every hex within `radius` steps of `center` (a filled hex disc, centre
 * included) — the set of cells a round/hex planet tile covers. Order is stable
 * (row-major over the axial bounding rhombus) so callers get deterministic
 * indexing. `radius` 0 is just the centre; negative radius yields nothing.
 *
 * The planet's grid **extent** (`radius`) is still pending game-design
 * (`ART_SPEC.md` §10) — it's a parameter here, never hardcoded.
 */
export function hexesInRange(radius: number, center: Axial = { q: 0, r: 0 }): Axial[] {
  const out: Axial[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const rLo = Math.max(-radius, -dq - radius);
    const rHi = Math.min(radius, -dq + radius);
    for (let dr = rLo; dr <= rHi; dr++) {
      out.push({ q: center.q + dq, r: center.r + dr });
    }
  }
  return out;
}
