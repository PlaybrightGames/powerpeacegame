import { describe, it, expect } from 'vitest';
import { hasRoomForBothColumns, TWO_COLUMN_MIN_PX } from './economyLayout';

describe('hasRoomForBothColumns', () => {
  // Regression (founder, 2026-12-17): an 880px window gives an 832px panel with 17.6px padding a
  // side — 797px for the columns. Counting the padding called that roomy, and the columns stacked.
  it('measures inside the padding: an 832px panel with 17.6px padding has no room', () => {
    expect(hasRoomForBothColumns(832, 17.6, 17.6)).toBe(false);
  });

  it('has room once the inside reaches the two columns plus their gap', () => {
    expect(hasRoomForBothColumns(TWO_COLUMN_MIN_PX + 40, 20, 20)).toBe(true);
    expect(hasRoomForBothColumns(TWO_COLUMN_MIN_PX + 39, 20, 20)).toBe(false);
  });

  it('treats an unmeasured panel as roomy rather than flashing the narrow layout', () => {
    expect(hasRoomForBothColumns(0, 20, 20)).toBe(true);
  });

  it('reads unknown padding as none', () => {
    expect(hasRoomForBothColumns(TWO_COLUMN_MIN_PX, Number.NaN, Number.NaN)).toBe(true);
  });
});
