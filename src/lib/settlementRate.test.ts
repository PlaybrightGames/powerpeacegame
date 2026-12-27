import { describe, it, expect } from 'vitest';
import { settlementRate } from './settlementRate';

// Founder, 2026-12-26: units on the board burn fuel each cycle, charged to their capital's rate.
describe('settlementRate', () => {
  const capital = { fuel_cr: 4, unit_fuel_cr: 46, food_cr: 20 };
  it('adds the unit fuel charge to a capital\'s own fuel rate', () => {
    expect(settlementRate(capital, 'fuel')).toBe(50);
  });
  it('leaves every other resource as typed', () => {
    expect(settlementRate(capital, 'food')).toBe(20);
  });
  it('treats a missing or null rate as 0', () => {
    expect(settlementRate({ fuel_cr: null }, 'fuel')).toBe(0);
    expect(settlementRate({}, 'water')).toBe(0);
  });
});
