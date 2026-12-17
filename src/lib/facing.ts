/**
 * facing.ts — which way a piece points, and how the board turns it there.
 *
 * Founder, 2026-12-16: "we should be facing a piece to what it is shooting at, like troops should
 * have the guns pointed in the direction of their target or wherever they are moving."
 *
 * THE CONVENTION (one, shared with the server — migration 20261216211000_face_target):
 *   A piece at facing F (whole degrees, planet-local) is drawn with three.js
 *   `rotation.y = facingRotationY(F) = -F·π/180` (./rotation.ts). Its model's forward axis (+Z)
 *   then points along the planet-local direction (−sin F, cos F). So facing a direction (dx, dz)
 *   is F = atan2(−dx, dz) in degrees — {@link facingFromDirection}, the server's `board_facing_deg`.
 *   That is the same turn `MovingPiece` already gave a travelling unit (`rotation.y = atan2(dx, dz)`),
 *   so a unit that stops keeps the heading it was drawn driving at.
 *
 * Structures store a quarter turn (0/90/180/270, chosen at placement). Units store any whole degree
 * 0..359: set by the server when they arrive (the step they came in by) and when they fire (toward
 * the target). `facing.parity.test.ts` holds this file and the SQL to the same integer.
 *
 * Pure: no React, no three.js.
 */

const TAU = Math.PI * 2;

/** Below this, two points are the same point: there is no direction to face. Same as the SQL. */
const NO_DIRECTION = 1e-9;

/**
 * The facing, in whole degrees 0..359, that points a piece along `(dx, dz)` in its own frame.
 * Null when there is no direction (the two points coincide).
 *
 * Rounded the way `Math.round` rounds (the server uses `board_js_round`), and computed with the
 * same operations in the same order as the SQL — `(atan2 · 180) / π` — so both land on one integer.
 */
export function facingFromDirection(dx: number, dz: number): number | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return null;
  if (Math.abs(dx) < NO_DIRECTION && Math.abs(dz) < NO_DIRECTION) return null;
  const deg = Math.round((Math.atan2(-dx, dz) * 180) / Math.PI);
  return ((deg % 360) + 360) % 360;
}

/**
 * The facing in a spinning frame of a WORLD direction: undo the planet's spin first
 * (`boardGeometry.worldToPlanetLocal` rotates by −angle), then {@link facingFromDirection}.
 * `angle` is the frame's engine-convention spin (`spinAngleAt`); open space is 0. The server's
 * `board_world_facing`.
 */
export function worldFacing(dx: number, dz: number, angle: number): number | null {
  const c = Math.cos(-angle);
  const s = Math.sin(-angle);
  return facingFromDirection(dx * c - dz * s, dx * s + dz * c);
}

/**
 * A unit's stored facing, read defensively: a whole degree 0..359, or 0 for anything else (a row
 * read before the column existed, a numeric arriving as a string, junk). Structures keep the
 * stricter quarter-turn reader (`livePieces.facingOf`).
 */
export function unitFacingOf(value: number | string | null | undefined): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 360 ? n : 0;
}

/** How fast a drawn piece turns to a new facing: half a turn in a third of a second. */
export const TURN_RATE_RAD_PER_S = 3 * Math.PI;

/**
 * One frame of a turn: from yaw `current` toward yaw `target` (radians, three.js `rotation.y`), by
 * at most `maxStep`, the SHORT way round. Arriving lands on the target's angle (to within a whole
 * turn — it is the same drawn pose); `maxStep` of Infinity (reduced motion) snaps. The result stays
 * within half a turn of `current`, never the long way round.
 */
export function turnToward(current: number, target: number, maxStep: number): number {
  if (!Number.isFinite(current)) return target;
  let diff = (target - current) % TAU;
  if (diff > Math.PI) diff -= TAU;
  else if (diff < -Math.PI) diff += TAU;
  if (Math.abs(diff) <= maxStep) return current + diff;
  return current + Math.sign(diff) * maxStep;
}
