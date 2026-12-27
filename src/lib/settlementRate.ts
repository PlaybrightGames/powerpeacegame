/**
 * A settlement's consumption rate for one resource, as the cycle charges it (balance sheet 0.7,
 * 20261227043651): its own typed `<resource>_cr`, plus — for fuel — `unit_fuel_cr`, the fuel its
 * nation's units on the board burn each cycle. Only a capital carries `unit_fuel_cr`; it is 0
 * everywhere else. Pure, so the dashboard's rates are tested against the server's rule.
 */
export function settlementRate(settlement: object, resourceKey: string): number {
  const row = settlement as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);
  const own = num(row[`${resourceKey}_cr`]);
  return resourceKey === 'fuel' ? own + num(row.unit_fuel_cr) : own;
}
