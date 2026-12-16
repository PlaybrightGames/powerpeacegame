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

/**
 * A planet's angle (engine convention) at GAME time `t` — the interval counter with its fraction,
 * as `gameTime()` and the database's `game_time()` give it.
 *
 * The one way game time becomes an angle, shared by the board and the server's geometry
 * (`board_spin_angle`, migration B1, which is `sign · (t/10) · 2π`). Splitting `t` into its whole
 * interval and its fraction and adding them back is exact in floating point, so this equals the
 * SQL to the last bit apart from `sin`/`cos` (MILITARY_GEOMETRY.md §2, G3).
 */
export function spinAngleAt(t: number, direction: SpinDirection): number {
  const whole = Math.floor(t);
  return planetRotationAngle(whole, t - whole, direction);
}

/** The value for a three.js `rotation.y` that draws a planet at the engine's `angle`. */
export function toThreeRotationY(angle: number): number {
  return -angle;
}

/** The quarter-turns a structure can be placed at, in degrees, in step order. */
export const FACING_STEPS = [0, 90, 180, 270] as const;

/**
 * The next quarter-turn after `facing` — what the placement bar's rotate button steps to.
 *
 * Pure and total: anything that is not already a legal quarter-turn restarts the cycle at 90, so a
 * row written before the column existed still rotates sensibly on its first click.
 */
export function nextFacing(facing: number): number {
  const i = (FACING_STEPS as readonly number[]).indexOf(facing);
  return i === -1 ? 90 : FACING_STEPS[(i + 1) % FACING_STEPS.length];
}

/**
 * The value for a three.js `rotation.y` that draws a STRUCTURE at `facing` degrees.
 *
 * Applied inside the planet's rotating group, so it is planet-local: a facing of 90 means "a
 * quarter turn from however this planet's north happens to be pointing right now", and the piece
 * keeps that bearing relative to the ground as the planet spins.
 *
 * Shares the sign convention of {@link toThreeRotationY} — negated, so a growing angle reads as
 * the same direction of turn for a piece as it does for the planet under it.
 */
export function facingRotationY(facing: number): number {
  return toThreeRotationY((facing * Math.PI) / 180);
}

/** The game clock, as `planetAngleAt` needs it. */
export interface SpinClock {
  /** `game_state.interval` — the running interval count. */
  interval: number | null;
  /** When the current interval ends, epoch ms (`game_state.next_interval_time`). */
  nextIntervalTimeMs: number | null;
  intervalMs: number;
  /**
   * `game_state.is_active`. Anything but `true` stops the clock — null included, as the database's
   * `game_time()` reads it (`is_active is not true`).
   */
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
 *
 * Stopped means what the database's `game_time()` means by it, so the board and the server's
 * geometry agree (MILITARY_GEOMETRY.md C6): `is_active` anything but true (null included), and a
 * missing `paused_remaining_ms` counts as NOTHING left — the end of the interval. It used to count
 * as a whole interval left, which drew a paused planet 36° from where the server's rules had it.
 */
export function planetAngleAt(atMs: number, clock: SpinClock, direction: SpinDirection): number {
  const interval = clock.interval ?? 0;
  const len = clock.intervalMs > 0 ? clock.intervalMs : 1;
  if (clock.isActive !== true) {
    const remaining = clock.pausedRemainingMs ?? 0;
    return planetRotationAngle(interval, 1 - Math.min(len, Math.max(0, remaining)) / len, direction);
  }
  if (clock.nextIntervalTimeMs === null) return planetRotationAngle(interval, 0, direction);
  const intervalsIn = (atMs - (clock.nextIntervalTimeMs - len)) / len; // may exceed 1 for the future
  const turns = (interval + Math.max(0, intervalsIn)) / INTERVALS_PER_CYCLE;
  return (direction === 'clockwise' ? 1 : -1) * turns * Math.PI * 2;
}
