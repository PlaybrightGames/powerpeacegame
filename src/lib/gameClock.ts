/**
 * gameClock.ts — what time it is IN THE GAME.
 *
 * The game is counted in intervals, not in minutes of the day. Everything it does by itself —
 * the economy, construction, strikes — happens on the interval counter and therefore stops dead
 * when the counter stops. Journeys used to be the exception: they carried a wall-clock arrival
 * time, so they kept arriving through a pause, ignored a mid-game change of interval length, and
 * completed in a batch after any downtime. They are now measured the same way as everything else
 * (founder, 2026-11-29: "lets do it properly, put them on game time").
 *
 * {@link gameTime} is the mirror of the database's `game_time()`: the interval counter as a
 * fraction, where 12.25 means a quarter of the way through interval 12. While the game is paused
 * it is frozen at the moment the pause caught, because `paused_remaining_ms` was captured then —
 * which is the whole reason a paused board holds still without any special handling.
 *
 * Pure: no React, no three.js. `wallNowMs` is injected so it is testable and so a render loop can
 * pass the timestamp it already has.
 */

/** The clock fields this needs, as the board already carries them. */
export interface GameClock {
  /** The interval counter; null before game state has loaded. */
  interval: number | null;
  /** When the current interval ends, ISO. */
  nextIntervalTime: string | null;
  /** Host-configured interval length in ms, already resolved to a usable number. */
  intervalMs: number;
  /**
   * `game_state.is_active`. For the clock, anything but `true` means STOPPED — null included,
   * exactly as `game_time()` reads it (`is_active is not true`).
   */
  isActive: boolean | null;
  /** Ms left in the interval, captured at the pause; null while running. */
  pausedRemainingMs: number | null;
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

/**
 * How far through the current interval the game is, 0…1.
 *
 * Clamped at 1 rather than running on: if the server's tick is late the game waits at the interval
 * boundary, which is exactly what the planets already do (`planetAngleAt`), so the board never
 * draws past a state the rules have not reached.
 *
 * Stopped whenever `isActive` is not `true` — a null `is_active` is a stopped clock to the
 * database, and a moving one here used to put the board's pieces somewhere the server's geometry
 * did not (MILITARY_GEOMETRY.md C6).
 */
export function intervalFraction(clock: GameClock, wallNowMs: number = Date.now()): number {
  const length = clock.intervalMs;
  if (!(length > 0)) return 0;
  if (clock.isActive !== true) {
    // Paused: the fraction is whatever was left when it stopped, however long ago that was.
    return 1 - clamp01((clock.pausedRemainingMs ?? 0) / length);
  }
  const next = clock.nextIntervalTime ? Date.parse(clock.nextIntervalTime) : NaN;
  if (!Number.isFinite(next)) return 0;
  return 1 - clamp01((next - wallNowMs) / length);
}

/**
 * The game's time as a fractional interval — the one clock journeys are measured against.
 *
 * Mirrors `public.game_time()` in the database, so the board and the arrival sweep agree about
 * whether a journey has finished. No interval yet (nothing loaded, or a null counter) is 0, which
 * is what the database answers too: its sum is null and `coalesce(…, 0)` takes over.
 */
export function gameTime(clock: GameClock, wallNowMs: number = Date.now()): number {
  if (clock.interval === null) return 0;
  return clock.interval + intervalFraction(clock, wallNowMs);
}

/**
 * True when the game is paused, and so nothing may be changed.
 *
 * Only an explicit `false`: a clock that has not loaded yet (`null`) does not lock the screens.
 * The CLOCK treats null as stopped (`intervalFraction`), because that is what the server's
 * geometry does with it; this is the separate question of what the player may press.
 */
export function isPaused(clock: { isActive: boolean | null }): boolean {
  return clock.isActive === false;
}

/** The interval a journey arriving at `arrivesInterval` lands in, as players count intervals. */
export function arrivalIntervalLabel(arrivesInterval: number | null | undefined): string {
  if (arrivesInterval === null || arrivesInterval === undefined || !Number.isFinite(arrivesInterval)) {
    return '—';
  }
  return `interval ${Math.max(0, Math.ceil(arrivesInterval))}`;
}

/** How long a trip takes, in words: "2 intervals", "1 interval", "under an interval". */
export function formatIntervals(intervals: number | null | undefined): string {
  if (intervals === null || intervals === undefined || !Number.isFinite(intervals) || intervals < 0) {
    return '—';
  }
  if (intervals === 0) return 'no time';
  if (intervals < 1) return 'under an interval';
  const whole = Math.round(intervals * 10) / 10;
  return `${whole} ${whole === 1 ? 'interval' : 'intervals'}`;
}

/** What the player is told when they try to act on a paused board. */
export const PAUSED_NOTICE =
  'The game is paused. You can look at everything, but nothing can be changed until the host resumes it.';
