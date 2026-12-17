// Founder, 2026-12-16: "i also want red the instant the two pieces touch to make it dramatic" — a
// strike landing on its target, and an interceptor meeting its strike.
import { describe, it, expect } from 'vitest';
import { BURST_MS, BURST_RADIUS, BURST_RED, burstLook, shouldBurst } from './missileBurst';
import { HIT_RED } from './hitFlash';

describe('the red burst the instant a missile touches', () => {
  it('is the hit flash red, so the two read as one event', () => {
    expect(BURST_RED).toBe(HIT_RED);
  });

  it('bursts on the frame it arrives — only once, and only if this device saw it fly', () => {
    expect(shouldBurst({ seenFlying: true, burstAt: null }, true)).toBe(true);
    expect(shouldBurst({ seenFlying: true, burstAt: null }, false)).toBe(false);
    expect(shouldBurst({ seenFlying: true, burstAt: 1234 }, true)).toBe(false);
    // Opened the board after it landed: nothing stale bursts.
    expect(shouldBurst({ seenFlying: false, burstAt: null }, true)).toBe(false);
  });

  it('grows quickly and fades, and is gone after BURST_MS', () => {
    const start = burstLook(0, false)!;
    const mid = burstLook(BURST_MS / 2, false)!;
    const late = burstLook(BURST_MS - 1, false)!;
    expect(start.opacity).toBeGreaterThan(mid.opacity);
    expect(mid.opacity).toBeGreaterThan(late.opacity);
    expect(start.radius).toBeLessThan(mid.radius);
    expect(late.radius).toBeLessThanOrEqual(BURST_RADIUS);
    expect(burstLook(BURST_MS, false)).toBeNull();
    expect(burstLook(-1, false)).toBeNull();
    expect(burstLook(Number.NaN, false)).toBeNull();
  });

  it('under reduced motion it does not grow — one steady glow that fades', () => {
    const a = burstLook(0, true)!;
    const b = burstLook(BURST_MS * 0.8, true)!;
    expect(a.radius).toBe(b.radius);
    expect(a.opacity).toBeGreaterThan(b.opacity);
  });
});
