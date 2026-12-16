/**
 * attackRecords.ts — the attacks on a nation's pieces, as its notification window lists them
 * (founder, 2026-12-15, Q2: "damage is done at once, but in the victims notification it can still
 * show a dispute option").
 *
 * Every hit is recorded in `combat_exchanges` (an ordinary attack by `attack_target`, a missile hit
 * by `resolve_strikes`), already resolved: the damage has landed. The victim may still DISPUTE it
 * (`dispute_attack`), which only flags it for the host (D25) — nothing is undone by itself.
 *
 * The notification the server sends about an attack is a separate `notifications` row that does
 * not name the attack record, so the Dispute button sits on the record itself, listed in the same
 * window.
 *
 * Pure: no React, no I/O.
 */
import type { CombatExchange, Facility, Settlement, Unit } from '../types';
import { facilityNameWithType, unitNameWithType } from '../lib/pieceNames';

/**
 * How many of the newest attacks on a nation the game reads (GameContext). Every hit is a record
 * and a war keeps adding them, and the read re-runs on every tick for every player, so it is
 * bounded to what the window can usefully list (review 2026-12-15, F8 — the free tier's egress is
 * the binding limit). Only the VICTIM's records are read: they are all this window shows.
 */
export const ATTACK_RECORDS_READ = 25;

/**
 * An attack record as read. The piece references are nullable in the table (a destroyed piece's
 * reference is cleared, and a record names one kind of victim only), and the table also carries
 * `created_at`; the shared `CombatExchange` type predates both, so they are widened here.
 */
export type AttackRecord = Omit<CombatExchange, 'aggressor_piece' | 'victim_unit' | 'victim_facility' | 'victim_settlement'> & {
  aggressor_piece: number | null;
  victim_unit: number | null;
  victim_facility: number | null;
  victim_settlement: number | null;
  created_at?: string | null;
};

/** The nation's own pieces, for naming what was hit. */
export interface OwnPieces {
  units: readonly Pick<Unit, 'global_id' | 'unit_type' | 'type_id' | 'custom_name'>[];
  facilities: readonly Pick<Facility, 'global_id' | 'facility_type' | 'type_id' | 'custom_name'>[];
  settlements: readonly Pick<Settlement, 'global_id' | 'settlement_type' | 'type_id' | 'name'>[];
}

/** The attacks on `nationId`'s pieces, newest first. None before the nation is known. */
export function attacksOnNation(records: readonly AttackRecord[] | null | undefined, nationId: string | null | undefined): AttackRecord[] {
  if (!nationId) return [];
  return (records ?? [])
    .filter((r) => r.victim_nation === nationId)
    .sort((a, b) => b.id - a.id);
}

/** "Mine (Settlement #2)" — a settlement as a list shows it. */
function settlementLabel(s: Pick<Settlement, 'settlement_type' | 'type_id' | 'name'>): string {
  const generated = `${s.settlement_type ?? 'Settlement'} #${s.type_id ?? '?'}`;
  const name = s.name?.trim();
  return name && name !== generated ? `${name} (${generated})` : generated;
}

const present = (v: number | null | undefined): v is number => v !== null && v !== undefined;

/**
 * What was hit, as the victim calls it, from the nation's own rows — or null when it is no longer
 * among them: it was destroyed (combat death deletes the row, and the record's reference to it is
 * cleared). {@link attackNotice} then falls back to the label the record kept.
 */
export function victimLabel(record: AttackRecord, own: OwnPieces): string | null {
  if (present(record.victim_unit)) {
    const u = own.units.find((x) => x.global_id === record.victim_unit);
    if (u) return unitNameWithType(u);
  }
  if (present(record.victim_facility)) {
    const f = own.facilities.find((x) => Number(x.global_id) === Number(record.victim_facility));
    if (f) return facilityNameWithType(f);
  }
  if (present(record.victim_settlement)) {
    const s = own.settlements.find((x) => Number(x.global_id) === Number(record.victim_settlement));
    if (s) return settlementLabel(s);
  }
  return null;
}

/** The attacker as the record names it: "Nation B's Bomber #2" (or just "Nation B" with no label). */
export function aggressorLabel(record: AttackRecord): string {
  const what = record.aggressor_label?.trim();
  const nation = record.aggressor_nation ? `Nation ${record.aggressor_nation}` : null;
  if (nation && what) return `${nation}'s ${what}`;
  return nation || what || 'Another nation';
}

/** One attack, as the window shows it. */
export interface AttackNotice {
  id: number;
  /** "Nation B's Bomber #2 hit your Tank #3 for 25 damage." */
  text: string;
  disputed: boolean;
  /** When it happened, ISO, when the record says. */
  at: string | null;
}

/** An attack record in words. */
export function attackNotice(record: AttackRecord, own: OwnPieces): AttackNotice {
  const damage = Number(record.damage);
  const amount = Number.isFinite(damage) ? ` for ${damage} damage` : '';
  const victim = victimLabel(record, own);
  // A destroyed piece is gone from the nation's rows, but the record kept its name when it was hit
  // (`record_combat_hit` writes `victim_label`) — "your Tank #3 (since destroyed)" (review, F10).
  const kept = record.victim_label?.trim();
  const yours = victim
    ? `your ${victim}`
    : kept
      ? `your ${kept} (since destroyed)`
      : 'one of your pieces (since destroyed)';
  return {
    id: record.id,
    text: `${aggressorLabel(record)} hit ${yours}${amount}.`,
    disputed: record.is_disputed === true,
    at: record.created_at ?? null,
  };
}
