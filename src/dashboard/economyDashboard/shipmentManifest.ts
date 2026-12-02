/**
 * Reading a shipment's cargo manifest.
 *
 * A shipment used to carry exactly one resource, so `shipment.resource` / `shipment.amount`
 * answered "what is on this truck". Shipments can now carry several — a settlement loading
 * three resources at once, or a truck picking up more mid-journey — so the cargo lives in
 * `shipment_items`, one row per resource, exposed flat as `shipmentItems` on the game
 * context.
 *
 * These helpers are the single place that turns that flat list into per-shipment answers,
 * so four different screens cannot disagree about what a shipment is carrying. Pure, so
 * they are testable without rendering.
 */
import type { ShipmentItem } from '../../types';

/** Every item aboard `shipmentId`, ordered so the display is stable between renders. */
export function manifestFor(
  items: readonly ShipmentItem[] | null | undefined,
  shipmentId: number,
): ShipmentItem[] {
  return (items ?? [])
    .filter((i) => i.shipment_id === shipmentId)
    .sort((a, b) => a.resource.localeCompare(b.resource));
}

/**
 * How much of one resource is aboard. 0 when it is not on the manifest at all — which is
 * the same thing from the player's point of view, and keeps callers from having to
 * distinguish "absent" from "none".
 */
export function carriedAmount(
  items: readonly ShipmentItem[] | null | undefined,
  shipmentId: number,
  resource: string,
): number {
  return manifestFor(items, shipmentId).find((i) => i.resource === resource)?.amount ?? 0;
}

/**
 * A one-line summary of the cargo: "400 Steel, 150 Fuel".
 *
 * Returns 'empty' rather than '' for a shipment with no items, so a UI never renders a
 * blank where cargo should be — an empty manifest is a real (if transient) state while
 * items are being delivered one at a time.
 */
export function manifestLabel(items: readonly ShipmentItem[] | null | undefined, shipmentId: number): string {
  const manifest = manifestFor(items, shipmentId);
  if (manifest.length === 0) return 'empty';
  return manifest.map((i) => `${i.amount.toLocaleString()} ${i.resource}`).join(', ');
}

/** Total units of cargo aboard, across every resource. */
export function manifestTotal(items: readonly ShipmentItem[] | null | undefined, shipmentId: number): number {
  return manifestFor(items, shipmentId).reduce((sum, i) => sum + Number(i.amount ?? 0), 0);
}

/**
 * Sum one resource across ALL shipments — what the national resource table calls
 * "in transit". Replaces the old `shipments.filter(s => s.resource === r)` sum.
 */
export function totalInTransit(items: readonly ShipmentItem[] | null | undefined, resource: string): number {
  return (items ?? [])
    .filter((i) => i.resource === resource)
    .reduce((sum, i) => sum + Number(i.amount ?? 0), 0);
}
