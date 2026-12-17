/**
 * militaryRoster.ts — what the Military and Store screens list and offer under the founder's
 * military rules (2026-12-15, `MILITARY_DESIGN.md` §4 C1).
 *
 * The state model and the attach gate live in `src/lib/militaryState.ts`; this module only shapes
 * them for these two screens: which bases a unit may go to, the units in each base, what a stored
 * missile or radar could attach to, which Workers a Troops order can use up, and how a server answer reads.
 *
 * Every gate here is for SHOWING the right options. The server functions (`store_unit`,
 * `set_unit_active`, `attach_rider`, `detach_rider`, `create_order`)
 * re-check everything, and when they refuse, their sentence is what the player reads.
 *
 * Pure: no React, no I/O (the one async helper takes the call it makes as an argument).
 */
import type { Facility, HostingCompat, Unit, UnitType } from '../../types';
import { classifyRpcMessage, type RpcSeverity } from '../../lib/rpcStatus';
import { facilityName, facilityNameWithType, unitName } from '../../lib/pieceNames';
import { groupDamageText } from '../../lib/unitGroups';
import {
  LAUNCHER_RIDER_TYPES,
  LAUNCHER_TYPE,
  MILITARY_BASE_TYPE,
  WORKER_TYPE,
  canAttachLocally,
  compatRule,
  frameDistance,
  isMilitaryClass,
  isStored,
  unitState,
  type AttachCheck,
  type AttachContext,
  type UnitStateFields,
} from '../../lib/militaryState';

/** The unit type that converts into Troops (rule 10, default D9). Defined once, in militaryState. */
export { WORKER_TYPE };

// ── Server answers ──────────────────────────────────────────────────────────────────────────────

/** One action's outcome, as the status line shows it. */
export interface ActionStatus {
  tone: RpcSeverity;
  message: string;
}

/**
 * Drop the severity marker ("SUCCESS:", "CRITICAL ERROR:") a game RPC prefixes its answer with, for
 * DISPLAY only. Anything that is not a bare ALL-CAPS marker is part of the sentence and is kept.
 */
export function withoutMarker(text: string): string {
  const colon = text.indexOf(':');
  if (colon === -1) return text.trim();
  const marker = text.slice(0, colon).trim();
  if (!/^[A-Z ]+$/.test(marker)) return text.trim();
  return text.slice(colon + 1).trim();
}

/**
 * Turn an RPC's `{ data, error }` into a status line. A raised exception (`error`) is the server's
 * player-facing sentence and is shown as it is; otherwise the payload's severity comes from
 * `classifyRpcMessage`. `fallback` is used only when the server said nothing (e.g. a `void` call).
 */
export function actionStatus(
  data: unknown,
  error: { message?: string } | null | undefined,
  fallback: string,
): ActionStatus {
  if (error) return { tone: 'error', message: error.message || 'The server refused it.' };
  const tone = classifyRpcMessage(data);
  const text = typeof data === 'string' ? withoutMarker(data) : '';
  return { tone, message: text.length > 0 ? text : fallback };
}

// ── Military Bases ──────────────────────────────────────────────────────────────────────────────

/** The nation's own Military Bases, in the order the player numbered them (`type_id`). */
export function ownBases(facilities: readonly Facility[]): Facility[] {
  return facilities
    .filter((f) => f.facility_type === MILITARY_BASE_TYPE)
    .sort((a, b) => Number(a.type_id) - Number(b.type_id));
}

/** A base as a picker offers it. */
export interface BaseOption {
  id: number;
  label: string;
  /** Why it cannot be picked; absent when it can. */
  unavailable?: string;
}

const isOnBoard = (f: Pick<Facility, 'q' | 'r'>): boolean => Number.isInteger(f.q) && Number.isInteger(f.r);

/**
 * Bases a unit can be STORED in now (`store_unit`): the base must be switched on and on the board.
 * The ones that are not are still listed, marked, so the player sees why a base is missing.
 */
export function storageBaseOptions(facilities: readonly Facility[]): BaseOption[] {
  return ownBases(facilities).map((f) => {
    const label = facilityNameWithType(f);
    if (!f.is_active) return { id: Number(f.global_id), label, unavailable: 'inactive' };
    if (!isOnBoard(f)) return { id: Number(f.global_id), label, unavailable: 'not on the board' };
    return { id: Number(f.global_id), label };
  });
}

// ── Storing from the Active Units table (R3-10) ─────────────────────────────────────────────────
// Founder, 2026-12-16: "For a piece on the board to be put into a base, it must be in a cell
// touching the base. From there, it can be stored as an active or dormant unit."

