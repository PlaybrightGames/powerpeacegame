import { describe, it, expect } from 'vitest';
import { progressAt, travelDurationMs, locateOnPath, locateAtTime } from './travel';

const INTERVAL_MS = 8 * 60 * 1000; // the live 8-minute interval
const AVG_SPEED = 15; // sensible average unit speed (points / interval)

describe('progressAt (pro-rated, continuous)', () => {
  it('is speed × the fraction of the interval elapsed', () => {
    expect(progressAt(INTERVAL_MS, AVG_SPEED, INTERVAL_MS)).toBe(15); // a full interval → full speed
    expect(progressAt(INTERVAL_MS / 2, AVG_SPEED, INTERVAL_MS)).toBe(7.5); // half an interval
    // 1 minute of an 8-min interval at speed 15 → 15/8 = 1.875 points (the founder's number)
    expect(progressAt(60 * 1000, AVG_SPEED, INTERVAL_MS)).toBeCloseTo(1.875, 10);
  });

  it('accrues nothing before departure (no idle time-banking)', () => {
    expect(progressAt(0, AVG_SPEED, INTERVAL_MS)).toBe(0);
    expect(progressAt(-5000, AVG_SPEED, INTERVAL_MS)).toBe(0);
  });

  it('throws on non-positive speed or interval', () => {
    expect(() => progressAt(1000, 0, INTERVAL_MS)).toThrow();
    expect(() => progressAt(1000, AVG_SPEED, 0)).toThrow();
  });
});

describe('travelDurationMs', () => {
  it('is (totalCost / speed) intervals of wall-clock', () => {
    // 30 cost at speed 15 → 2 intervals → 16 minutes
    expect(travelDurationMs(30, 15, INTERVAL_MS)).toBe(2 * INTERVAL_MS);
    // fractional: 3 cost at speed 2 → 1.5 intervals (continuous, not rounded up)
    expect(travelDurationMs(3, 2, INTERVAL_MS)).toBe(1.5 * INTERVAL_MS);
  });

  it('is 0 for a zero-cost route', () => {
    expect(travelDurationMs(0, 15, INTERVAL_MS)).toBe(0);
  });
});

describe('locateOnPath (continuous position by cost)', () => {
  const cum = [0, 1, 2, 3]; // 3 flat steps

  it('sits exactly on a cell at a cell boundary', () => {
    expect(locateOnPath(cum, 0)).toEqual({ index: 0, fraction: 0, arrived: false });
    expect(locateOnPath(cum, 2)).toEqual({ index: 2, fraction: 0, arrived: false });
  });

  it('interpolates part-way along a segment', () => {
    expect(locateOnPath(cum, 0.5)).toEqual({ index: 0, fraction: 0.5, arrived: false });
    expect(locateOnPath(cum, 1.25)).toEqual({ index: 1, fraction: 0.25, arrived: false });
  });

  it('pins to the start before departure and the destination on arrival', () => {
    expect(locateOnPath(cum, -1)).toEqual({ index: 0, fraction: 0, arrived: false });
    expect(locateOnPath(cum, 3)).toEqual({ index: 3, fraction: 0, arrived: true });
    expect(locateOnPath(cum, 99)).toEqual({ index: 3, fraction: 0, arrived: true });
  });

  it('spends longer (moves slower) on an expensive segment', () => {
    // step 1→2 costs 2 (a climb): cumulative [0, 1, 3]. At progress 2 the unit is only HALF-way
    // across that segment, though it has covered more cost than the first (flat) step.
    const climb = [0, 1, 3];
    expect(locateOnPath(climb, 2)).toEqual({ index: 1, fraction: 0.5, arrived: false });
  });

  it('treats a single-cell route as already arrived', () => {
    expect(locateOnPath([0], 0)).toEqual({ index: 0, fraction: 0, arrived: true });
  });
});

describe('locateAtTime', () => {
  it('combines pro-rated progress with position', () => {
    const cum = [0, 15, 30]; // two 15-cost legs (e.g. long flat runs)
    // after one full interval at speed 15, progress = 15 → exactly on cell 1
    expect(locateAtTime(cum, INTERVAL_MS, 15, INTERVAL_MS)).toEqual({
      index: 1,
      fraction: 0,
      arrived: false,
    });
    // after half an interval, progress = 7.5 → half-way to cell 1
    expect(locateAtTime(cum, INTERVAL_MS / 2, 15, INTERVAL_MS)).toEqual({
      index: 0,
      fraction: 0.5,
      arrived: false,
    });
  });
});
