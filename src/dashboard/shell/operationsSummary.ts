/**
 * operationsSummary.ts — what the permanent right-hand sidebar shows, as pure functions.
 *
 * Playtest feedback: a player has to be able to see, at a glance and from anywhere in the
 * dashboard, what is in transit and what is being built. Those two answers are already in
 * `useGameData()` (`shipments`, `orders`), but they were only reachable by navigating to the
 * Economy or Store tab — i.e. by leaving whatever you were doing.
 *
 * This module is READ-ONLY summarising: no mutation, no RPC, no supabase import. Managing a
 * shipment or an order stays in the full tables (ShipmentsTable / Store), which is why the
 * sidebar only links to them.
 *
 * Kept pure and React-free so the interval/ordering rules are unit-testable — the components
 * that consume this are hard to assert against, the sorting rules are not.
 */
import type { Facility, Order, Shipment , ShipmentItem } from '../../types';

import { manifestLabel } from '../economyDashboard/shipmentManifest';
import { orderRemaining, orderTimeLabel } from '../../lib/buildTime';
/** One in-transit shipment, reduced to what a glance needs. */
export interface ShipmentSummary {
  id: number;
  /**
   * The whole cargo manifest as one line ("400 Steel, 150 Fuel"), because a shipment can
   * carry several resources at once. Replaces the old single resource/amount pair.
   */
  cargo: string;
  destination: string;
}

/** One order still in production, reduced to what a glance needs. */
export interface OrderSummary {
  id: number;
  pieceType: string;
  /** Intervals of building left at the game time it was summarised at. */
  remaining: number;
  /** "1/2 interval left", "finishing", "… left — factory off". */
  timeLabel: string;
  /** "Factory #3", or a stable fallback when the facility row is not loaded/owned. */
  facilityLabel: string;
}

/**
 * Shipments currently in transit, newest departure first.
 *
 * Every row in `shipments` is in flight: a shipment leaves the table when it is completed
 * (`complete_shipment`), so there is no status column to filter on — matching what the
 * Economy → Shipments table already calls "Active Shipments". Rows with no `departed_at`
 * (created before that column existed) sort last but are NOT dropped; a shipment that is
 * invisible because of a missing timestamp is worse than one in an odd position.
 */
export function activeShipments(
  shipments: Shipment[] | null | undefined,
  items: readonly ShipmentItem[] | null | undefined,
): ShipmentSummary[] {
  if (!shipments) return [];
  const manifest = items ?? [];
  return [...shipments]
    .sort((a, b) => departedRank(b) - departedRank(a) || b.shipment_id - a.shipment_id)
    .map(s => ({
      id: s.shipment_id,
      cargo: manifestLabel(manifest, s.shipment_id),
      destination: s.destination,
    }));
}

/** Epoch ms of departure; -Infinity when unknown or unparseable, so it sorts last. */
function departedRank(s: Shipment): number {
  if (!s.departed_at) return -Infinity;
  const t = Date.parse(s.departed_at);
  return Number.isNaN(t) ? -Infinity : t;
}

/**
 * Construction orders still in production, soonest to finish first, at game time `now`.
 *
 * An order is a row until the server delivers it, which its 5-second heartbeat does once the game
 * clock reaches the order's `ready_at` (20261225043318) — so one at zero is "finishing", not gone.
 */
export function constructionOrders(
  orders: Order[] | null | undefined,
  facilities: Facility[] | null | undefined,
  now: number,
): OrderSummary[] {
  if (!orders) return [];
  return orders
    .map(o => ({ o, remaining: orderRemaining(o, now) }))
    .sort((a, b) => a.remaining - b.remaining || a.o.order_id - b.o.order_id)
    .map(({ o, remaining }) => {
      const factory = facilities?.find(f => f.global_id === o.facility_id);
      return {
        id: o.order_id,
        pieceType: o.piece_type,
        remaining,
        timeLabel: orderTimeLabel(o, now),
        facilityLabel: factory ? `${factory.facility_type} #${factory.type_id}` : 'Unknown facility',
      };
    });
}

/**
 * "1 shipment" / "4 shipments". Used for screen-reader labels as much as for visible text,
 * where "1 construction orders" is exactly the kind of thing that reads as a bug.
 */
export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * The sidebar shows a capped list so it cannot outgrow the viewport, plus an honest
 * "+N more" line. Returns the visible slice and how many were withheld.
 */
export function capped<T>(items: T[], limit: number): { shown: T[]; hidden: number } {
  if (limit < 0) throw new Error('capped: limit must be >= 0');
  return { shown: items.slice(0, limit), hidden: Math.max(0, items.length - limit) };
}