/**
 * The bases a unit can go into from where it is now (`store_unit`'s D2 rule):
 *   - a unit ON THE BOARD: only your bases that are switched on, on the board, on the same planet,
 *     and on its own cell or a touching one (hex distance ≤ 1). Bases that do not qualify are left
 *     out, not listed disabled — the founder's rule is about where the unit stands.
 *   - a unit NOT PLACED YET: every base, as {@link storageBaseOptions} lists them (one that is
 *     switched off or not on the board is listed, marked, so the player sees why).
 *   - anything else (already in a base, riding a host): none.
 * Loans are not known here; the server refuses a borrowed base with its own sentence.
 */
export function storeBaseChoices(
  unit: Pick<Unit, 'planet_id' | 'q' | 'r' | 'inactive_facility' | 'hosting' | 'is_active'>,
  facilities: readonly Facility[],
): BaseOption[] {
  const state = unitState(unit);
  if (state === 'roster') return storageBaseOptions(facilities);
  if (state !== 'placed') return [];
  return storageBaseOptions(facilities).filter((o) => {
    if (o.unavailable) return false;
    const base = facilities.find((f) => Number(f.global_id) === o.id);
    if (!base || base.planet_id == null || unit.planet_id == null) return false;
    return frameDistance(unit, base) <= 1;
  });
}

/**
 * Bases a NEW unit can be sent to — a store build (`create_order … p_base_id`) or converted Troops.
 * The server only asks that it is your Military Base, so none is refused here.
 */
export function deliveryBaseOptions(facilities: readonly Facility[]): BaseOption[] {
  return ownBases(facilities).map((f) => ({ id: Number(f.global_id), label: facilityNameWithType(f) }));
}

/** One base and what is in it. */
export interface BaseGroup {
  baseId: number;
  /** The base row, or null when a unit names a base this nation no longer has. */
  base: Facility | null;
  /** Units stored in the base, dormant or activated, oldest first. */
  stored: Unit[];
  /** Riders attached to the base itself (a Defense Radar, rule 2). */
  baseRiders: Unit[];
}

/**
 * Every own base with the units stored in it, plus a group for any base a stored unit names that is
 * not among the nation's facilities (lost or given away), so a stored unit is never hidden.
 */
export function groupStoredByBase(units: readonly Unit[], facilities: readonly Facility[]): BaseGroup[] {
  const groups = new Map<number, BaseGroup>();
  for (const base of ownBases(facilities)) {
    const baseId = Number(base.global_id);
    groups.set(baseId, { baseId, base, stored: [], baseRiders: [] });
  }
  const groupFor = (baseId: number): BaseGroup => {
    let g = groups.get(baseId);
    if (!g) {
      g = { baseId, base: null, stored: [], baseRiders: [] };
      groups.set(baseId, g);
    }
    return g;
  };
  for (const u of units) {
    if (isStored(unitState(u)) && u.inactive_facility != null) {
      groupFor(Number(u.inactive_facility)).stored.push(u);
    } else if (u.hosting === 'attachment' && u.host_facility != null && groups.has(Number(u.host_facility))) {
      groups.get(Number(u.host_facility))!.baseRiders.push(u);
    }
  }
  for (const g of groups.values()) g.stored.sort((a, b) => a.global_id - b.global_id);
  return [...groups.values()];
}

/** The rider units attached to one host, by id (the board's `riders` column only has counts). */
export function attachedRiders(units: readonly Unit[], host: { kind: 'unit' | 'facility'; id: number }): Unit[] {
  return units
    .filter((u) => u.hosting === 'attachment' && (host.kind === 'unit' ? u.host_unit : u.host_facility) === host.id)
    .sort((a, b) => a.global_id - b.global_id);
}

/** "Cruise Missile ×2, Defense Radar" — the riders a unit carries, for its row. */
export function riderSummary(riders: readonly Pick<Unit, 'unit_type'>[]): string {
  const counts = new Map<string, number>();
  for (const r of riders) counts.set(r.unit_type, (counts.get(r.unit_type) ?? 0) + 1);
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([type, n]) => (n > 1 ? `${type} ×${n}` : type))
    .join(', ');
}

// ── Attaching inside a base (rule 4a, rule 2) ───────────────────────────────────────────────────

/** A host a stored rider could attach to, with whether it may right now. */
export interface AttachCandidate {
  key: string;
  kind: 'unit' | 'facility';
  id: number;
  label: string;
  check: AttachCheck;
}

/** Everything {@link attachCandidates} reads. */
export interface CandidateContext extends AttachContext {
  facilities: readonly Facility[];
  units: readonly Unit[];
}

/**
 * The hosts a rider stored in a base could attach to from the Military screen: the other units in
 * the same base whose type takes it (path a), the base itself for a radar (path e), and the nation's
 * Launchers for a missile (path d — it must be linked to the base). Only hosts that could EVER take
 * the rider are listed; each carries {@link canAttachLocally}'s answer, so a host that cannot take it
 * yet says why ("Activate the host first.", "That Launcher is not linked…").
 */
