/**
 * unitGroups.ts — Troops and Space Fighters that combine into one piece (founder, 2026-12-16 —
 * `MILITARY_DESIGN.md` §8.1 R2-7):
 *
 *   "Troops should be able to combine into a larger troups that can move as one and attack as one.
 *   Damage done to it should take out the number of troops equivalent with the amount of damage.
 *   Same with space fighters. Up to four pieces would be a good limit."
 *   Answer (groups): "All members' damage, one attack" — 4 Troops attack once for 40.
 *
 * Round 3 (founder, 2026-12-16 — §9 R3-1, R3-2):
 *   "They should be on separate cells. To prevent abuse, they can only split once per interval."
 *   "the attacks left should always be pooled so no attack chance is lost."
 *   Answers: "Count ready members"; "On picked unit; split walks".
 *
 * A group is ONE `units` row whose `group_size` (1..4) says how many members it is. Its health is
 * pooled — full health is size × the type's `max_health`. Its `attacks_remaining` counts the
 * MEMBER-attacks left this interval (the refill sets num_attacks × size); its one attack fires every
 * member still ready and deals that many × the type's damage, with the reach and speed of one
 * member. The server (`combine_units`, `split_group`,
 * `apply_damage`, `attack_cell`) decides everything; the gates here are for SHOWING the right
 * options, and when the two disagree the server's sentence is what the player reads.
 *
 * Pure: no React, no three.js, no I/O. Deliberately free of `pieceNames` (which imports this for the
 * "×4" in every label), so the two cannot import each other.
 */
import type { Unit } from '../types';
import { axialDistance } from './hex';
import { isParked, isStored, unitState } from './militaryState';

/** The two unit types that combine ("Same with space fighters"). Game-rule identifiers. */
export const GROUP_TYPES: readonly string[] = ['Troops', 'Space Fighter'];

/** "Up to four pieces would be a good limit." */
export const MAX_GROUP_SIZE = 4;

/** True for a unit type that may form a group. */
export function canGroup(unitType: string | null | undefined): boolean {
  return typeof unitType === 'string' && GROUP_TYPES.includes(unitType);
}

/** A finite number, or 0 — game data arrives as numbers, but a missing column is null. */
const num = (value: unknown): number => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
};

/**
 * How many members a row is: its `group_size`, a whole number of at least 1. Anything else — a row
 * read before the column existed, a facility, a malformed value — is one piece.
 */
export function groupSizeOf(row: { group_size?: unknown } | null | undefined): number {
  const raw = row?.group_size;
  const n = typeof raw === 'string' && raw !== '' ? Number(raw) : raw;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : 1;
}

/** " ×4" after a group's name ("Troops #3 ×4"); nothing for a single unit. */
export function groupSuffix(size: number): string {
  return size > 1 ? ` ×${size}` : '';
}

/** The "×4" badge the board draws on a group; null for a single unit, which carries none. */
export function groupBadge(size: number): string | null {
  return size > 1 ? `×${size}` : null;
}

/** A group's full health: size × the type's `max_health` (pooled health, R2-7). */
export function pooledMaxHealth(size: number, typeMaxHealth: unknown): number {
  return Math.max(1, size) * num(typeMaxHealth);
}

/** What one attack by a group deals when every member is ready: size × the type's damage. */
export function groupDamage(size: number, typeDamage: unknown): number {
  return Math.max(1, size) * num(typeDamage);
}

/** "40 (4 × 10)" for a group's attack; "10" for one unit's. */
export function groupDamageText(size: number, typeDamage: unknown): string {
  const each = num(typeDamage);
  return size > 1 ? `${groupDamage(size, each)} (${size} × ${each})` : String(each);
}

// ── Ready members (R3-2, "Count ready members") ─────────────────────────────────────────────────

/**
 * How many members fire in the group's next attack: `attack_cell`'s k = least(size, attacks left),
 * never below 0. `attacksRemaining` counts member-attacks left this interval; null or missing is
 * the full count (the interval refill has not run yet), so every member is ready. A single unit: 1
 * while it has an attack left, else 0.
 */
