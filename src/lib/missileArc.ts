/**
 * missileArc.ts — the smooth, parabola-like arc a missile is DRAWN on (founder, round 3 — R3-4,
 * 2026-12-16): "I want the missiles and ICBM to look threatening when incoming, so the pointy part
 * needs to face down when its on its way down, and up only when its on its way up, with a smooth
 * turning transition at the peak. I want them to fly on a very smooth path, kinda like a parabola."
 *
 * The arc rides ON TOP of the straight line from the launch point to the impact (or meeting) point:
 *
 *     point(s) = from + (to − from)·s + up · 4·peak·s·(1 − s),   s = progress through the flight, 0..1
 *
 * so it leaves the launch point and lands on the target exactly (the extra height is 0 at both ends),
 * and is `peak` above the straight line half-way. The nose follows the arc's TANGENT, worked out
 * from the formula rather than from one frame to the next, so it turns smoothly and never jitters:
 * pitched up on the way up, level at the top, pitched down on the way down.
 *
 * Visual only — no rule reads a missile's height. Range, timing and where a missile is for
 * interception are all measured in world XZ along the straight ground track (`missileXZAt`, held to
 * the server's `missile_xz_at`), and that track is unchanged: the arc only lifts it.
 *
 * Pure: no three.js, no React.
 */

/** A world point or direction, [x, y, z] with +Y up. */
export type Vec3 = readonly [number, number, number];

/**
 * How high the arc rises, per world unit of ground covered: the peak is a quarter of the distance.
 * The arc then leaves the ground at 45° (tan θ = 4·peak / distance = 1) and comes down at 45° —
 * steep enough to read as a missile diving on its target, not a plane landing.
 */
export const MISSILE_ARC_PEAK_PER_DISTANCE = 0.25;

/**
 * The lowest peak, in world units: a missile fired at the next cell or two still visibly arcs over
 * whatever stands between (the tallest piece is about 3.2 units high).
 */
export const MISSILE_ARC_MIN_PEAK = 3;

/**
 * The highest peak, in world units: an ICBM fired across the board (~150 units wide) stays near the
 * planets instead of leaving the camera's view. Past 80 units of ground the dive gets shallower
 * than 45°, gently — about 28° at 150 units.
 */
export const MISSILE_ARC_MAX_PEAK = 20;

/** Progress clamped into 0..1. */
const clamp01 = (s: number): number => (Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0);

/** The ground distance between two points (XZ only — height does not count). */
export function groundDistance(from: Vec3, to: Vec3): number {
  return Math.hypot(to[0] - from[0], to[2] - from[2]);
}

/** The arc's peak above the straight line, for a flight covering `distance` world units of ground. */
export function arcPeak(distance: number): number {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  return Math.min(MISSILE_ARC_MAX_PEAK, Math.max(MISSILE_ARC_MIN_PEAK, d * MISSILE_ARC_PEAK_PER_DISTANCE));
}

/** The height added above the straight line at progress `s`: 4·peak·s·(1 − s) — 0 at both ends, `peak` half-way. */
export function arcLift(s: number, peak: number): number {
  const t = clamp01(s);
  return 4 * peak * t * (1 - t);
}

/** Where the missile is drawn at progress `s` (clamped to 0..1). */
export function arcPoint(from: Vec3, to: Vec3, s: number, peak: number): [number, number, number] {
  const t = clamp01(s);
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t + arcLift(t, peak),
    from[2] + (to[2] - from[2]) * t,
  ];
}

/**
 * The direction of travel at progress `s` — the arc's derivative with respect to `s`, not
 * normalised: (to − from) + up · 4·peak·(1 − 2s). Exact, so the nose turns smoothly over the top.
 */
export function arcTangent(from: Vec3, to: Vec3, s: number, peak: number): [number, number, number] {
  const t = clamp01(s);
  return [to[0] - from[0], to[1] - from[1] + 4 * peak * (1 - 2 * t), to[2] - from[2]];
}

/**
 * Which way the nose points for a direction of travel:
 *   - `pitch` — radians above the horizontal (positive climbing, 0 level, negative diving);
 *   - `yaw` — the heading round +Y, measured from +Z toward +X (three.js `rotation.y`), or null when
 *     the direction is straight up or down (no heading to face).
 */
export function noseAttitude(direction: Vec3): { pitch: number; yaw: number | null } {
  const ground = Math.hypot(direction[0], direction[2]);
  return {
    pitch: Math.atan2(direction[1], ground),
    yaw: ground > 0 ? Math.atan2(direction[0], direction[2]) : null,
  };
}

/**
 * The model's rotation, as Euler angles in three.js order 'YXZ', that turns a nose pointing along
 * +Y (how the missile art stands: `cruise_missile.glb` and `icbm.glb` are modelled upright, fins at
 * the bottom) to point along `direction`. Tip it forward by (90° − pitch) about X — +Y swings
 * toward +Z — then turn it to the heading about Y.
 */
export function noseRotation(direction: Vec3): { x: number; y: number } {
  const { pitch, yaw } = noseAttitude(direction);
  return { x: Math.PI / 2 - pitch, y: yaw ?? 0 };
}

/**
 * The arc from progress `s0` to the end, as `samples + 1` points — the dashed "path ahead". Every
 * sample is {@link arcPoint}, the very expression that places the missile, so the missile always
 * sits on its own line. Empty once it has arrived.
 */
export function arcPath(from: Vec3, to: Vec3, s0: number, peak: number, samples: number): [number, number, number][] {
  const start = clamp01(s0);
  if (start >= 1) return [];
  const n = Math.max(1, Math.floor(samples));
  const out: [number, number, number][] = [];
  for (let i = 0; i <= n; i += 1) out.push(arcPoint(from, to, start + (1 - start) * (i / n), peak));
  return out;
}
