import { describe, it, expect } from 'vitest';
import {
  PIECE_NAME_MAX,
  cleanPieceName,
  facilityName,
  facilityNameWithType,
  facilityTypeLabel,
  unitName,
  unitNameWithType,
  unitTypeLabel,
} from './pieceNames';

describe('facilityName', () => {
  it('shows the player\'s name when there is one', () => {
    expect(facilityName({ facility_type: 'Military Base', type_id: 2, custom_name: 'Fort Ada' })).toBe('Fort Ada');
  });

  it('falls back to the type and number when the piece was never named, or the name is blank', () => {
    expect(facilityName({ facility_type: 'Copper Mine', type_id: 3, custom_name: null })).toBe('Copper Mine #3');
    expect(facilityName({ facility_type: 'Copper Mine', type_id: 3, custom_name: '   ' })).toBe('Copper Mine #3');
    expect(facilityName({ facility_type: 'Copper Mine', type_id: 3 })).toBe('Copper Mine #3');
  });

  it('keeps the generated label available, so a named piece can still say what it is', () => {
    expect(facilityTypeLabel({ facility_type: 'Military Base', type_id: 2, custom_name: 'Fort Ada' })).toBe('Military Base #2');
  });
});

describe('facilityNameWithType', () => {
  it('names the piece AND says what it is, for lists where a bare name is ambiguous', () => {
    expect(facilityNameWithType({ facility_type: 'Military Base', type_id: 2, custom_name: 'Fort Ada' })).toBe('Fort Ada (Military Base #2)');
    expect(facilityNameWithType({ facility_type: 'Military Base', type_id: 2, custom_name: null })).toBe('Military Base #2');
  });
});

describe('cleanPieceName', () => {
  it('trims the name', () => {
    expect(cleanPieceName('  Fort Ada  ')).toEqual({ ok: true, name: 'Fort Ada' });
  });

  it('treats a blank name as "clear the name"', () => {
    expect(cleanPieceName('')).toEqual({ ok: true, name: null });
    expect(cleanPieceName('   ')).toEqual({ ok: true, name: null });
  });

  it('refuses a name over the server\'s limit, and allows one exactly at it', () => {
    expect(cleanPieceName('x'.repeat(PIECE_NAME_MAX)).ok).toBe(true);
    expect(cleanPieceName('x'.repeat(PIECE_NAME_MAX + 1))).toEqual({ ok: false, error: 'Names can be at most 60 characters.' });
  });
});

describe('unit names', () => {
  it('shows the player\'s name, or the type and number when it has none (or a blank one)', () => {
    expect(unitName({ unit_type: 'Tank', type_id: 2, custom_name: 'Old Ironsides' })).toBe('Old Ironsides');
    expect(unitName({ unit_type: 'Tank', type_id: 2, custom_name: null })).toBe('Tank #2');
    expect(unitName({ unit_type: 'Tank', type_id: 2, custom_name: '   ' })).toBe('Tank #2');
  });

  it('keeps the generated label fixed whatever the name is', () => {
    expect(unitTypeLabel({ unit_type: 'Tank', type_id: 2, custom_name: 'Old Ironsides' })).toBe('Tank #2');
    expect(unitTypeLabel({ unit_type: null, type_id: null })).toBe('Unit #?');
  });

  it('adds the type in lists, where a bare name would not say which unit it is', () => {
    expect(unitNameWithType({ unit_type: 'Tank', type_id: 2, custom_name: 'Old Ironsides' })).toBe('Old Ironsides (Tank #2)');
    expect(unitNameWithType({ unit_type: 'Tank', type_id: 2, custom_name: null })).toBe('Tank #2');
  });
});

// Founder, 2026-12-16 (R2-7): a group of Troops or Space Fighters is one piece, and its label says
// how many — "Troops #3 ×4" — everywhere units are listed.
describe('unit names of a group', () => {
  it('reads "Troops #3 ×4" for a group, and leaves a single unit as it was', () => {
    expect(unitTypeLabel({ unit_type: 'Troops', type_id: 3, group_size: 4 })).toBe('Troops #3 ×4');
    expect(unitName({ unit_type: 'Troops', type_id: 3, custom_name: null, group_size: 4 })).toBe('Troops #3 ×4');
    expect(unitName({ unit_type: 'Troops', type_id: 3, custom_name: null, group_size: 1 })).toBe('Troops #3');
    expect(unitName({ unit_type: 'Troops', type_id: 3, custom_name: null })).toBe('Troops #3');
  });

  it('keeps a named group’s size beside its name', () => {
    expect(unitName({ unit_type: 'Troops', type_id: 3, custom_name: 'Old Guard', group_size: 4 })).toBe('Old Guard ×4');
    expect(unitNameWithType({ unit_type: 'Troops', type_id: 3, custom_name: 'Old Guard', group_size: 4 })).toBe(
      'Old Guard (Troops #3 ×4)',
    );
  });
});
