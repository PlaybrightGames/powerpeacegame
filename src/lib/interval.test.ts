import { describe, it, expect } from 'vitest';
import { computeCountdown, intervalProgress, formatRemainingMs, resolveIntervalMs, DEFAULT_INTERVAL_MS, clockStalledBy } from './interval';

/**
 * First unit tests for the project — a teaching example.
 *
 * Pattern: pick a FIXED "now" and a target relative to it, so the test is
 * deterministic (never depends on the real wall clock). Each `it(...)` states
 * one behavior; `expect(...)` asserts the result. Run with `npm test`.
 */

const NOW = 1_700_000_000_000; // arbitrary fixed "now" in epoch ms

describe('computeCountdown', () => {
  it('formats a full 5-minute interval as 05:00', () => {
    const target = NOW + 5 * 60 * 1000;
    const c = computeCountdown(target, NOW);
    expect(c.label).toBe('05:00');
    expect(c.minutes).toBe(5);
    expect(c.seconds).toBe(0);
    expect(c.isExpired).toBe(false);
  });

  it('zero-pads minutes and seconds (90s → 01:30)', () => {
    const c = computeCountdown(NOW + 90 * 1000, NOW);
    expect(c.label).toBe('01:30');
  });

  it('zero-pads single-digit seconds (9s → 00:09)', () => {
    const c = computeCountdown(NOW + 9 * 1000, NOW);
    expect(c.label).toBe('00:09');
  });

  it('treats an exactly-elapsed interval as expired', () => {
    const c = computeCountdown(NOW, NOW);
    expect(c.label).toBe('00:00');
    expect(c.isExpired).toBe(true);
  });

  it('treats a past target as expired', () => {
    const c = computeCountdown(NOW - 10_000, NOW);
    expect(c.isExpired).toBe(true);
    expect(c.remainingMs).toBe(0);
  });

  it('accepts ISO date strings (as Supabase returns)', () => {
    const iso = new Date(NOW + 2 * 60 * 1000).toISOString();
    const c = computeCountdown(iso, NOW);
    expect(c.label).toBe('02:00');
  });

  it('returns expired for invalid / missing input instead of NaN', () => {
    expect(computeCountdown('not-a-date', NOW).label).toBe('00:00');
    expect(computeCountdown(null, NOW).isExpired).toBe(true);
    expect(computeCountdown(undefined, NOW).isExpired).toBe(true);
  });
});

describe('formatRemainingMs', () => {
  it('formats whole minutes (the frozen paused label)', () => {
    expect(formatRemainingMs(5 * 60 * 1000)).toBe('05:00');
    expect(formatRemainingMs(90 * 1000)).toBe('01:30');
  });

  it('zero-pads single-digit seconds', () => {
    expect(formatRemainingMs(9 * 1000)).toBe('00:09');
  });

  it('returns 00:00 for null/undefined/NaN/≤0', () => {
    expect(formatRemainingMs(null)).toBe('00:00');
    expect(formatRemainingMs(undefined)).toBe('00:00');
    expect(formatRemainingMs(NaN)).toBe('00:00');
    expect(formatRemainingMs(0)).toBe('00:00');
    expect(formatRemainingMs(-5000)).toBe('00:00');
  });
});

describe('intervalProgress', () => {
  const FIVE_MIN = 5 * 60 * 1000;

  it('is ~0 just after a tick (full time remaining)', () => {
    expect(intervalProgress(NOW + FIVE_MIN, NOW, FIVE_MIN)).toBeCloseTo(0, 5);
  });

  it('is 0.5 at the halfway point', () => {
    expect(intervalProgress(NOW + FIVE_MIN / 2, NOW, FIVE_MIN)).toBeCloseTo(0.5, 5);
  });

  it('clamps to 1 when the interval has elapsed', () => {
    expect(intervalProgress(NOW - 1000, NOW, FIVE_MIN)).toBe(1);
  });

  it('returns 1 for a non-positive interval length (guards divide-by-zero)', () => {
    expect(intervalProgress(NOW + FIVE_MIN, NOW, 0)).toBe(1);
    expect(intervalProgress(NOW + FIVE_MIN, NOW, -1000)).toBe(1);
  });

  it('clamps to 0 when more time remains than a full interval', () => {
    // e.g. next_interval_time set two intervals out — progress can't go negative.
    expect(intervalProgress(NOW + 2 * FIVE_MIN, NOW, FIVE_MIN)).toBe(0);
  });
});

