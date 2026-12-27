/**
 * The end-of-interval chime (founder, 2026-12-27): every signed-in player and the host hears a soft
 * two-note chime when an interval ends, and a fuller three-note one when that also ends a cycle. On by
 * default; each person can mute it, and the choice is remembered on their device.
 *
 * This module is the pure part: WHEN to chime and WHAT to play. The sound itself is `chimeSound.ts`.
 */

export type ChimeKind = 'interval' | 'cycle';

export interface ClockReading {
  cycle: number;
  interval: number;
}

/**
 * Should this change of the clock chime? Only when the interval counter moves FORWARD:
 *   * first reading (page just opened) → no — nothing ended while you watched;
 *   * the same interval (a pause, a resume, a pace change, any other game_state update) → no;
 *   * backwards (the host reset the clock) → no;
 *   * forward, and the cycle moved too → 'cycle'; forward otherwise → 'interval'.
 * The host advancing several intervals at once still chimes once.
 */
export function chimeFor(prev: ClockReading | null, next: ClockReading | null): ChimeKind | null {
  if (!prev || !next) return null;
  if (!Number.isFinite(prev.interval) || !Number.isFinite(next.interval)) return null;
  if (next.interval <= prev.interval) return null;
  return next.cycle > prev.cycle ? 'cycle' : 'interval';
}

export interface ChimeNote {
  /** Hz. */
  freq: number;
  /** Seconds after the chime starts. */
  at: number;
  /** Seconds the note rings for (it fades out over this time). */
  length: number;
}

/**
 * The notes: a gentle rising pair (E5 → A5) each interval; the same pair plus a high E6 at the end
 * of a cycle. Under a second, and quiet (see `CHIME_VOLUME`).
 */
export const CHIME_NOTES: Record<ChimeKind, readonly ChimeNote[]> = {
  interval: [
    { freq: 659.25, at: 0, length: 0.6 },
    { freq: 880.0, at: 0.16, length: 0.7 },
  ],
  cycle: [
    { freq: 659.25, at: 0, length: 0.6 },
    { freq: 880.0, at: 0.16, length: 0.6 },
    { freq: 1318.51, at: 0.32, length: 0.9 },
  ],
};

/** Peak gain of each note, 0–1. Soft on purpose: it is a cue, not an alarm. */
export const CHIME_VOLUME = 0.12;
