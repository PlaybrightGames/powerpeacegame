import { describe, it, expect } from 'vitest';
import {
  effectiveBuildTime,
  formatIntervals,
  isStalled,
  orderProgress,
  orderRemaining,
  remainingLabel,
} from './buildTime';

describe('effectiveBuildTime (founder, 2026-12-24)', () => {
  it('halves for every tier above the piece’s required tier', () => {
    // The Bridge: Tier I, 2 intervals.
    expect(effectiveBuildTime(2, 1, 1)).toBe(2);
    expect(effectiveBuildTime(2, 2, 1)).toBe(1);
    expect(effectiveBuildTime(2, 3, 1)).toBe(0.5);
    expect(effectiveBuildTime(2, 4, 1)).toBe(0.25);
  });

  it('counts from the piece’s tier, not from Tier I', () => {
    expect(effectiveBuildTime(4, 3, 3)).toBe(4);
    expect(effectiveBuildTime(4, 4, 3)).toBe(2);
  });

  it('is never slower below the tier, and treats a missing time as instant', () => {
    expect(effectiveBuildTime(2, 1, 3)).toBe(2);
    expect(effectiveBuildTime(null, 4, 1)).toBe(0);
  });
});

describe('formatIntervals', () => {
  it('writes whole numbers with the right plural', () => {
    expect(formatIntervals(2)).toBe('2 intervals');
    expect(formatIntervals(1)).toBe('1 interval');
    expect(formatIntervals(0)).toBe('0 intervals');
  });

  it('writes a fraction under one as “1/2 interval”, in lowest terms', () => {
    expect(formatIntervals(0.5)).toBe('1/2 interval');
    expect(formatIntervals(0.25)).toBe('1/4 interval');
    expect(formatIntervals(0.125)).toBe('1/8 interval');
    expect(formatIntervals(0.75)).toBe('3/4 interval');
    expect(formatIntervals(3 / 16)).toBe('3/16 interval');
  });

  it('writes a mixed number past one', () => {
    expect(formatIntervals(1.5)).toBe('1 1/2 intervals');
    expect(formatIntervals(2.25)).toBe('2 1/4 intervals');
  });

  it('never shows a negative or a non-number', () => {
    expect(formatIntervals(-1)).toBe('0 intervals');
    expect(formatIntervals(Number.NaN)).toBe('0 intervals');
  });
});

describe('an order on the game clock', () => {
  const running = { build_intervals: 0.5, ready_at: 100.5, stalled_remaining: null };
  const stalled = { build_intervals: 2, ready_at: null, stalled_remaining: 0.75 };

  it('counts down against game time', () => {
    expect(orderRemaining(running, 100)).toBe(0.5);
    expect(orderRemaining(running, 100.25)).toBe(0.25);
    expect(orderRemaining(running, 101)).toBe(0);
    expect(orderProgress(running, 100.25)).toBe(0.5);
  });

  it('holds still while its factory is off', () => {
    expect(isStalled(stalled)).toBe(true);
    expect(isStalled(running)).toBe(false);
    expect(orderRemaining(stalled, 999)).toBe(0.75);
    expect(orderProgress(stalled, 999)).toBe(0.625);
  });

  it('an instant build is complete', () => {
    expect(orderProgress({ build_intervals: 0, ready_at: 5, stalled_remaining: null }, 4)).toBe(1);
  });
});

describe('remainingLabel', () => {
  it('rounds up to the next quarter, never promising sooner than the server', () => {
    expect(remainingLabel(1.3)).toBe('1 1/2 intervals');
    expect(remainingLabel(2)).toBe('2 intervals');
    expect(remainingLabel(0.5)).toBe('1/2 interval');
    expect(remainingLabel(0.26)).toBe('1/2 interval');
  });

  it('says “under 1/4 interval”, then “finishing”', () => {
    expect(remainingLabel(0.1)).toBe('under 1/4 interval');
    expect(remainingLabel(0)).toBe('finishing');
  });
});
