// The attacks on a nation's pieces, as its notification window words them (founder, 2026-12-15,
// Q2: the damage lands at once, and the victim may still dispute it).
import { describe, it, expect } from 'vitest';
import { aggressorLabel, attackNotice, attacksOnNation, victimLabel, type AttackRecord } from './attackRecords';

function record(over: Partial<AttackRecord> = {}): AttackRecord {
  return {
    id: 1,
    aggressor_nation: 'B',
    victim_nation: 'A',
    aggressor_piece: 70,
    victim_unit: 3,
    victim_facility: null,
    victim_settlement: null,
    is_resolved: true,
    is_disputed: false,
    aggressor_label: 'Bomber #2',
    damage: 25,
    created_at: '2026-12-15T10:00:00Z',
    ...over,
  };
}

const own = {
  units: [{ global_id: 3, unit_type: 'Tank', type_id: 3, custom_name: 'Old Ironsides' }],
  facilities: [{ global_id: 40, facility_type: 'Launcher', type_id: 1, custom_name: null }],
  settlements: [{ global_id: 50, settlement_type: 'City', type_id: 2, name: 'Port Ada' }],
};

describe('attacksOnNation', () => {
  it("keeps only the attacks on this nation's pieces, newest first", () => {
    const records = [
      record({ id: 1 }),
      record({ id: 3 }),
      record({ id: 2, victim_nation: 'B', aggressor_nation: 'A' }),
      record({ id: 4, victim_nation: 'C' }),
    ];
    expect(attacksOnNation(records, 'A').map((r) => r.id)).toEqual([3, 1]);
  });

  it('is empty before the nation or the records are known', () => {
    expect(attacksOnNation([record()], null)).toEqual([]);
    expect(attacksOnNation(undefined, 'A')).toEqual([]);
  });
});

describe('victimLabel', () => {
  it('names a unit, facility or settlement the way the player sees it', () => {
    expect(victimLabel(record(), own)).toBe('Old Ironsides (Tank #3)');
    expect(victimLabel(record({ victim_unit: null, victim_facility: 40 }), own)).toBe('Launcher #1');
    expect(victimLabel(record({ victim_unit: null, victim_settlement: 50 }), own)).toBe('Port Ada (City #2)');
  });

  it('is null for a piece that is gone — combat death deletes the row (and clears the reference)', () => {
    expect(victimLabel(record({ victim_unit: 999 }), own)).toBeNull();
    expect(victimLabel(record({ victim_unit: null }), own)).toBeNull();
  });
});

describe('attackNotice', () => {
  it('says who hit what, and for how much', () => {
    expect(attackNotice(record(), own)).toEqual({
      id: 1,
      text: "Nation B's Bomber #2 hit your Old Ironsides (Tank #3) for 25 damage.",
      disputed: false,
      at: '2026-12-15T10:00:00Z',
    });
  });

  // REGRESSION (review 2026-12-15, F10): the record keeps the piece's name from when it was hit.
  it('names a destroyed piece by the label the record kept', () => {
    expect(attackNotice(record({ victim_unit: null, victim_label: 'Tank #3', damage: 100, aggressor_label: 'ICBM' }), own).text).toBe(
      "Nation B's ICBM hit your Tank #3 (since destroyed) for 100 damage.",
    );
  });

  it('prefers the piece as the player names it now, while it still stands', () => {
    expect(attackNotice(record({ victim_label: 'Tank #3' }), own).text).toBe(
      "Nation B's Bomber #2 hit your Old Ironsides (Tank #3) for 25 damage.",
    );
  });

  it('words a destroyed piece without pretending to know which it was when no label was kept', () => {
    expect(attackNotice(record({ victim_unit: 999, damage: 100, aggressor_label: 'ICBM' }), own).text).toBe(
      "Nation B's ICBM hit one of your pieces (since destroyed) for 100 damage.",
    );
    expect(attackNotice(record({ victim_unit: 999, victim_label: '  ', aggressor_label: 'ICBM' }), own).text).toBe(
      "Nation B's ICBM hit one of your pieces (since destroyed) for 25 damage.",
    );
  });

  it('carries the disputed flag', () => {
    expect(attackNotice(record({ is_disputed: true }), own).disputed).toBe(true);
  });

  it('copes with a record that has no label, no damage or no time', () => {
    const n = attackNotice(record({ aggressor_label: '  ', damage: Number.NaN, created_at: undefined }), own);
    expect(n.text).toBe('Nation B hit your Old Ironsides (Tank #3).');
    expect(n.at).toBeNull();
    expect(aggressorLabel(record({ aggressor_nation: '' }))).toBe('Bomber #2');
    expect(aggressorLabel(record({ aggressor_nation: '', aggressor_label: '' }))).toBe('Another nation');
  });
});
