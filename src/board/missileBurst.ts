/**
 * missileBurst.ts — the red burst the instant a missile touches what it was fired at (founder,
 * 2026-12-16: "i also want red the instant the two pieces touch to make it dramatic" — both a strike
 * landing on its target and an interceptor meeting its strike).
 *
 * The hit flash (`hitFlash.ts`) waits for the server's `board_hits` row, a beat or more after the
 * touch. The burst does not wait: the board already knows the exact game moment and spot — a strike
 * lands at `impact_interval`, an interceptor meets its strike at `meet_interval` — so the missile
 * itself turns into a red burst on the frame it arrives. Only a missile this device SAW in flight
 * bursts: opening the board after the fact shows nothing stale.
 *
 * The look over time is here, pure, so it is tested; `MissilesInFlight` draws it.
 */
import { CELL_SCALE } from '../lib/planetPresets';

/** How long a burst lasts, this device's clock (ms). */
export const BURST_MS = 1200;
/** The red of a burst: the hit flash's red, so the two read as one event. */
export { HIT_RED as BURST_RED } from './hitFlash';
/** How wide a burst grows, in world units, at its biggest (tuned at a 1.5 cell; scales with the cell). */
export const BURST_RADIUS = 2.4 * CELL_SCALE;

/** What a burst looks like `elapsedMs` after the touch, or null once it is over (or not begun). */
export function burstLook(
  elapsedMs: number,
  reducedMotion: boolean,
  durationMs: number = BURST_MS,
): { radius: number; opacity: number } | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs >= durationMs) return null;
  const s = elapsedMs / durationMs;
  // Fades out over the whole burst. Reduced motion: no growing — a steady glow that fades (one
  // flash, well inside WCAG 2.3.1's three a second either way).
  const opacity = 0.9 * (1 - s);
  if (reducedMotion) return { radius: BURST_RADIUS * 0.6, opacity };
  // Grows fast, then settles (ease-out), from a third of its size.
  const grow = 1 - (1 - s) * (1 - s);
  return { radius: BURST_RADIUS * (0.35 + 0.65 * grow), opacity };
}

/**
 * Whether a missile should burst NOW: it has just arrived, this device saw it in flight before, and
 * it has not burst already. `arrived` is `missileArcAt(...).arrived` (or, for a strike, met by its
 * interceptor — the interceptor bursts there instead, so the strike just vanishes).
 */
export function shouldBurst(state: { seenFlying: boolean; burstAt: number | null }, arrived: boolean): boolean {
  return arrived && state.seenFlying && state.burstAt === null;
}
