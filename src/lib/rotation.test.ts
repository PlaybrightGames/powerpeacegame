import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SPIN_DIRECTION,
  FACING_STEPS,
  facingRotationY,
  nextFacing,
  INTERVALS_PER_CYCLE,
  planetAngleAt,
  spinAngleAt,
  planetRotationAngle,
  resolveSpinDirection,
  toThreeRotationY,
} from './rotation';

const TAU = Math.PI * 2;

describe('planetRotationAngle', () => {
  it('makes exactly one full turn per cycle (10 intervals)', () => {
    expect(INTERVALS_PER_CYCLE).toBe(10);
    const start = planetRotationAngle(0, 0, 'clockwise');
    expect(planetRotationAngle(10, 0, 'clockwise') - start).toBeCloseTo(TAU);
  });

  it('turns a tenth of the way per interval', () => {
    expect(planetRotationAngle(1, 0, 'clockwise')).toBeCloseTo(TAU / 10);
    expect(planetRotationAngle(0, 0.5, 'clockwise')).toBeCloseTo(TAU / 20);
  });

  it('is back at its starting orientation at every cycle boundary', () => {
    for (const interval of [10, 20, 70]) {
      const a = planetRotationAngle(interval, 0, 'counterclockwise');
      expect(Math.cos(a)).toBeCloseTo(1);
      expect(Math.sin(a)).toBeCloseTo(0);
    }
  });

  it('counterclockwise is the exact mirror of clockwise', () => {
    expect(planetRotationAngle(3, 0.4, 'counterclockwise')).toBeCloseTo(-planetRotationAngle(3, 0.4, 'clockwise'));
  });

  it('keeps moving the same way across a tick — no jump back when progress resets', () => {
    expect(planetRotationAngle(4, 0, 'clockwise')).toBeGreaterThanOrEqual(planetRotationAngle(3, 0.999, 'clockwise'));
    expect(planetRotationAngle(4, 0, 'counterclockwise')).toBeLessThanOrEqual(planetRotationAngle(3, 0.999, 'counterclockwise'));
  });

  it('clamps out-of-range progress to [0,1]', () => {
    expect(planetRotationAngle(0, -0.5, 'clockwise')).toBe(0);
    expect(planetRotationAngle(0, 1.5, 'clockwise')).toBeCloseTo(TAU / 10);
  });
});

describe('resolveSpinDirection', () => {
  it('passes a stored direction through', () => {
    expect(resolveSpinDirection('clockwise')).toBe('clockwise');
    expect(resolveSpinDirection('counterclockwise')).toBe('counterclockwise');
  });

  it('falls back for a row that predates the column, or anything malformed', () => {
    for (const bad of [undefined, null, '', 'sideways', 1]) expect(resolveSpinDirection(bad)).toBe(DEFAULT_SPIN_DIRECTION);
  });

  it('defaults to counterclockwise, the direction the board always drew', () => {
    expect(DEFAULT_SPIN_DIRECTION).toBe('counterclockwise');
  });
});

describe('toThreeRotationY', () => {
  it('flips the sign: three.js turns the opposite way to the engine', () => {
    expect(toThreeRotationY(0.7)).toBe(-0.7);
  });
});

describe('planetAngleAt — now, the future, and paused', () => {
  const next = Date.parse('2026-09-11T20:01:00Z');
  const clock = { interval: 5, nextIntervalTimeMs: next, intervalMs: 60_000, isActive: true };

  it('matches the board’s angle inside the running interval', () => {
    expect(planetAngleAt(next - 30_000, clock, 'clockwise')).toBeCloseTo(planetRotationAngle(5, 0.5, 'clockwise'));
  });

  it('keeps turning at the same rate into the future — where a flight will find the planet', () => {
    const inTwoIntervals = planetAngleAt(next + 60_000, clock, 'counterclockwise');
    expect(inTwoIntervals).toBeCloseTo(planetRotationAngle(7, 0, 'counterclockwise'));
  });

  it('holds still while paused, at the angle it was paused at', () => {
    const paused = { ...clock, isActive: false, pausedRemainingMs: 15_000 };
    const a = planetAngleAt(next, paused, 'clockwise');
    expect(a).toBeCloseTo(planetRotationAngle(5, 0.75, 'clockwise'));
    expect(planetAngleAt(next + 999_999, paused, 'clockwise')).toBe(a);
  });

  // MILITARY_GEOMETRY.md C6 — the same clock as gameTime() and the server's game_time().
  it('reads a pause with no remaining time recorded as the end of the interval (not 36° back)', () => {
    const paused = { ...clock, isActive: false, pausedRemainingMs: null };
    expect(planetAngleAt(next, paused, 'clockwise')).toBe(planetRotationAngle(5, 1, 'clockwise'));
  });

  it('treats a null is_active as stopped, as game_time() does', () => {
    const unknown = { ...clock, isActive: null, pausedRemainingMs: 15_000 };
    const a = planetAngleAt(next - 50_000, unknown, 'counterclockwise');
    expect(a).toBe(planetRotationAngle(5, 0.75, 'counterclockwise'));
    expect(planetAngleAt(next + 999_999, unknown, 'counterclockwise')).toBe(a);
  });

  it('agrees with spinAngleAt at the game time gameTime() gives for the same paused clock', () => {
    const paused = { ...clock, isActive: false, pausedRemainingMs: 15_000 };
    expect(planetAngleAt(next, paused, 'clockwise')).toBe(spinAngleAt(5.75, 'clockwise'));
  });
});

