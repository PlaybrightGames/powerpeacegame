// Founder, 2026-12-16: "when i'm in nation B's board and i click on Nation A's piece, i can see the
// route it is going to take. that shouldnt happen".
import { describe, it, expect } from 'vitest';
import { showsRouteTo } from './journey';

describe('whose route the board draws when a piece is clicked', () => {
  it('your own piece: its route is drawn', () => {
    expect(showsRouteTo({ nation: 'B' }, 'B')).toBe(true);
  });

  it("regression: a rival's piece — its route is NOT drawn", () => {
    expect(showsRouteTo({ nation: 'A' }, 'B')).toBe(false);
  });

  it('signed in without a nation, or a piece with no nation: none', () => {
    expect(showsRouteTo({ nation: 'A' }, null)).toBe(false);
    expect(showsRouteTo({ nation: 'A' }, undefined)).toBe(false);
    expect(showsRouteTo({ nation: null }, 'B')).toBe(false);
    expect(showsRouteTo({ nation: null }, null)).toBe(false);
  });
});
