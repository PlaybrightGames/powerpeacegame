import { describe, it, expect } from 'vitest';
import { chimeFor, CHIME_NOTES } from './chimeRules';

// Founder, 2026-12-27: a soft chime when an interval ends, a fuller one when a cycle ends.
describe('chimeFor', () => {
  const at = (cycle: number, interval: number) => ({ cycle, interval });

  it('chimes when the interval moves forward', () => {
    expect(chimeFor(at(3, 31), at(3, 32))).toBe('interval');
  });
  it('chimes the fuller chime when the cycle moves too', () => {
    expect(chimeFor(at(3, 39), at(4, 40))).toBe('cycle');
  });
  it('is silent on opening the page, a pause or resume, and a reset of the clock', () => {
    expect(chimeFor(null, at(3, 32))).toBeNull();
    expect(chimeFor(at(3, 32), at(3, 32))).toBeNull();
    expect(chimeFor(at(37, 370), at(0, 0))).toBeNull();
  });
  it('chimes once when the host skips several intervals', () => {
    expect(chimeFor(at(3, 31), at(3, 35))).toBe('interval');
  });
});

describe('the chimes', () => {
  it('are short: two notes per interval, three at a cycle, each under a second and a half', () => {
    expect(CHIME_NOTES.interval).toHaveLength(2);
    expect(CHIME_NOTES.cycle).toHaveLength(3);
    for (const notes of Object.values(CHIME_NOTES)) {
      expect(Math.max(...notes.map((n) => n.at + n.length))).toBeLessThan(1.5);
    }
  });
});
