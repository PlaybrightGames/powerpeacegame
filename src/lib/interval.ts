/**
 * Pure helpers for the interval clock.
 *
 * The game runs on server-driven intervals: `game_state.next_interval_time` is a
 * timestamp for when the current interval ends. The UI counts down to it every
 * second. Keeping this math in a pure function (no React, no `Date.now()` inside)
 * makes it trivially unit-testable and reusable by both the existing dashboards
 * and the 3D scene (which drives planet rotation from the same value).
 *
 * Interval LENGTH is a per-game host setting (`game_state.interval_length_ms`),
 * editable mid-game — never a constant. Anything needing the length resolves it
 * through `resolveIntervalMs()` so there is exactly one fallback rule.
 */

/**
 * Fallback interval length, used only when `game_state.interval_length_ms` is
 * missing or unusable — e.g. a state row read before the setting existed.
 * 8 minutes preserves the cadence the game ran on before it became configurable.
 */
export const DEFAULT_INTERVAL_MS = 480_000;

/**
 * Resolve the configured interval length to a usable number of milliseconds.
 *
 * Guards every way the value can arrive broken (null, undefined, NaN, zero,
 * negative, or a numeric string from the wire), because a bad length silently
 * corrupts every derived readout — progress bars, planet rotation, and ETAs all
 * divide by it.
 */
export function resolveIntervalMs(
  intervalLengthMs: number | string | null | undefined,
): number {
  if (intervalLengthMs === null || intervalLengthMs === undefined) return DEFAULT_INTERVAL_MS;
  const ms = typeof intervalLengthMs === 'number' ? intervalLengthMs : Number(intervalLengthMs);
  if (!Number.isFinite(ms) || ms <= 0) return DEFAULT_INTERVAL_MS;
  return ms;
}

export interface Countdown {
  /** Milliseconds remaining until the next interval (0 if already elapsed). */
  remainingMs: number;
  /** Whole minutes remaining, capped at 59 (the game interval is 5 min). */
  minutes: number;
  /** Whole seconds remaining within the current minute (0–59). */
  seconds: number;
  /** Zero-padded "MM:SS" label, e.g. "04:07". "00:00" when elapsed/invalid. */
  label: string;
  /** True when the interval has elapsed, or the target time is unparseable. */
  isExpired: boolean;
}

const EXPIRED: Countdown = {
  remainingMs: 0,
  minutes: 0,
  seconds: 0,
  label: '00:00',
  isExpired: true,
};

const pad = (n: number): string => n.toString().padStart(2, '0');

/**
 * Format a raw millisecond remainder as a zero-padded "MM:SS" label.
 *
 * Used for the *frozen* countdown shown while the game is paused: the server
 * stores `game_state.paused_remaining_ms` at pause time, and clients display it
 * statically (no ticking) until resume. Returns "00:00" for null/invalid/≤0.
 */
export function formatRemainingMs(
  remainingMs: number | null | undefined,
): string {
  if (remainingMs === null || remainingMs === undefined) return '00:00';
  if (Number.isNaN(remainingMs) || remainingMs <= 0) return '00:00';
  const minutes = Math.floor(remainingMs / 1000 / 60) % 60;
  const seconds = Math.floor(remainingMs / 1000) % 60;
  return `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Compute the countdown from a target interval time to `nowMs`.
 *
 * `nowMs` is passed in (rather than read from `Date.now()` internally) so tests
 * are deterministic and callers can drive it from a single clock source.
 *
 * @param nextIntervalTime  ISO string / epoch ms / Date for the interval end.
 * @param nowMs             Current time in epoch milliseconds (e.g. `Date.now()`).
 */
export function computeCountdown(
  nextIntervalTime: string | number | Date | null | undefined,
  nowMs: number,
): Countdown {
  if (nextIntervalTime === null || nextIntervalTime === undefined) return EXPIRED;

  const target = new Date(nextIntervalTime).getTime();
  if (Number.isNaN(target)) return EXPIRED;

  const remainingMs = target - nowMs;
  if (remainingMs <= 0) return EXPIRED;

  const minutes = Math.floor(remainingMs / 1000 / 60) % 60;
  const seconds = Math.floor(remainingMs / 1000) % 60;

  return {
    remainingMs,
    minutes,
    seconds,
    label: formatRemainingMs(remainingMs),
    isExpired: false,
  };
}

/**
 * How late the clock is, if at all.
 *
 * The game advances only when a once-a-minute pg_cron heartbeat fires. If that job
 * is disabled, deleted, or erroring, nothing advances and the countdown simply sits
 * at "00:00" — indistinguishable, to a player, from a normal moment just before a
 * tick. That ambiguity is dangerous during a live session: the host needs to know the
 * clock has stopped, not guess.
 *
 * `graceMs` defaults to 90s: one full heartbeat (60s) plus slack, so a beat that runs
 * a little late never reads as a stall.
 *
 * Only meaningful while the game is ACTIVE — a paused game is supposed to sit still.
 */
export function clockStalledBy(
  nextIntervalTime: string | number | Date | null | undefined,
  nowMs: number,
  isActive: boolean | null | undefined,
  graceMs: number = 90_000,
): number {
  if (isActive !== true) return 0;
  if (nextIntervalTime === null || nextIntervalTime === undefined) return 0;
  const target = new Date(nextIntervalTime).getTime();
  if (Number.isNaN(target)) return 0;
  const lateBy = nowMs - target;
  return lateBy > graceMs ? lateBy : 0;
}

/**
 * Fraction (0→1) of the way through the current interval — 0 just after a tick,
 * approaching 1 as the next tick nears. Handy for driving smooth planet rotation
 * between ticks in the 3D view. Returns 1 when elapsed/invalid.
 *
 * @param intervalLengthMs  Full interval length in ms, from `resolveIntervalMs()`.
 */
export function intervalProgress(
  nextIntervalTime: string | number | Date | null | undefined,
  nowMs: number,
  intervalLengthMs: number,
): number {
  if (intervalLengthMs <= 0) return 1;
  const { remainingMs, isExpired } = computeCountdown(nextIntervalTime, nowMs);
  if (isExpired) return 1;
  const elapsed = intervalLengthMs - remainingMs;
  return Math.min(1, Math.max(0, elapsed / intervalLengthMs));
}