export function attachCandidates(rider: Unit, ctx: CandidateContext): AttachCandidate[] {
  const baseId = rider.inactive_facility;
  if (baseId == null) return [];
  const out: AttachCandidate[] = [];

  for (const u of ctx.units) {
    if (u.global_id === rider.global_id || u.inactive_facility !== baseId || !isStored(unitState(u))) continue;
    if (!compatRule(ctx.compat, u.unit_type, rider.unit_type)) continue;
    out.push({
      key: `unit:${u.global_id}`,
      kind: 'unit',
      id: u.global_id,
      label: unitName(u),
      check: canAttachLocally(rider, { kind: 'unit', unit: u }, ctx),
    });
  }

  for (const f of ctx.facilities) {
    const isOwnBase = Number(f.global_id) === Number(baseId) && f.facility_type === MILITARY_BASE_TYPE;
    const isLauncher = f.facility_type === LAUNCHER_TYPE;
    if (!isOwnBase && !isLauncher) continue;
    if (!compatRule(ctx.compat, f.facility_type, rider.unit_type)) continue;
    out.push({
      key: `facility:${f.global_id}`,
      kind: 'facility',
      id: Number(f.global_id),
      label: isOwnBase ? `${facilityNameWithType(f)} (this base)` : facilityNameWithType(f),
      check: canAttachLocally(rider, { kind: 'facility', facility: f }, ctx),
    });
  }
  return out;
}

/**
 * True when the attach choices for this rider include a Launcher, so the stored trading links have
 * to be read to know whether it is linked to the base (path d). Nothing else needs the links, so the
 * Military screen only reads them in that case.
 */
export function needsLinks(rider: Pick<Unit, 'unit_type'>, facilities: readonly Facility[], compat: readonly HostingCompat[]): boolean {
  if (!LAUNCHER_RIDER_TYPES.includes(rider.unit_type)) return false;
  return facilities.some(
    (f) => f.facility_type === LAUNCHER_TYPE && compatRule(compat, LAUNCHER_TYPE, rider.unit_type) != null,
  );
}

// ── Which table a unit belongs to ───────────────────────────────────────────────────────────────

/**
 * True when a unit's TYPE is a cargo carrier rather than a combat asset.
 *
 * This is the single rule that decides whether a unit belongs to the combat table or to
 * the Shipping Fleet in Economy → Shipments. It is deliberately the same
 * `is_shipment_enabled` flag those surfaces use, so a unit cannot fall between them and
 * vanish from both. An unknown type is treated as NOT shipping — a unit we cannot classify
 * is better shown among combat units than silently hidden everywhere.
 */
export function isShippingUnit(
  unit: { unit_type: string },
  unitTypes: readonly { unit_type: string; is_shipment_enabled?: boolean }[],
): boolean {
  return !!unitTypes.find(t => t.unit_type === unit.unit_type)?.is_shipment_enabled;
}

// ── Storing, converting ─────────────────────────────────────────────────────────────────────────

/** True when a unit of this type may be stored in a base or built straight into one (default D8). */
export function canGoToBase(unitType: string, unitTypes: readonly UnitType[]): boolean {
  return isMilitaryClass(unitTypes.find((t) => t.unit_type === unitType));
}

/**
 * The Workers a factory order can use up (Troops: 1 Worker -> 2 Troops). Founder, 2026-12-17: "the
 * worker should not be currently placed in a facility, but it is fine if they were before" — any
 * Worker not working at a facility right now, wherever it is. The server (`create_order`) picks
 * which one and checks again; this only decides whether the card can be bought.
 */
export function freeWorkers(units: readonly Unit[]): Unit[] {
  return units.filter((u) => u.unit_type === WORKER_TYPE && u.worked_facility == null);
}

/** One unit's result in a "store these in a base" batch. */
export interface StoreOutcome {
  unitId: number;
  label: string;
  ok: boolean;
  message: string;
}

/**
 * Store several units, one `store_unit` call each (or deactivate them, one `set_unit_active` call
 * each — the same loop), IN ORDER, never stopping at a failure: each unit
 * may be refused for its own reason (too far from the base, still moving), and the player is told
 * which. `store` may resolve `{ data, error }` or throw; both are recorded.
 */
