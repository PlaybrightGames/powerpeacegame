/**
 * The words for what a removal takes with it (founder, 2026-12-26), from `admin_removal_fallout`'s
 * rows. Pure, so the wording is tested without a database.
 *
 *   It also deletes 3 pieces:
 *     Defense Radar #1, attached to it
 *     Cruise Missile #1, stored inside
 *     Cruise Missile #4, stored inside
 */
import { pieceLabel } from '../lib/adminAdjust';
import type { FalloutRow } from './adminApi';

const labelOf = (row: FalloutRow): string =>
  pieceLabel({ piece_type: row.piece_type, type_id: row.type_id ?? 0, group_size: row.group_size });

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "It also deletes 3 pieces and 1 shipment:" — null when nothing else goes. */
export function falloutHeading(rows: readonly FalloutRow[]): string | null {
  if (rows.length === 0) return null;
  const shipments = rows.filter((r) => r.relation === 'shipment').length;
  const pieces = rows.length - shipments;
  const parts = [
    ...(pieces > 0 ? [plural(pieces, 'piece', 'pieces')] : []),
    ...(shipments > 0 ? [plural(shipments, 'shipment', 'shipments')] : []),
  ];
  return `It also deletes ${parts.join(' and ')}:`;
}

/** One line per row, in the server's order. A rider on a piece that also goes names that piece. */
export function falloutLines(rows: readonly FalloutRow[]): string[] {
  const units = new Map(rows.filter((r) => r.relation !== 'shipment').map((r) => [r.global_id, r]));
  return rows.map((row) => {
    if (row.relation === 'shipment') return row.detail ? `The shipment it is carrying: ${row.detail}` : 'The shipment it is carrying';
    const what = labelOf(row);
    const via = row.via_global_id == null ? undefined : units.get(row.via_global_id);
    switch (row.relation) {
      case 'stored':
        return `${what}, stored inside`;
      case 'worker':
        return `${what}, working here`;
      case 'aboard':
        return via ? `${what}, aboard ${labelOf(via)}` : `${what}, carried aboard`;
      default:
        return via ? `${what}, attached to ${labelOf(via)}` : `${what}, attached to it`;
    }
  });
}
