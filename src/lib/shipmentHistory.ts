/**
 * shipmentHistory.ts — PURE: the record of deliveries, in and out.
 *
 * There is no shipment-history table. `complete_shipment` DELETES the shipment row once the cargo is
 * unloaded, so the `game_feed` rows it writes are the only lasting record that a delivery happened.
 *
 * Three event types land here:
 *   • `internal_shipment`   (0) — you moved cargo inside your own nation (was +1 until 20261217150000)
 *   • `external_shipment`  (+3) — you delivered to somebody else
 *   • `shipment_received`   (0) — somebody delivered to YOU (added 20261212200000)
 *
 * `shipment_received` is a separate type on purpose: re-using `external_shipment` for the receiver
 * would have paid 3 points for being shipped to, and two players could farm score by passing one
 * crate back and forth. It is a record, not an achievement.
 *
 * TWO body formats are parsed, because 27k rows predate the change and history must not go blank:
 *   old: "Nation A completed an external shipment of 1 Copper to Tier III Factory #1 (A)"
 *   new: "Nation A shipped 100 Copper from TestMine #1 to TestDepot #1 (B) via TestTruck #12"
 * The new one adds the origin and the carrier. An old row simply has neither, and says so.
 */
import type { GameFeed } from '../types';

export const SHIPMENT_EVENT_TYPES = [
  'internal_shipment',
  'external_shipment',
  'shipment_received',
] as const;

export interface ShipmentRecord {
  id: number;
  /** 'received' means it came TO you — the rows that tell you what you may owe for. */
  direction: 'sent' | 'received';
  /** 'external' crossed a border; 'internal' stayed inside your own nation. */
  kind: 'internal' | 'external';
  cycle: number;
  interval: number;
  points: number;
  /** The nation that sent it, as named in the body. */
  sender: string | null;
  amount: number | null;
  resource: string | null;
  /** Where the cargo was taken from. Null on rows written before the origin was recorded. */
  origin: string | null;
  /** The piece it went into, e.g. "Tier III Factory #1". */
  destination: string | null;
  /** Whose piece took it. */
  destinationNation: string | null;
  /** The unit that carried it, e.g. "Truck #12". Null on older rows. */
  carrier: string | null;
  /** Always present, so a row still renders if the wording changes again. */
  body: string;
}

const NEW_BODY = /^Nation (.+?) shipped (\d+) (.+?) from (.+?) to (.+?) \((.+?)\) via (.+)$/;
const OLD_BODY = /^Nation (.+?) completed an (?:internal|external) shipment of (\d+) (.+?) to (.+) \((.+)\)$/;

export function parseShipmentEvent(ev: GameFeed): ShipmentRecord | null {
  const type = ev.event_type;
  if (type !== 'internal_shipment' && type !== 'external_shipment' && type !== 'shipment_received') {
    return null;
  }
  const base: ShipmentRecord = {
    id: ev.id,
    direction: type === 'shipment_received' ? 'received' : 'sent',
    kind: type === 'internal_shipment' ? 'internal' : 'external',
    cycle: ev.cycle,
    interval: ev.interval,
    points: ev.point_value ?? 0,
    sender: null,
    amount: null,
    resource: null,
    origin: null,
    destination: null,
    destinationNation: null,
    carrier: null,
    body: ev.body ?? '',
  };

  const nw = NEW_BODY.exec(ev.body ?? '');
  if (nw) {
    return {
      ...base,
      sender: nw[1],
      amount: Number(nw[2]),
      resource: nw[3],
      origin: nw[4],
      destination: nw[5],
      destinationNation: nw[6],
      carrier: nw[7],
    };
  }

  const old = OLD_BODY.exec(ev.body ?? '');
  if (old) {
    return {
      ...base,
      sender: old[1],
      amount: Number(old[2]),
      resource: old[3],
      destination: old[4],
      destinationNation: old[5],
    };
  }
  return base;
}