export function readyMembers(size: number, attacksRemaining: number | null | undefined): number {
  const members = Math.max(1, Math.floor(size) || 1);
  if (attacksRemaining === null || attacksRemaining === undefined) return members;
  const left = Number(attacksRemaining);
  if (!Number.isFinite(left)) return members;
  return Math.max(0, Math.min(members, Math.floor(left)));
}

/** What the next attack deals: the ready members × the type's damage (R3-2). */
export function readyDamage(size: number, attacksRemaining: number | null | undefined, typeDamage: unknown): number {
  return readyMembers(size, attacksRemaining) * num(typeDamage);
}

/**
 * The next attack's damage in words: "40 (4 × 10)" when every member is ready, "20 (2 of 4 ready ×
 * 10)" when only some are, "10" for one unit.
 */
export function readyDamageText(size: number, attacksRemaining: number | null | undefined, typeDamage: unknown): string {
  const each = num(typeDamage);
  if (size <= 1) return String(each);
  const ready = readyMembers(size, attacksRemaining);
  if (ready >= size) return groupDamageText(size, each);
  return `${ready * each} (${ready} of ${size} ready × ${each})`;
}

/** "3 of 4 ready" for a group; null for a single unit, which shows its attacks left as before. */
export function readyLabel(size: number, attacksRemaining: number | null | undefined): string | null {
  return size > 1 ? `${readyMembers(size, attacksRemaining)} of ${size} ready` : null;
}

// ── Combining ───────────────────────────────────────────────────────────────────────────────────

/** The columns the combine rules read. Any unit row will do. */
export type GroupMember = Pick<
  Unit,
  'global_id' | 'unit_type' | 'nation_id' | 'is_active' | 'hosting' | 'inactive_facility' | 'planet_id' | 'q' | 'r'
> &
  Partial<Pick<Unit, 'arrives_interval' | 'group_size'>>;

/** The sentence for two units that are in neither place where units combine. */
export const COMBINE_WHERE =
  'To combine, both must stand on the same or touching cells of the board, or both be activated in the same Military Base.';

/** Two units on the board, further apart than touching cells (or in different frames). */
export const COMBINE_TOUCHING = 'They must stand on the same cell or touching cells. Move one next to the other first.';

/**
 * Why `b` cannot join `a` (`combine_units(a, b)`), or null when it can — the server's rules, in its
 * order: same nation, a type that groups, the same type, both standing alone (not a rider or
 * cargo), at most {@link MAX_GROUP_SIZE} together, both activated, and EITHER both on the board,
 * parked (§1), on the same or TOUCHING cells of one frame, OR both stored in the same base.
 *
 * Touching cells again (R3-1, founder 2026-12-16: "They should be on separate cells"): the group
 * stays on `a`'s cell (the unit the player started from). The abuse that once ruled this out — a
 * split and a combine chained to cross the board — is bounded by the once-per-interval split and the
 * walking split ({@link splitRefusal}).
 *
 * `nowInterval` is game time: a unit counts as moving only while its `arrives_interval` is ahead of
 * it ({@link isParked}). Without it only a unit with no arrival time stands — the cautious answer.
 */
