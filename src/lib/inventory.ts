/**
 * inventory.ts — what a structure has in store, read straight off its row.
 *
 * Facilities and settlements keep each resource in its own column, named by the resource in
 * snake_case ("Copper Ore" → `copper_ore`). That is the rule `take_from_origin()` applies on the
 * server (`lower(replace(resource, ' ', '_'))`) and the Economy tab's `getBackendKey` applies on the
 * client. One rule in one place, so what the board offers to ship is exactly what the server finds.
 *
 * Pure: no React, no I/O.
 */

/** A resource and how much of it is held. */
export interface Stock {
  resource: string;
  amount: number;
}

/** The column a resource is stored in: "Copper Ore" → `copper_ore`. */
export function resourceColumn(resource: string): string {
  return resource.trim().toLowerCase().replace(/\s+/g, '_');
}

/** Every resource in `names` that `row` holds a positive amount of, in `names` order. */
export function storedResources(
  row: Readonly<Record<string, unknown>> | null | undefined,
  names: readonly string[],
): Stock[] {
  if (!row) return [];
  const out: Stock[] = [];
  for (const resource of names) {
    const amount = Number(row[resourceColumn(resource)]);
    if (Number.isFinite(amount) && amount > 0) out.push({ resource, amount });
  }
  return out;
}

/**
 * Every resource a facility or settlement can hold, in the Economy tab's display order — the one
 * list both the Economy tab and the board read, so a new resource appears in both or neither.
 */
export const STORED_RESOURCES: readonly string[] = [
  'Energy', 'Gas', 'Coal', 'Fuel', 'Water', 'Food', 'Oxygen', 'Steel',
  'Aluminum', 'Copper', 'Platinum', 'Titanium', 'Gold', 'Diamond',
  'Uranium', 'Oil', 'Methane', 'Copper Ore', 'Gold Ore',
  'Iron Ore', 'Aluminum Ore', 'Titanium Ore', 'Platinum Ore', 'Uranium Ore', 'Diamond Ore',
];