/** Every delivery in the loaded feed, newest first. */
export function shipmentHistory(feed: readonly GameFeed[]): ShipmentRecord[] {
  const out: ShipmentRecord[] = [];
  for (const ev of feed) {
    const rec = parseShipmentEvent(ev);
    if (rec) out.push(rec);
  }
  return out.sort((a, b) => b.id - a.id);
}

/**
 * The other nation involved, or null for an internal move. For something you sent that is the
 * destination's owner; for something you received it is whoever sent it.
 */
export function counterparty(r: ShipmentRecord): string | null {
  if (r.kind === 'internal') return null;
  return r.direction === 'received' ? r.sender : r.destinationNation;
}

/**
 * The sentence the founder asked for:
 *   "shipment of 100 Copper from TestMine #1 to TestDepot #1 (B) via TestTruck #12
 *    was completed interval 22"
 *
 * Built here rather than in the view so it is testable, and so an older row degrades in one place:
 * no origin or carrier recorded means those clauses are simply left out instead of printing "null".
 * The interval comes from the feed row's own column — it is never written into the body.
 */
export function describeShipment(r: ShipmentRecord): string {
  if (r.amount == null || !r.resource) return r.body;
  const parts = [`shipment of ${r.amount} ${r.resource}`];
  if (r.origin) parts.push(`from ${r.origin}`);
  if (r.destination) {
    parts.push(`to ${r.destination}${r.destinationNation ? ` (${r.destinationNation})` : ''}`);
  }
  if (r.carrier) parts.push(`via ${r.carrier}`);
  parts.push(`was completed interval ${r.interval}`);
  return parts.join(' ');
}

/**
 * What arrived from each nation, by resource — the "so I know what to pay them" view. Only
 * `received` rows count: what you sent is not something you owe for.
 */
export interface ReceivedFrom {
  nation: string;
  shipments: number;
  /** Totals per resource, largest first. */
  resources: { resource: string; amount: number }[];
}

export function receivedByNation(records: readonly ShipmentRecord[]): ReceivedFrom[] {
  const by = new Map<string, { shipments: number; totals: Map<string, number> }>();
  for (const r of records) {
    if (r.direction !== 'received') continue;
    const from = r.sender;
    if (!from || !r.resource || r.amount == null) continue;
    const row = by.get(from) ?? { shipments: 0, totals: new Map<string, number>() };
    row.shipments += 1;
    row.totals.set(r.resource, (row.totals.get(r.resource) ?? 0) + r.amount);
    by.set(from, row);
  }
  return [...by.entries()]
    .map(([nation, v]) => ({
      nation,
      shipments: v.shipments,
      resources: [...v.totals.entries()]
        .map(([resource, amount]) => ({ resource, amount }))
        .sort((a, b) => (b.amount === a.amount ? a.resource.localeCompare(b.resource) : b.amount - a.amount)),
    }))
    .sort((a, b) => (b.shipments === a.shipments ? a.nation.localeCompare(b.nation) : b.shipments - a.shipments));
}

/** Who you have shipped TO, busiest first. The outbound mirror of `receivedByNation`. */
export interface PartnerTally {
  nation: string;
  shipments: number;
  units: number;
}

export function tradePartners(records: readonly ShipmentRecord[]): PartnerTally[] {
  const by = new Map<string, PartnerTally>();
  for (const r of records) {
    if (r.direction !== 'sent' || r.kind !== 'external' || !r.destinationNation) continue;
    const row = by.get(r.destinationNation) ?? { nation: r.destinationNation, shipments: 0, units: 0 };
    row.shipments += 1;
    row.units += r.amount ?? 0;
    by.set(r.destinationNation, row);
  }
  return [...by.values()].sort((a, b) =>
    b.shipments === a.shipments ? a.nation.localeCompare(b.nation) : b.shipments - a.shipments,
  );
}
