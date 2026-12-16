import { describe, it, expect } from 'vitest';
import { DEFAULT_FACILITY_HEALTH, facilityMaxHealth, refinesLabel, type FacilityHealthRow } from './pieceStats';

const types: FacilityHealthRow[] = [
  { facility_type: 'Military Base', max_health: 300 },
  // Founder, 2026-12-16 (R2-4): "Make the Launcher piece have a health of 30."
  { facility_type: 'Launcher', max_health: 30 },
  { facility_type: 'Tier I Factory', max_health: null },
];

describe('facilityMaxHealth', () => {
  it('reads the type row: facility_types.max_health is the truth, not a hard-coded table', () => {
    expect(facilityMaxHealth('Military Base', types)).toBe(300);
    expect(facilityMaxHealth('Launcher', types)).toBe(30);
  });

  it('a Launcher is as healthy as its row says — 20 before round 2, 30 after (R2-4), never a constant', () => {
    expect(facilityMaxHealth('Launcher', [{ facility_type: 'Launcher', max_health: 20 }])).toBe(20);
    expect(facilityMaxHealth('Launcher', [{ facility_type: 'Launcher', max_health: 30 }])).toBe(30);
  });

  it('follows the database when it changes — a base is not 300 because this file says so', () => {
    // Regression: the screens said 300 while the database started a base at 50. Whatever the
    // column holds is what the card shows.
    expect(facilityMaxHealth('Military Base', [{ facility_type: 'Military Base', max_health: 120 }])).toBe(120);
  });

  it('falls back to the facilities.health column default when the type has no max_health', () => {
    expect(DEFAULT_FACILITY_HEALTH).toBe(50);
    expect(facilityMaxHealth('Tier I Factory', types)).toBe(50);
  });

  it('falls back for an unknown type, a missing type, or an empty type list', () => {
    expect(facilityMaxHealth('Nonexistent', types)).toBe(50);
    expect(facilityMaxHealth(null, types)).toBe(50);
    expect(facilityMaxHealth(undefined, types)).toBe(50);
    expect(facilityMaxHealth('Military Base', [])).toBe(50);
  });

  it('never returns a health bar out of nothing: zero, negative or junk falls back', () => {
    for (const max_health of [0, -5, Number.NaN]) {
      expect(facilityMaxHealth('X', [{ facility_type: 'X', max_health }])).toBe(50);
    }
  });

  it('tolerates a numeric string from the wire', () => {
    const wire = [{ facility_type: 'Military Base', max_health: '300' }] as unknown as FacilityHealthRow[];
    expect(facilityMaxHealth('Military Base', wire)).toBe(300);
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