export function combineRefusal(a: GroupMember, b: GroupMember, nowInterval: number | null): string | null {
  if (a.global_id === b.global_id) return 'Pick two different units to combine.';
  if (a.nation_id !== b.nation_id) return 'Only your own units combine.';
  if (!canGroup(a.unit_type) || !canGroup(b.unit_type)) return 'Only Troops and Space Fighters combine.';
  if (a.unit_type !== b.unit_type) return 'Only units of the same type combine.';
  if (a.hosting != null || b.hosting != null) return 'Only pieces standing on their own combine.';
  const total = groupSizeOf(a) + groupSizeOf(b);
  if (total > MAX_GROUP_SIZE) return `A group holds at most ${MAX_GROUP_SIZE}. Together they would make ${total}.`;
  if (a.is_active === false || b.is_active === false) return 'Both must be activated. Activate them in their base first.';

  const stateA = unitState(a);
  const stateB = unitState(b);
  if (stateA === 'placed' && stateB === 'placed') {
    if (!isParked(a, nowInterval) || !isParked(b, nowInterval)) return 'Both must have stopped moving.';
    if ((a.planet_id ?? null) !== (b.planet_id ?? null)) return COMBINE_TOUCHING;
    const apart = axialDistance({ q: a.q as number, r: a.r as number }, { q: b.q as number, r: b.r as number });
    return apart > 1 ? COMBINE_TOUCHING : null;
  }
  if (isStored(stateA) && isStored(stateB)) {
    return a.inactive_facility === b.inactive_facility
      ? null
      : 'They are stored in different Military Bases. Bring them into the same base first.';
  }
  return COMBINE_WHERE;
}

/**
 * The units `unit` could take in now (`combine_units(unit, other)`), in the order the player
 * numbered them. `unit` keeps its row, cell and label — the group stays on its cell; each partner's
 * row joins it there.
 */
export function combinePartners<U extends GroupMember>(unit: U, units: readonly U[], nowInterval: number | null): U[] {
  return units
    .filter((other) => combineRefusal(unit, other, nowInterval) === null)
    .sort((x, y) => x.global_id - y.global_id);
}

// ── Splitting ───────────────────────────────────────────────────────────────────────────────────

/** The columns the split rules read. */
export type SplitSubject = Pick<Unit, 'health' | 'hosting'> & Partial<Pick<Unit, 'group_size' | 'last_split_interval'>>;

/** What `split_group` says to a group that has split this interval already (R3-1). */
export const SPLIT_ONCE = 'This group already split this interval. It can split again next interval.';

/**
 * True when the group split in the interval `currentInterval` (`game_state.interval`) — a group may
 * split at most once per interval, and the members split off carry the same mark (R3-1: "they can
 * only split once per interval"). Without the interval nothing is known, and the server decides.
 */
export function splitThisInterval(
  unit: Partial<Pick<Unit, 'last_split_interval'>>,
  currentInterval: number | null | undefined,
): boolean {
  const mark = unit.last_split_interval;
  return typeof mark === 'number' && typeof currentInterval === 'number' && mark === currentInterval;
}

/**
 * How many members may split off (`split_group`'s `p_count`): 1 up to size − 1, and only as many as
 * leave the group behind with some health. The members split off take full health (count × the
 * type's `max_health`); the wound stays with the group left, which must keep more than 0. Empty for
 * a single unit, or one too wounded to give any away. A type with no health, or a health that is not
 * a number, does not limit it — the server decides.
 */
export function splitCounts(unit: SplitSubject, typeMaxHealth: unknown): number[] {
  const size = groupSizeOf(unit);
  const max = num(typeMaxHealth);
  const health = Number(unit.health);
  const counts: number[] = [];
  for (let count = 1; count < size; count += 1) {
    if (max <= 0 || !Number.isFinite(health) || health - count * max > 0) counts.push(count);
  }
  return counts;
}

/**
 * Why nothing can split off this unit now, or null when some can. `currentInterval` is
 * `game_state.interval`: a group that already split in it is refused ({@link SPLIT_ONCE}).
 */
export function splitRefusal(unit: SplitSubject, typeMaxHealth: unknown, currentInterval?: number | null): string | null {
  if (groupSizeOf(unit) <= 1) return 'A single unit has nothing to split off.';
  if (unit.hosting != null) return 'Only pieces standing on their own split.';
  if (splitThisInterval(unit, currentInterval)) return SPLIT_ONCE;
  if (splitCounts(unit, typeMaxHealth).length === 0) {
    return 'Its wounds are too deep to split any off: the members left behind would have no health.';
  }
  return null;
}
