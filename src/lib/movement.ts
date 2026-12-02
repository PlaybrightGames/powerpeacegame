/**
 * movement.ts — the shared "where is a moving unit right now" sampler.
 *
 * This is the single, pure, framework-agnostic positioning function referenced in the
 * roadmap ("The crux: spatial data"). It is used by BOTH the server (to resolve where a
 * unit was when an event hit) and every client (TV board + player views) to render motion,
 * so visuals and game truth can never disagree.
 *
 * Model (from the roadmap): a moving unit has at most one active movement *leg* carrying a
 * `path` polyline of 3D waypoints plus `departed_at`/`eta` timestamps. Progress is
 *   t = clamp((now - departed_at) / (eta - departed_at), 0, 1)
 * and the unit rides a Catmull-Rom curve built through the waypoints:
 *   position = curve.getPointAt(t)   (arc-length / constant-speed parameterisation)
 *   heading  = curve.getTangentAt(t) (unit tangent)
 *
 * Deliberately pure: plain {x,y,z} vectors, NO three.js, NO React, NO rendering deps.
 * Catmull-Rom and its arc-length reparameterisation are implemented here from scratch.
 *
 * DELIBERATELY NOT decided here (pending game-design): the concrete `unit_movements`
 * schema/field names, and orientation semantics per `path_kind` (surface: align up to the
 * planet normal; air: lift by altitude + bank; space: arc between live planet transforms).
 * Those layer on top of the raw `heading` returned here; this file stays coordinate-agnostic.
 */

/** A plain 3D vector. Framework-agnostic on purpose — no three.js `Vector3`. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * A single movement leg — the unit's currently-active journey. Generalises a `shipments`
 * row (see roadmap `unit_movements`). Only the fields this sampler needs are required;
 * callers may carry the rest (unit_id, cargo, status, version, …) alongside.
 *
 * `path` is a JSONB polyline of waypoints, always server-computed. `departed_at`/`eta` are
 * timestamps: accepted as epoch-millisecond numbers, ISO date strings, or `Date` objects
 * (Postgres `timestamptz` serialises to an ISO string over the wire).
 */
export interface MovementLeg {
  path: Vec3[];
  departed_at: number | string | Date;
  eta: number | string | Date;
}

/** A sampled instant: normalised progress plus resolved position and heading. */
export interface Sample {
  t: number;
  position: Vec3;
  heading: Vec3;
}

// ————————————————————————————————————————————————————————————————————————
// Small pure vector helpers
// ————————————————————————————————————————————————————————————————————————

const clone = (v: Vec3): Vec3 => ({ x: v.x, y: v.y, z: v.z });

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

const scale = (v: Vec3, s: number): Vec3 => ({ x: v.x * s, y: v.y * s, z: v.z * s });

const length = (v: Vec3): number => Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);

/** Normalise to unit length; a zero vector normalises to the zero vector. */
const normalize = (v: Vec3): Vec3 => {
  const len = length(v);
  return len === 0 ? { x: 0, y: 0, z: 0 } : scale(v, 1 / len);
};

/** Clamp `x` into `[lo, hi]`. */
export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

// ————————————————————————————————————————————————————————————————————————
// Timestamps
// ————————————————————————————————————————————————————————————————————————

/** Coerce a timestamp (epoch ms number, ISO string, or Date) to epoch milliseconds. */
export function toMillis(ts: number | string | Date): number {
  if (typeof ts === 'number') return ts;
  if (ts instanceof Date) return ts.getTime();
  const parsed = Date.parse(ts);
  if (Number.isNaN(parsed)) {
    throw new Error(`movement: could not parse timestamp "${ts}"`);
  }
  return parsed;
}

/**
 * Normalised progress along a leg at wall-clock time `now`:
 *   t = clamp((now - departed_at) / (eta - departed_at), 0, 1)
 *
 * Because timing is shared server truth, every client computes the same `t` and therefore
 * shows each unit in the same place with no per-frame networking. A degenerate leg where
 * `eta <= departed_at` collapses to a step: 0 before departure, 1 once departed.
 */
