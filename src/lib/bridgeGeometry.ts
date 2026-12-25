/**
 * bridgeGeometry.ts — build a bridge SECTION's mesh out of the one bridge model the artist made.
 *
 * The art (`pieces/bridge.glb`) is a single complete bridge: a ramp, a level deck carried on four
 * cross-beams, and a ramp, along its X axis. A section on the board is one cell long and its two ends
 * differ (`lib/bridges.ts`): a RAMP down to land, a JOIN that runs straight on into the next section,
 * or a BROKEN end where a section was destroyed or not yet built. So nothing is stretched or redrawn —
 * the model is cut into its parts and they are put back together for each case:
 *
 *   - the two ramp CAPS (each end of the model, out to just past its outermost beam),
 *   - one deck MODULE (a slice of the level deck holding one beam), repeated to fill the middle and
 *     scaled a hair along the length so a whole number of them fits exactly.
 *
 * The cuts fall between beams, so no beam is ever split. Cutting leaves the slice open where it was
 * cut; at a join that face is hidden against the next section, and at a broken end the cut is angled
 * like a break and the art is drawn from both sides, so it reads as a sheared-off deck.
 *
 * Pure: plain arrays in, plain arrays out — no three.js — so every case is unit-tested.
 */

/** A triangle soup: 3 floats per vertex position/normal, 2 per uv; every 3 vertices one triangle. */
export interface TriangleSoup {
  position: number[];
  normal: number[] | null;
  uv: number[] | null;
}

/** A plane: keep the side where `n · p <= d`. */
export interface Plane {
  n: readonly [number, number, number];
  d: number;
}

