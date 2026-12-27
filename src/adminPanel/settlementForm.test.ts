import { describe, it, expect } from 'vitest';
import { SETTLEMENT_RATES, fieldValue, readSettlementForm, settlementTypesFrom, type SettlementField } from './settlementForm';

const SUGGEST = { Town: { health: 140, food_cr: 10, treasury_cr: 25000 }, Capital: {}, City: { health: 220 } };

describe('settlementForm', () => {
  it('offers 16 rates, treasury last', () => {
    expect(SETTLEMENT_RATES).toHaveLength(16);
    expect(SETTLEMENT_RATES.at(-1)?.column).toBe('treasury_cr');
  });

  it('lists every type in order', () => {
    expect(settlementTypesFrom(SUGGEST)).toEqual(['Capital', 'City', 'Town']);
    expect(settlementTypesFrom(null)).toEqual([]);
  });

  it('starts each field at the suggestion, and keeps what the host types', () => {
    expect(fieldValue('health', {}, SUGGEST.Town)).toBe('140');
    expect(fieldValue('health', { health: '99' }, SUGGEST.Town)).toBe('99');
    expect(fieldValue('health', { health: '' }, SUGGEST.Town)).toBe('');
    expect(fieldValue('gold_cr', {}, SUGGEST.Town)).toBe('');
    expect(fieldValue('health', {}, SUGGEST.Capital)).toBe('');
  });

  const read = (name: string, typed: Partial<Record<SettlementField, string>>) =>
    readSettlementForm(name, (f) => fieldValue(f, typed, SUGGEST.Town));

  it('reads the suggested numbers, an empty rate as 0, commas allowed', () => {
    const r = read('  New Hope ', { energy_cr: '12,000' });
    expect(r.ok && r.args.name).toBe('New Hope');
    expect(r.ok && r.args.health).toBe(140);
    expect(r.ok && r.args.rates).toMatchObject({ food_cr: 10, treasury_cr: 25000, energy_cr: 12000, gold_cr: 0 });
  });

  it('refuses a blank name, health below 1, and a rate that is not a whole number', () => {
    expect(read(' ', {})).toEqual({ ok: false, message: 'Give the settlement a name.' });
    expect(read('X', { health: '0' })).toEqual({ ok: false, message: 'Health must be a whole number, 1 or more.' });
    expect(read('X', { water_cr: '-5' })).toEqual({ ok: false, message: 'The Water rate must be a whole number, 0 or more.' });
    expect(read('X', { gold_cr: '1.5' })).toEqual({ ok: false, message: 'The Gold rate must be a whole number, 0 or more.' });
  });
});