export function progressAt(leg: MovementLeg, now: number | string | Date): number {
  const departed = toMillis(leg.departed_at);
  const eta = toMillis(leg.eta);
  const nowMs = toMillis(now);
  const span = eta - departed;
  if (span <= 0) return nowMs >= departed ? 1 : 0;
  return clamp((nowMs - departed) / span, 0, 1);
}

// ————————————————————————————————————————————————————————————————————————
// Catmull-Rom curve (uniform), with arc-length reparameterisation
// ————————————————————————————————————————————————————————————————————————

/** Number of sub-samples per segment used to build the arc-length lookup table. */
const ARC_SAMPLES_PER_SEGMENT = 32;

/**
 * A Catmull-Rom curve through `points`. Non-closed; endpoint tangents use reflected phantom
 * points (`2*P0 - P1`), matching the conventional open-spline behaviour.
 *
 * - `getPoint(u)` / `getTangent(u)` use the raw curve parameter `u ∈ [0,1]` spread uniformly
 *   across segments (speed varies with segment length).
 * - `getPointAt(t)` / `getTangentAt(t)` use `t ∈ [0,1]` as a fraction of total arc length, so
 *   a unit advancing at a steady `t` moves at constant speed — the physically-correct choice
 *   for "where is the unit right now".
 */
export interface Curve {
  points: Vec3[];
  length: number;
  getPoint(u: number): Vec3;
  getTangent(u: number): Vec3;
  getPointAt(t: number): Vec3;
  getTangentAt(t: number): Vec3;
}

/** Uniform Catmull-Rom basis: point on the segment P1→P2 given neighbours P0, P3. */
function catmullPoint(P0: Vec3, P1: Vec3, P2: Vec3, P3: Vec3, u: number): Vec3 {
  const u2 = u * u;
  const u3 = u2 * u;
  // 0.5 * ( 2*P1 + (-P0+P2)u + (2P0-5P1+4P2-P3)u^2 + (-P0+3P1-3P2+P3)u^3 )
  const a = scale(P1, 2);
  const b = scale(sub(P2, P0), u);
  const c = scale(
    add(add(scale(P0, 2), scale(P1, -5)), add(scale(P2, 4), scale(P3, -1))),
    u2,
  );
  const d = scale(
    add(add(scale(P0, -1), scale(P1, 3)), add(scale(P2, -3), P3)),
    u3,
  );
  return scale(add(add(a, b), add(c, d)), 0.5);
}

/** Derivative of {@link catmullPoint} w.r.t. `u` (direction only; not arc-length scaled). */
function catmullTangent(P0: Vec3, P1: Vec3, P2: Vec3, P3: Vec3, u: number): Vec3 {
  const u2 = u * u;
  // 0.5 * ( (-P0+P2) + 2(2P0-5P1+4P2-P3)u + 3(-P0+3P1-3P2+P3)u^2 )
  const a = sub(P2, P0);
  const b = scale(
    add(add(scale(P0, 2), scale(P1, -5)), add(scale(P2, 4), scale(P3, -1))),
    2 * u,
  );
  const c = scale(
    add(add(scale(P0, -1), scale(P1, 3)), add(scale(P2, -3), P3)),
    3 * u2,
  );
  return scale(add(add(a, b), c), 0.5);
}

