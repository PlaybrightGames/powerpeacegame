/**
 * The host's "Add a settlement" form (founder, 2026-12-26: "option B, but with example/suggested
 * numbers"): the host types the name, health and all 16 consumption rates, starting from the middle
 * value of that type's settlements (`admin_settlement_suggestions`, 20261227032628). Pure, so the
 * numbers the host sends are tested; `admin_add_settlement` checks them again.
 */

/** The 16 consumption rates, in the order the form shows them. `column` is the settlements column. */
export const SETTLEMENT_RATES = [
  { column: 'food_cr', label: 'Food' },
  { column: 'water_cr', label: 'Water' },
  { column: 'energy_cr', label: 'Energy' },
  { column: 'fuel_cr', label: 'Fuel' },
  { column: 'gas_cr', label: 'Gas' },
  { column: 'coal_cr', label: 'Coal' },
  { column: 'oxygen_cr', label: 'Oxygen' },
  { column: 'steel_cr', label: 'Steel' },
  { column: 'aluminum_cr', label: 'Aluminum' },
  { column: 'copper_cr', label: 'Copper' },
  { column: 'platinum_cr', label: 'Platinum' },
  { column: 'titanium_cr', label: 'Titanium' },
  { column: 'gold_cr', label: 'Gold' },
  { column: 'diamond_cr', label: 'Diamond' },
  { column: 'uranium_cr', label: 'Uranium' },
  { column: 'treasury_cr', label: 'Treasury ($)' },
] as const;

export type RateColumn = (typeof SETTLEMENT_RATES)[number]['column'];
export type SettlementField = 'health' | RateColumn;

/** Per type: the suggested number for each field. A type with no settlements yet has `{}`. */
export type SettlementSuggestions = Record<string, Partial<Record<SettlementField, number>>>;

/** The types to offer, in a steady order (Capital, City, Town). */
export const settlementTypesFrom = (s: SettlementSuggestions | null) => Object.keys(s ?? {}).sort();

/** What a field shows: what the host typed, else the suggestion, else empty. */
export function fieldValue(
  field: SettlementField,
  typed: Partial<Record<SettlementField, string>>,
  suggestion: Partial<Record<SettlementField, number>> | undefined,
): string {
  const t = typed[field];
  if (t !== undefined) return t;
  const s = suggestion?.[field];
  return s === undefined ? '' : String(s);
}

export type SettlementArgs = { name: string; health: number; rates: Record<RateColumn, number> };

/** Read the form: whole numbers only, health 1 or more, a rate left empty is 0. */
export function readSettlementForm(
  name: string,
  value: (field: SettlementField) => string,
): { ok: true; args: SettlementArgs } | { ok: false; message: string } {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, message: 'Give the settlement a name.' };
  if (trimmed.length > 60) return { ok: false, message: 'That name is too long (60 letters at most).' };
  const whole = (raw: string) => {
    const t = raw.replace(/,/g, '').trim();
    return /^\d+$/.test(t) ? Number(t) : null;
  };
  const health = whole(value('health'));
  if (health === null || health < 1) return { ok: false, message: 'Health must be a whole number, 1 or more.' };
  const rates = {} as Record<RateColumn, number>;
  for (const r of SETTLEMENT_RATES) {
    const raw = value(r.column);
    const n = raw.trim() === '' ? 0 : whole(raw);
    if (n === null) return { ok: false, message: `The ${r.label} rate must be a whole number, 0 or more.` };
    rates[r.column] = n;
  }
  return { ok: true, args: { name: trimmed, health, rates } };
}