describe('spinAngleAt — game time to angle, the board_spin_angle mirror', () => {
  // MILITARY_GEOMETRY.md §4.3 G3: the anchor values the server's board_spin_angle produced.
  it('reproduces the G3 vectors', () => {
    expect(spinAngleAt(2.5, 'counterclockwise')).toBeCloseTo(-1.570796327, 9);
    expect(spinAngleAt(2.5, 'clockwise')).toBeCloseTo(1.570796327, 9);
    expect(spinAngleAt(7.3, 'clockwise')).toBeCloseTo(4.586725274, 9);
    expect(spinAngleAt(10, 'counterclockwise')).toBeCloseTo(-6.283185307, 9);
    expect(spinAngleAt(3692.25, 'counterclockwise')).toBeCloseTo(-2319.909095043, 8);
    expect(spinAngleAt(12.75, 'clockwise')).toBeCloseTo(8.011061267, 9);
  });

  it('is exactly sign · (t/10) · 2π — no reduction mod 2π, the order the SQL uses', () => {
    for (const t of [0, 0.25, 3.7, 3692.4163, 3701.924654]) {
      expect(spinAngleAt(t, 'clockwise')).toBe(1 * (t / 10) * (2 * Math.PI));
      expect(spinAngleAt(t, 'counterclockwise')).toBe(-1 * (t / 10) * (2 * Math.PI));
    }
  });
});

/**
 * Facing is a structure's quarter-turn, chosen at placement. The sign convention is shared with
 * `toThreeRotationY` on purpose: a piece and the planet under it must read as turning the same
 * way for a growing angle, or a building appears to counter-rotate as its planet spins.
 */
describe('facing', () => {
  it('steps through the four quarter-turns and wraps', () => {
    expect(nextFacing(0)).toBe(90);
    expect(nextFacing(90)).toBe(180);
    expect(nextFacing(180)).toBe(270);
    expect(nextFacing(270)).toBe(0);
  });

  it('restarts the cycle from a value that is not a quarter-turn', () => {
    // A row written before the column existed, or anything unexpected off the wire.
    expect(nextFacing(45)).toBe(90);
    expect(nextFacing(-1)).toBe(90);
    expect(nextFacing(Number.NaN)).toBe(90);
  });

  it('draws 0 as no rotation at all', () => {
    // Negation yields -0, which is NOT Object.is-equal to 0 but is the same rotation to three.js.
    // Asserting the magnitude says what matters without pinning the sign of zero.
    expect(Math.abs(facingRotationY(0))).toBe(0);
  });

  it('shares the sign convention of the planet spin', () => {
    // Both negate: facingRotationY(d) must equal toThreeRotationY of the same angle in radians.
    for (const deg of FACING_STEPS) {
      expect(facingRotationY(deg)).toBeCloseTo(toThreeRotationY((deg * Math.PI) / 180), 12);
    }
  });

  it('is a true quarter turn, and four of them return to the start', () => {
    expect(Math.abs(facingRotationY(90))).toBeCloseTo(Math.PI / 2, 12);
    expect(Math.abs(facingRotationY(180))).toBeCloseTo(Math.PI, 12);
    const fourSteps = [0, 90, 180, 270].reduce((f) => nextFacing(f), 0);
    expect(fourSteps).toBe(0);
  });
});
