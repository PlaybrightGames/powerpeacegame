// Founder, 2026-12-17: an admin viewing nation B saw A's shortage (the host's copy) in B's panel.
import { describe, it, expect } from 'vitest';
import { inNationPanel } from './notificationScope';

describe("a nation's notification panel", () => {
  it("lists the nation's own unresolved notifications", () => {
    expect(inNationPanel({ receiving_nation: 'B', is_resolved: false }, 'B')).toBe(true);
    expect(inNationPanel({ receiving_nation: 'B' }, 'B')).toBe(true);
  });

  it("regression: not a host notice (no receiving nation) — that is the admin panel's", () => {
    expect(inNationPanel({ receiving_nation: null, is_resolved: false }, 'B')).toBe(false);
  });

  it("not another nation's, even though an admin can read every row", () => {
    expect(inNationPanel({ receiving_nation: 'A', is_resolved: false }, 'B')).toBe(false);
  });

  it('not a dismissed one, and nothing without a nation', () => {
    expect(inNationPanel({ receiving_nation: 'B', is_resolved: true }, 'B')).toBe(false);
    expect(inNationPanel({ receiving_nation: 'B' }, null)).toBe(false);
    expect(inNationPanel({ receiving_nation: null }, null)).toBe(false);
  });
});