describe('countdown wrap behavior (documented quirks)', () => {
  it('computeCountdown wraps minutes past 59 (no hours field)', () => {
    // 65 minutes out → minutes = 65 % 60 = 5. Fine for the game's short intervals;
    // pinned so a future change to support hours is a conscious one.
    const c = computeCountdown(NOW + 65 * 60 * 1000, NOW);
    expect(c.label).toBe('05:00');
    expect(c.remainingMs).toBe(65 * 60 * 1000);
  });

  it('formatRemainingMs wraps at exactly one hour to 00:00', () => {
    expect(formatRemainingMs(60 * 1000)).toBe('01:00');
    expect(formatRemainingMs(60 * 60 * 1000)).toBe('00:00');
  });
});

describe('resolveIntervalMs', () => {
  // Interval length is a host setting, editable mid-game, so this resolver stands
  // between the DB column and every consumer that divides by it (gauge fill, planet
  // rotation, travel ETAs). A bad value must degrade to the default, never to NaN or 0.
  it('returns the configured length when it is a usable number', () => {
    expect(resolveIntervalMs(300_000)).toBe(300_000);
  });

  it('falls back to the default when the setting is absent', () => {
    // A game_state row read before the column existed.
    expect(resolveIntervalMs(null)).toBe(DEFAULT_INTERVAL_MS);
    expect(resolveIntervalMs(undefined)).toBe(DEFAULT_INTERVAL_MS);
  });

  it('coerces a numeric string, which is how a bigint column can arrive', () => {
    expect(resolveIntervalMs('480000')).toBe(480_000);
  });

  it('rejects values that would break every derived readout', () => {
    // 0 and negatives would make progress infinite/inverted; NaN poisons silently.
    expect(resolveIntervalMs(0)).toBe(DEFAULT_INTERVAL_MS);
    expect(resolveIntervalMs(-1000)).toBe(DEFAULT_INTERVAL_MS);
    expect(resolveIntervalMs(Number.NaN)).toBe(DEFAULT_INTERVAL_MS);
    expect(resolveIntervalMs('not a number')).toBe(DEFAULT_INTERVAL_MS);
  });

  it('defaults to the 8 minutes the game ran on before the setting existed', () => {
    expect(DEFAULT_INTERVAL_MS).toBe(8 * 60 * 1000);
  });

  it('feeds intervalProgress so a host-shortened interval fills faster', () => {
    // Same 60s remaining, different configured lengths → different progress.
    const target = NOW + 60_000;
    const half = intervalProgress(target, NOW, resolveIntervalMs(120_000));
    const quarter = intervalProgress(target, NOW, resolveIntervalMs(240_000));
    expect(half).toBeCloseTo(0.5, 10);
    expect(quarter).toBeCloseTo(0.75, 10);
  });
});

describe('clockStalledBy', () => {
  // The clock only moves when a once-a-minute pg_cron heartbeat fires. If that job
  // dies, the countdown sits at 00:00 forever and looks identical to "about to tick".
  // These pin the difference so a dead clock is detectable during a live session.
  const TARGET = NOW;

  it('reports no stall while the interval is still running', () => {
    expect(clockStalledBy(TARGET, NOW - 60_000, true)).toBe(0);
  });

  it('tolerates a heartbeat that is merely late, not dead', () => {
    // 60s past target = one heartbeat's worth. Normal, not a stall.
    expect(clockStalledBy(TARGET, NOW + 60_000, true)).toBe(0);
  });

  it('reports a stall once the target is missed by more than the grace period', () => {
    expect(clockStalledBy(TARGET, NOW + 120_000, true)).toBe(120_000);
  });

  it('never reports a stall while the game is paused', () => {
    // A paused game is SUPPOSED to sit still — flagging it would cry wolf.
    expect(clockStalledBy(TARGET, NOW + 600_000, false)).toBe(0);
    expect(clockStalledBy(TARGET, NOW + 600_000, null)).toBe(0);
  });

  it('reports nothing for missing or unparseable targets rather than guessing', () => {
    expect(clockStalledBy(null, NOW, true)).toBe(0);
    expect(clockStalledBy(undefined, NOW, true)).toBe(0);
    expect(clockStalledBy('not a date', NOW, true)).toBe(0);
  });

  it('honours a custom grace period', () => {
    expect(clockStalledBy(TARGET, NOW + 20_000, true, 10_000)).toBe(20_000);
    expect(clockStalledBy(TARGET, NOW + 20_000, true, 30_000)).toBe(0);
  });
});
