import { describe, expect, it } from 'vitest';
import { REFETCH_SPREAD_MS, spreadRefetchDelay } from './refetchSpread';

describe('spreadRefetchDelay', () => {
  it('adds nothing for the first browser in the spread', () => {
    expect(spreadRefetchDelay(300, 0)).toBe(300);
  });

  it('adds up to the whole spread, never past it', () => {
    expect(spreadRefetchDelay(300, 0.5)).toBe(300 + REFETCH_SPREAD_MS / 2);
    expect(spreadRefetchDelay(300, 1)).toBeLessThan(300 + REFETCH_SPREAD_MS);
    expect(spreadRefetchDelay(300, 0.999999)).toBeLessThan(300 + REFETCH_SPREAD_MS);
  });

  it('spreads 25 players over the window rather than stacking them', () => {
    const delays = Array.from({ length: 25 }, (_, i) => spreadRefetchDelay(300, i / 25));
    expect(new Set(delays).size).toBe(25);
    expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(REFETCH_SPREAD_MS * 0.9);
  });

  it('treats a bad random value as no extra delay', () => {
    expect(spreadRefetchDelay(300, Number.NaN)).toBe(300);
    expect(spreadRefetchDelay(300, -3)).toBe(300);
    expect(spreadRefetchDelay(300, 7)).toBeLessThan(300 + REFETCH_SPREAD_MS);
  });
});
