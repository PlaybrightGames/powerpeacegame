import { describe, it, expect } from 'vitest';
import { SETTLEMENT_RATES, fieldValue, readSettlementForm, settlementTypesFrom, type SettlementField } from './settlementForm';

const SUGGEST = { Town: { max_health: 150, food_cr: 10, treasury_cr: 25000 }, Capital: { max_health: 350 }, City: { max_health: 250 } };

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
    expect(fieldValue('food_cr', {}, SUGGEST.Town)).toBe('10');
    expect(fieldValue('food_cr', { food_cr: '99' }, SUGGEST.Town)).toBe('99');
    expect(fieldValue('food_cr', { food_cr: '' }, SUGGEST.Town)).toBe('');
    expect(fieldValue('gold_cr', {}, SUGGEST.Town)).toBe('');
    expect(fieldValue('food_cr', {}, SUGGEST.Capital)).toBe('');
  });

  const read = (name: string, typed: Partial<Record<SettlementField, string>>) =>
    readSettlementForm(name, (f) => fieldValue(f, typed, SUGGEST.Town));

  it('reads the suggested numbers, an empty rate as 0, commas allowed', () => {
    const r = read('  New Hope ', { energy_cr: '12,000' });
    expect(r.ok && r.args.name).toBe('New Hope');
    expect(r.ok && r.args.rates).toMatchObject({ food_cr: 10, treasury_cr: 25000, energy_cr: 12000, gold_cr: 0 });
  });

  it('refuses a blank name and a rate that is not a whole number; health is never sent', () => {
    expect(read(' ', {})).toEqual({ ok: false, message: 'Give the settlement a name.' });
    const ok = read('X', {});
    expect(ok.ok && Object.keys(ok.args)).toEqual(['name', 'rates']);
    expect(read('X', { water_cr: '-5' })).toEqual({ ok: false, message: 'The Water rate must be a whole number, 0 or more.' });
    expect(read('X', { gold_cr: '1.5' })).toEqual({ ok: false, message: 'The Gold rate must be a whole number, 0 or more.' });
  });
});