interface Vtx {
  p: [number, number, number];
  n: [number, number, number] | null;
  uv: [number, number] | null;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function lerpVtx(a: Vtx, b: Vtx, t: number): Vtx {
  const n =
    a.n && b.n
      ? (() => {
          const v: [number, number, number] = [lerp(a.n[0], b.n[0], t), lerp(a.n[1], b.n[1], t), lerp(a.n[2], b.n[2], t)];
          const len = Math.hypot(v[0], v[1], v[2]) || 1;
          return [v[0] / len, v[1] / len, v[2] / len] as [number, number, number];
        })()
      : null;
  return {
    p: [lerp(a.p[0], b.p[0], t), lerp(a.p[1], b.p[1], t), lerp(a.p[2], b.p[2], t)],
    n,
    uv: a.uv && b.uv ? [lerp(a.uv[0], b.uv[0], t), lerp(a.uv[1], b.uv[1], t)] : null,
  };
}

const side = (plane: Plane, v: Vtx) => plane.n[0] * v.p[0] + plane.n[1] * v.p[1] + plane.n[2] * v.p[2] - plane.d;

/** Sutherland–Hodgman: the part of a convex polygon on the kept side of one plane. */
function clipPolygon(poly: Vtx[], plane: Plane): Vtx[] {
  const out: Vtx[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = side(plane, a);
    const sb = side(plane, b);
    if (sa <= 0) out.push(a);
    if ((sa < 0 && sb > 0) || (sa > 0 && sb < 0)) out.push(lerpVtx(a, b, sa / (sa - sb)));
  }
  return out;
}

function readVtx(soup: TriangleSoup, i: number): Vtx {
  return {
    p: [soup.position[i * 3], soup.position[i * 3 + 1], soup.position[i * 3 + 2]],
    n: soup.normal ? [soup.normal[i * 3], soup.normal[i * 3 + 1], soup.normal[i * 3 + 2]] : null,
    uv: soup.uv ? [soup.uv[i * 2], soup.uv[i * 2 + 1]] : null,
  };
}

function emptyLike(soup: TriangleSoup): TriangleSoup {
  return { position: [], normal: soup.normal ? [] : null, uv: soup.uv ? [] : null };
}

function pushVtx(out: TriangleSoup, v: Vtx) {
  out.position.push(v.p[0], v.p[1], v.p[2]);
  if (out.normal && v.n) out.normal.push(v.n[0], v.n[1], v.n[2]);
  if (out.uv && v.uv) out.uv.push(v.uv[0], v.uv[1]);
}

/** Number of triangles in a soup. */
export const triangleCount = (soup: TriangleSoup): number => soup.position.length / 9;

/** The part of `soup` on the kept side of every plane, cut cleanly through any triangle that crosses. */
export function clipSoup(soup: TriangleSoup, planes: readonly Plane[]): TriangleSoup {
  const out = emptyLike(soup);
  const tris = triangleCount(soup);
  for (let t = 0; t < tris; t++) {
    let poly = [readVtx(soup, t * 3), readVtx(soup, t * 3 + 1), readVtx(soup, t * 3 + 2)];
    for (const plane of planes) {
      poly = clipPolygon(poly, plane);
      if (poly.length < 3) break;
    }
    for (let k = 1; k + 1 < poly.length; k++) {
      pushVtx(out, poly[0]);
      pushVtx(out, poly[k]);
      pushVtx(out, poly[k + 1]);
    }
  }
  return out;
}

/** Keep `lo <= x <= hi`. */
export const slabX = (lo: number, hi: number): Plane[] => [
  { n: [-1, 0, 0], d: -lo },
  { n: [1, 0, 0], d: hi },
];

/** Move along X by `dx` and stretch X by `sx` about 0 (positions only; X normals are re-weighted). */
export function transformX(soup: TriangleSoup, sx: number, dx: number): TriangleSoup {
  const position = soup.position.slice();
  for (let i = 0; i < position.length; i += 3) position[i] = position[i] * sx + dx;
  let normal = soup.normal;
  if (normal && sx !== 1) {
    // A stretch along X scales normals by the inverse along X.
    normal = normal.slice();
    for (let i = 0; i < normal.length; i += 3) {
      const nx = normal[i] / sx;
      const len = Math.hypot(nx, normal[i + 1], normal[i + 2]) || 1;
      normal[i] = nx / len;
      normal[i + 1] /= len;
      normal[i + 2] /= len;
    }
  }
  return { position, normal, uv: soup.uv };
}

/** Join soups that share the same attributes into one. */
export function mergeSoups(parts: readonly TriangleSoup[], like: TriangleSoup): TriangleSoup {
  const out = emptyLike(like);
  for (const p of parts) {
    out.position.push(...p.position);
    if (out.normal && p.normal) out.normal.push(...p.normal);
    if (out.uv && p.uv) out.uv.push(...p.uv);
  }
  return out;
}

/** Where the bridge model divides, in its own (authored) units along X. Measured from `Bridge.glb`. */
export interface BridgeArtCuts {
  /** Half the model's length: the foot of each ramp. */
  halfLength: number;
  /** Distance from the middle at which each ramp starts to slope down. */
  rampStart: number;
  /** Inner edge of each ramp cap: just past the outermost beam, between two beams. */
  capInner: number;
  /** One deck module: a stretch of level deck holding exactly one beam. */
  module: readonly [number, number];
  /** Height of the ramp's foot — the lowest point, which stands on the land. */
  foot: number;
  /** Height of the road surface on the level deck. */
  roadTop: number;
  /** Height of the lowest part of the deck's underside (the cross-beams) — what a boat passes under. */
  underside: number;
}

/**
 * The cuts for the artist's bridge (art-inbox/Bridge.glb, 2026-12-24), after its node transform:
 * ramps over |x| 34.64–49.1, beams at |x| 7.97–10.81 and 23.62–26.46. The cap ends at 17.215 and the
 * module runs 1.565–17.215, both midway between beams. Heights: ramp foot 0.62, road 7.25 (between
 * the side walls, which rise to 9.42), cross-beam bottoms 1.08.
 */
export const BRIDGE_ART_CUTS: BridgeArtCuts = {
  halfLength: 49.1,
  rampStart: 34.64,
  capInner: 17.215,
  module: [-17.215, -1.565],
  foot: 0.62,
  roadTop: 7.25,
  underside: 1.08,
};

/**
 * Height of the ROAD at `x` along a section built by {@link composeSection}, in authored units:
 * level along the deck, sloping down over each ramp to its foot (lowered by that end's `drop`). Where
 * a driving piece is drawn as it crosses.
 */
export function roadHeightAt(x: number, shape: SectionShape, cuts: BridgeArtCuts = BRIDGE_ART_CUTS): number {
  const half = shape.length / 2;
  const rampLen = cuts.halfLength - cuts.rampStart;
  const slope = (t: number, drop: number) => cuts.roadTop + (cuts.foot - drop - cuts.roadTop) * Math.min(1, Math.max(0, t));
  if (shape.ends.plus === 'ramp' && x > half - rampLen) return slope((x - (half - rampLen)) / rampLen, shape.drop?.plus ?? 0);
  if (shape.ends.minus === 'ramp' && x < -half + rampLen) return slope((-half + rampLen - x) / rampLen, shape.drop?.minus ?? 0);
  return cuts.roadTop;
}

/** How one end of a section is drawn (`lib/bridges.ts`). */
export type SectionEnd = 'ramp' | 'join' | 'broken';

export interface SectionShape {
  /** Length of the section along X, in authored units: one cell step. */
  length: number;
  /** The `-X` and `+X` ends. */
  ends: { minus: SectionEnd; plus: SectionEnd };
  /**
   * How far each RAMP end reaches DOWN below the deck's base, in authored units — land lower than the
   * bank the deck is level with. The ramp is steepened to meet it. 0 or absent: none.
   */
  drop?: { minus?: number; plus?: number };
}

/**
 * How far a broken end stops short of its cell edge, as a share of the section's length — so a
 * destroyed section leaves a visible gap even between the two pieces either side of it.
 */
export const BROKEN_SHORTFALL = 0.15;

/** The angled plane a broken `-X` (sign −1) or `+X` (sign +1) end is cut along. */
function breakPlane(sign: 1 | -1, at: number): Plane {
  // Tilted across the deck and down through it, so the end looks snapped, not sawn.
  const n: [number, number, number] = [sign * 0.9, -0.25 * sign, 0.2];
  const len = Math.hypot(n[0], n[1], n[2]);
  const nn: [number, number, number] = [n[0] / len, n[1] / len, n[2] / len];
  // through the point (at, 4, 0): the middle of the deck's height, on its centre line
  return { n: nn, d: nn[0] * at + nn[1] * 4 };
}

/**
 * The mesh of one section, centred on 0 along X and spanning `[-length/2, length/2]`.
 *
 * A RAMP end puts the model's own ramp cap there, its foot at the cell edge; a JOIN runs the level
 * deck right to the edge to meet the next section; a BROKEN end stops the deck short of the edge,
 * cut at an angle.
 */
export function composeSection(art: TriangleSoup, shape: SectionShape, cuts: BridgeArtCuts = BRIDGE_ART_CUTS): TriangleSoup {
  const half = shape.length / 2;
  const capLen = cuts.halfLength - cuts.capInner;
  const shift = half - cuts.halfLength; // moves the model's ramp foot onto the cell edge
  const parts: TriangleSoup[] = [];

  // Where the level-deck fill starts and stops.
  let lo = -half;
  let hi = half;
  if (shape.ends.minus === 'ramp') {
    parts.push(transformX(clipSoup(art, slabX(-cuts.halfLength - 1, -cuts.capInner)), 1, -shift));
    lo = -half + capLen;
  } else if (shape.ends.minus === 'broken') {
    lo = -half + shape.length * BROKEN_SHORTFALL;
  }
  if (shape.ends.plus === 'ramp') {
    parts.push(transformX(clipSoup(art, slabX(cuts.capInner, cuts.halfLength + 1)), 1, shift));
    hi = half - capLen;
  } else if (shape.ends.plus === 'broken') {
    hi = half - shape.length * BROKEN_SHORTFALL;
  }

  // Fill [lo, hi] with whole deck modules, stretched a hair to fit. A broken end is filled a little
  // past where it is cut, so the angled cut has deck to cut through.
  const brokenMinus = shape.ends.minus === 'broken';
  const brokenPlus = shape.ends.plus === 'broken';
  const fillLo = brokenMinus ? lo - 12 : lo;
  const fillHi = brokenPlus ? hi + 12 : hi;
  const [m0, m1] = cuts.module;
  const moduleLen = m1 - m0;
  const span = fillHi - fillLo;
  if (span > 0) {
    const count = Math.max(1, Math.round(span / moduleLen));
    const sx = span / (count * moduleLen);
    const mod = clipSoup(art, slabX(m0, m1));
    const fill: TriangleSoup[] = [];
    for (let k = 0; k < count; k++) {
      // module's own m0 lands on fillLo + k * stretched length
      fill.push(transformX(mod, sx, fillLo + k * moduleLen * sx - m0 * sx));
    }
    let deck = mergeSoups(fill, art);
    const planes: Plane[] = [];
    if (brokenMinus) planes.push(breakPlane(-1, lo));
    if (brokenPlus) planes.push(breakPlane(1, hi));
    if (planes.length) deck = clipSoup(deck, planes);
    parts.push(deck);
  }

  const out = mergeSoups(parts, art);
  return steepenRamps(out, shape, half, cuts.halfLength - cuts.rampStart);
}

/** Lower the outer part of each RAMP end by its `drop`, so its foot meets lower land. */
function steepenRamps(soup: TriangleSoup, shape: SectionShape, half: number, rampLen: number): TriangleSoup {
  const dMinus = shape.ends.minus === 'ramp' ? shape.drop?.minus ?? 0 : 0;
  const dPlus = shape.ends.plus === 'ramp' ? shape.drop?.plus ?? 0 : 0;
  if (dMinus <= 0 && dPlus <= 0) return soup;
  const position = soup.position.slice();
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i];
    const tMinus = (x - (-half + rampLen)) / -rampLen; // 0 where the ramp starts, 1 at its foot
    const tPlus = (x - (half - rampLen)) / rampLen;
    if (dMinus > 0 && tMinus > 0) position[i + 1] -= dMinus * Math.min(1, tMinus);
    if (dPlus > 0 && tPlus > 0) position[i + 1] -= dPlus * Math.min(1, tPlus);
  }
  return { position, normal: soup.normal, uv: soup.uv };
}

/** The X extent of a soup — for tests and for checking a section fills its cell. */
export function extentX(soup: TriangleSoup): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < soup.position.length; i += 3) {
    lo = Math.min(lo, soup.position[i]);
    hi = Math.max(hi, soup.position[i]);
  }
  return [lo, hi];
}