/** Build a Catmull-Rom curve through the given waypoints. */
export function createCatmullRom(rawPoints: Vec3[]): Curve {
  if (rawPoints.length === 0) {
    throw new Error('movement: cannot build a curve from an empty path');
  }
  const points = rawPoints.map(clone);
  const n = points.length;
  const segments = n - 1;

  // Map a raw parameter u ∈ [0,1] to (segment index i, local uu ∈ [0,1]).
  const locate = (u: number): { i: number; uu: number } => {
    if (segments <= 0) return { i: 0, uu: 0 };
    const p = clamp(u, 0, 1) * segments;
    let i = Math.floor(p);
    if (i >= segments) i = segments - 1; // u === 1 lands on the last segment's end
    return { i, uu: p - i };
  };

  // Phantom-reflected control points so open endpoints have sensible tangents.
  const control = (i: number) => {
    const P1 = points[i];
    const P2 = points[i + 1];
    const P0 = i - 1 >= 0 ? points[i - 1] : sub(scale(P1, 2), P2);
    const P3 = i + 2 <= n - 1 ? points[i + 2] : sub(scale(P2, 2), P1);
    return { P0, P1, P2, P3 };
  };

  const getPoint = (u: number): Vec3 => {
    if (n === 1) return clone(points[0]);
    const { i, uu } = locate(u);
    const { P0, P1, P2, P3 } = control(i);
    return catmullPoint(P0, P1, P2, P3, uu);
  };

  const getTangent = (u: number): Vec3 => {
    if (n === 1) return { x: 0, y: 0, z: 0 };
    const { i, uu } = locate(u);
    const { P0, P1, P2, P3 } = control(i);
    return normalize(catmullTangent(P0, P1, P2, P3, uu));
  };

  // Arc-length lookup table: cumulative distance at evenly-spaced raw-u samples.
  const divisions = Math.max(1, segments) * ARC_SAMPLES_PER_SEGMENT;
  const cumulative: number[] = new Array(divisions + 1);
  cumulative[0] = 0;
  let prev = getPoint(0);
  for (let k = 1; k <= divisions; k++) {
    const cur = getPoint(k / divisions);
    cumulative[k] = cumulative[k - 1] + length(sub(cur, prev));
    prev = cur;
  }
  const total = cumulative[divisions];

  // Map an arc-length fraction t ∈ [0,1] to the raw parameter u ∈ [0,1].
  const tToU = (t: number): number => {
    if (total === 0) return 0; // all waypoints coincident
    const target = clamp(t, 0, 1) * total;
    // Binary search for the sample interval containing `target`.
    let lo = 0;
    let hi = divisions;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const k = lo; // cumulative[k] >= target, cumulative[k-1] < target
    if (k === 0) return 0;
    const before = cumulative[k - 1];
    const after = cumulative[k];
    const segFrac = after === before ? 0 : (target - before) / (after - before);
    return (k - 1 + segFrac) / divisions;
  };

  return {
    points,
    length: total,
    getPoint,
    getTangent,
    getPointAt: (t: number) => getPoint(tToU(t)),
    getTangentAt: (t: number) => getTangent(tToU(t)),
  };
}

// ————————————————————————————————————————————————————————————————————————
// Public sampler
// ————————————————————————————————————————————————————————————————————————

/**
 * Position of a moving unit at normalised progress `t ∈ [0,1]` along its leg.
 *
 * `t` is the arc-length fraction (0 = departure waypoint, 1 = destination waypoint); it is
 * clamped, so out-of-range values pin to the endpoints. A single-waypoint path (a unit that
 * hasn't really moved) returns that waypoint for every `t`.
 *
 * Compute `t` from wall-clock time with {@link progressAt}, or use {@link sampleAt} to do
 * both at once.
 */
export function position(leg: MovementLeg, t: number): Vec3 {
  return createCatmullRom(leg.path).getPointAt(clamp(t, 0, 1));
}

/**
 * Heading (unit tangent) of a moving unit at normalised progress `t ∈ [0,1]`.
 *
 * Points in the direction of travel along the curve. A single-waypoint or zero-length path
 * has no direction and returns the zero vector — callers should treat that as "no heading".
 */
export function heading(leg: MovementLeg, t: number): Vec3 {
  return createCatmullRom(leg.path).getTangentAt(clamp(t, 0, 1));
}

/**
 * Full sample of a leg at wall-clock time `now`: progress `t`, `position`, and `heading`.
 *
 * The one call a renderer or the server needs per unit per frame/resolution. Builds the
 * curve once and shares it between the point and tangent lookups.
 */
export function sampleAt(leg: MovementLeg, now: number | string | Date): Sample {
  const t = progressAt(leg, now);
  const curve = createCatmullRom(leg.path);
  return {
    t,
    position: curve.getPointAt(t),
    heading: curve.getTangentAt(t),
  };
}