export async function storeEach(
  units: readonly Pick<Unit, 'global_id' | 'unit_type' | 'type_id' | 'custom_name'>[],
  store: (unitId: number) => PromiseLike<{ data?: unknown; error?: { message?: string } | null }>,
  /** What a success with no sentence from the server reads as (default: "… is in the base."). */
  fallback: (label: string) => string = (label) => `${label} is in the base.`,
): Promise<StoreOutcome[]> {
  const out: StoreOutcome[] = [];
  for (const u of units) {
    const label = unitName(u);
    try {
      const { data, error } = await store(u.global_id);
      const status = actionStatus(data, error, fallback(label));
      out.push({ unitId: u.global_id, label, ok: status.tone === 'success', message: status.message });
    } catch (err) {
      out.push({ unitId: u.global_id, label, ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

/**
 * Why a DORMANT Troops or Space Fighter in a base offers no Combine or Split (R3-9, founder
 * 2026-12-16: combining and splitting in a base is "fine as long as they are activated in the
 * base"). `combine_units` and `split_group` refuse a dormant one too.
 */
export function groupNeedsActivation(u: Pick<Unit, 'unit_type' | 'group_size'>): string {
  const these = (u.group_size ?? 1) > 1 ? `these ${u.unit_type}` : `this ${u.unit_type}`;
  return `To combine or split, activate ${these} in the base first.`;
}

// ── A base's own card on the board (founder, 2026-12-16) ────────────────────────────────────────
// "clicking on the military base on the board should show what its holding and allow you to
// activate/deactivate right from there".

/** How many pieces a base holds, and how many of them are dormant or activated. */
export interface StoredCounts {
  total: number;
  dormant: number;
  active: number;
}

/**
 * Count a base's stored pieces. A group (Troops ×4) is ONE piece here — it is one row, moves and is
 * activated as one — its size is shown on its own line.
 */
export function storedCounts(stored: readonly UnitStateFields[]): StoredCounts {
  let dormant = 0;
  let active = 0;
  for (const u of stored) {
    const state = unitState(u);
    if (state === 'stored_dormant') dormant += 1;
    else if (state === 'stored_active') active += 1;
  }
  return { total: dormant + active, dormant, active };
}

/** "4 stored: 3 dormant, 1 active", or "Nothing stored here." */
export function storedCountsText(c: StoredCounts): string {
  if (c.total === 0) return 'Nothing stored here.';
  return `${c.total} stored: ${c.dormant} dormant, ${c.active} active`;
}

/** The pieces stored in ONE base, oldest first (empty for a base that holds nothing). */
export function storedInBase(units: readonly Unit[], facilities: readonly Facility[], baseId: number): Unit[] {
  return groupStoredByBase(units, facilities).find((g) => g.baseId === baseId)?.stored ?? [];
}

// ── The Military page's rows (founder, 2026-12-16 redesign) ─────────────────────────────────────

/**
 * A unit's stats as one short line under its name: "Damage 12 · Range 2 · Speed 2". A stat a type
 * does not have (a radar's damage, a missile's speed of 0) is left out rather than shown as 0. A
 * group shows its whole damage ("Damage 40 (4 × 10)"). Attacks per interval are not here: the ⚔
 * marks in the row show them. Max health is not here: the health column shows it.
 */
export function unitStatLine(
  stats: Pick<UnitType, 'damage' | 'attack_range' | 'speed'> | undefined,
  groupSize = 1,
): string | null {
  if (!stats) return null;
  const parts: string[] = [];
  if (Number(stats.damage) > 0) parts.push(`Damage ${groupDamageText(groupSize, stats.damage)}`);
  if (Number(stats.attack_range) > 0) parts.push(`Range ${stats.attack_range}`);
  if (Number(stats.speed) > 0) parts.push(`Speed ${stats.speed}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** The bases a unit on the board stands next to and could be stored in, by name. */
export function nearbyBaseNames(
  unit: Pick<Unit, 'planet_id' | 'q' | 'r' | 'inactive_facility' | 'hosting' | 'is_active'>,
  facilities: readonly Facility[],
): string[] {
  if (unitState(unit) !== 'placed') return [];
  return storeBaseChoices(unit, facilities).map((o) => {
    const base = facilities.find((f) => Number(f.global_id) === o.id);
    return base ? facilityName(base) : o.label;
  });
}

/**
 * The "Store in …" menu item for a unit, or null when it must not be offered at all (founder,
 * 2026-12-16: a piece on the board gets no "Store in base" "unless they are parked in a cell next
 * to a base"). Next to exactly one base it names it ("Store in Fort Ada"); a unit not placed yet,
 * or one touching two bases, gets "Store in a base" and picks in the window. Military units only.
 */
export function storeMenuLabel(
  unit: Pick<Unit, 'unit_type' | 'planet_id' | 'q' | 'r' | 'inactive_facility' | 'hosting' | 'is_active'>,
  facilities: readonly Facility[],
  unitTypes: readonly UnitType[],
): string | null {
  if (!canGoToBase(unit.unit_type, unitTypes)) return null;
  const state = unitState(unit);
  if (state === 'roster') return ownBases(facilities).length > 0 ? 'Store in a base' : null;
  if (state !== 'placed') return null;
  const near = nearbyBaseNames(unit, facilities);
  if (near.length === 0) return null;
  return near.length === 1 ? `Store in ${near[0]}` : 'Store in a base';
}
