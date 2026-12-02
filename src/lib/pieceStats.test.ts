import { describe, it, expect } from 'vitest';
import { facilityMaxHealth, refinesLabel } from './pieceStats';

describe('facilityMaxHealth', () => {
  it('matches the Economy tab: 300 for a Military Base, 50 otherwise', () => {
    expect(facilityMaxHealth('Military Base')).toBe(300);
    expect(facilityMaxHealth('Tier I Factory')).toBe(50);
    expect(facilityMaxHealth(null)).toBe(50);
  });
});

describe('refinesLabel', () => {
  it('names each tier — and never mistakes a higher tier for Tier I', () => {
    expect(refinesLabel('Tier I Factory')).toBe('Refines Copper & Gold');
    expect(refinesLabel('Tier II Factory')).toBe('Refines Iron & Diamonds');
    expect(refinesLabel('Tier III Factory')).toBe('Refines Aluminum & Titanium');
    expect(refinesLabel('Tier IV Factory')).toBe('Refines Platinum & Uranium');
  });

  it('is null for anything that is not a factory', () => {
    expect(refinesLabel('Copper Mine')).toBeNull();
    expect(refinesLabel(undefined)).toBeNull();
  });
});
