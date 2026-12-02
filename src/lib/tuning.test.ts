import { describe, it, expect } from 'vitest';
import { DEFAULT_TUNING } from './tuning';
import { verticalStepCost } from './layers';

describe('DEFAULT_TUNING', () => {
  it('encodes the vertical cost (climb 1, descent free)', () => {
    expect(DEFAULT_TUNING.vertical).toEqual({ climbPerLayer: 1, descentPerLayer: 0 });
  });

  it('feeds verticalStepCost — climbing costs, descent is free', () => {
    const up = verticalStepCost(0, 2, DEFAULT_TUNING.vertical);
    const down = verticalStepCost(2, 0, DEFAULT_TUNING.vertical);
    expect(up).toBe(2); // 2 layers × climb 1
    expect(down).toBe(0); // descent is free
  });

  it('keeps the hex cell size flexible (present and positive)', () => {
    expect(DEFAULT_TUNING.hexCellSize).toBeGreaterThan(0);
  });
});
