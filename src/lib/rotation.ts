/**
 * Planet spin, driven by the interval clock.
 *
 * THE RULE: every planet makes exactly ONE full turn per game cycle (10 intervals), in the
 * direction the host set for it (`planets.spin_direction`). The rate is game truth, not a visual
 * knob — the rim a cross-planet route launches from depends on it — so nothing lets a viewer
 * speed it up.
 *
 * Whole intervals come from the running `game_state.interval` (it is never reset per cycle);
 * `progress` (0→1 within the current interval) interpolates between server ticks, so the planet
 * moves continuously and never jumps back when progress resets at a tick. Because a cycle is a
 * whole turn, every planet is back at its starting orientation at each cycle boundary.
 *
 * ANGLE CONVENTION — one definition, shared by the engine and the renderer. The angle is the one
 * `boardGeometry.rotateXZ` takes, which turns +X toward +Z: seen from above, CLOCKWISE. three.js's
 * `rotation.y` turns the other way (+X toward −Z), so the renderer must go through
 * {@link toThreeRotationY}. Writing `rotation.y = angle` directly draws each planet turned the
 * mirror way from where the rules think its cells are.
 *
 * Pure: no React, no three, no `Date.now()`.
 */

const TAU = Math.PI * 2;

/** Intervals per game cycle — `interval_update()` runs `cycle_update()` when interval % 10 = 0. */
export const INTERVALS_PER_CYCLE = 10;

/** Which way a planet turns, seen from above. Stored on `planets.spin_direction`. */
export type SpinDirection = 'clockwise' | 'counterclockwise';

/** A planet the host has not set — the direction the board has always drawn. */
export const DEFAULT_SPIN_DIRECTION: SpinDirection = 'counterclockwise';

/** Read a stored direction, tolerating a row that predates the column or holds anything else. */
export function resolveSpinDirection(value: unknown): SpinDirection {
  return value === 'clockwise' || value === 'counterclockwise' ? value : DEFAULT_SPIN_DIRECTION;
}

/**
 * A planet's rotation angle in radians, in the engine convention above.
 *
 * @param interval  `game_state.interval` — the running interval count.
 * @param progress  Fraction 0→1 through the current interval.
 * @param direction Which way this planet turns.
 */
export function planetRotationAngle(
  interval: number,
  progress: number,
  direction: SpinDirection,
): number {
  const p = Math.min(1, Math.max(0, progress));
  const turns = (interval + p) / INTERVALS_PER_CYCLE;
  return (direction === 'clockwise' ? 1 : -1) * turns * TAU;
}

/** The value for a three.js `rotation.y` that draws a planet at the engine's `angle`. */
export function toThreeRotationY(angle: number): number {
  return -angle;
}

/** The game clock, as `planetAngleAt` needs it. */
export interface SpinClock {
  /** `game_state.interval` — the running interval count. */
  interval: number | null;
  /** When the current interval ends, epoch ms (`game_state.next_interval_time`). */
  nextIntervalTimeMs: number | null;
  intervalMs: number;
  /** `game_state.is_active`; false = paused. */
  isActive: boolean | null;
  /** Ms left in the interval, captured at pause (`game_state.paused_remaining_ms`). */
  pausedRemainingMs?: number | null;
}

/**
 * A planet's angle (engine convention) at wall-clock `atMs` — now, or in the FUTURE.
 *
 * The cross-planet router needs the second: a flight lands where the destination planet WILL be,
 * so it asks for the angle at arrival time. Inside the running interval this is exactly what the
 * board draws; past the interval's end it keeps turning at the same rate, which is where the next
 * tick will put it. Paused, the planets hold still — at the angle they were paused at, which is
 * also what a freshly loaded board should show (it used to draw a paused game at angle 0).
 */
export function planetAngleAt(atMs: number, clock: SpinClock, direction: SpinDirection): number {
  const interval = clock.interval ?? 0;
  const len = clock.intervalMs > 0 ? clock.intervalMs : 1;
  if (clock.isActive === false) {
    const remaining = clock.pausedRemainingMs ?? len;
    return planetRotationAngle(interval, 1 - Math.min(len, Math.max(0, remaining)) / len, direction);
  }
  if (clock.nextIntervalTimeMs === null) return planetRotationAngle(interval, 0, direction);
  const intervalsIn = (atMs - (clock.nextIntervalTimeMs - len)) / len; // may exceed 1 for the future
  const turns = (interval + Math.max(0, intervalsIn)) / INTERVALS_PER_CYCLE;
  return (direction === 'clockwise' ? 1 : -1) * turns * Math.PI * 2;
}
