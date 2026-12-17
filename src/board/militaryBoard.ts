/**
 * militaryBoard.ts — what the board offers a player under the founder's military rules
 * (2026-12-15): the verbs on a piece's card, and the choices behind each picker.
 *
 *   Rule 3: a missile, ICBM or radar on its own can only be attached to a valid host, or shipped.
 *   Rule 4: it attaches when both are activated in one base, when they stand in touching cells,
 *           or when a carrier delivers it to the host ("attach this shipment").
 *   Rule 5: detaching on a planet puts the rider "in the closest adjacent cell possible"; in space
 *           only onto a shipping vehicle in an adjacent cell. A radar on a Military Base may instead
 *           go back into that base's storage (founder, 2026-12-16: "Let's give an option for
 *           either" — R2-5, `detach_radar_to_base`).
 *   Default D2: a placed unit goes back into a Military Base only from a cell touching the base.
 *   R2-7 (founder, 2026-12-16): Troops (and Space Fighters) "combine into a larger troups that can
 *           move as one and attack as one … Up to four pieces" — `combine_units` with a unit of the
 *           same type on the SAME cell, and `split_group` onto a touching cell (a walk) or the group's
 *           own cell (20261216103000).
 *
 * Every choice here is for SHOWING the right options. The server (`attach_rider`, `detach_rider`,
 * `detach_radar_to_base`, `load_piece`, `unload_piece`, `store_unit`, `combine_units`,
 * `split_group` and the `check_unit_hosting` trigger) decides; when the
 * two disagree, its sentence is what the player reads. The rules this mirrors live in
 * `src/lib/militaryState.ts` — this module only puts them in the board's terms (board rows, the
 * viewer's own rows, painted terrain) and words the result.
 *
 * Cells are never named by coordinates (founder: hidden in all cases): a cell is "Cell 2 — next to
 * Tier I Factory #1", and the board glows it so it can be clicked.
 *
 * Pure: no React, no three.js, no I/O.
 */
import type { Facility, HostingCompat, Unit, UnitType } from '../types';
import { assetRefForKey, type PackManifest } from '../lib/assetResolver';
import { findLoadout } from '../lib/loadouts';
import type { Axial } from '../lib/hex';
import { axialDistance, axialNeighbors } from '../lib/hex';
import type { PlanetMap } from '../lib/mapData';
import { isWater } from '../lib/terrain';
import { unitLevel, type AttackLevel } from '../lib/attackLevels';
import {
  MILITARY_BASE_TYPE,
  RADAR_TYPE,
  attachRefusal,
  canAttachLocally,
  closestFreeCells,
  detachCells,
  frameDistance,
  isMilitaryClass,
  isParked,
  isRiderType,
  isStored,
  occupiedCellsOn,
  ridersOn,
  unitState,
} from '../lib/militaryState';
import { PIECE_CATEGORY, type BoardPieceRow, type LivePiece } from './livePieces';
import { adjacentStructure } from './shipmentRouting';
import { layerAt } from './placementModel';
import {
  MAX_GROUP_SIZE,
  canGroup,
  combinePartners,
  groupSizeOf,
  groupSuffix,
  splitCounts,
  splitRefusal,
} from '../lib/unitGroups';

// ── What the server is asked ────────────────────────────────────────────────────────────────────

/**
 * One call to a military RPC, with exactly the named arguments its fixed signature takes
 * (`MILITARY_DESIGN.md` §3). Arguments a call does not need are left out, so the server's defaults
 * apply. Type aliases rather than interfaces so each `args` passes straight to `supabase.rpc`.
 */
export type MilitaryCall =
  | { fn: 'attach_rider'; args: { p_rider_id: number; p_host_kind: 'unit' | 'facility'; p_host_id: number } }
  | { fn: 'load_piece'; args: { p_piece_id: number; p_carrier_id: number } }
  | {
      fn: 'detach_rider';
      args:
        | { p_rider_id: number }
        | { p_rider_id: number; p_planet_id: string; p_q: number; p_r: number; p_layer: number }
        | { p_rider_id: number; p_carrier_id: number };
    }
  | { fn: 'detach_radar_to_base'; args: { p_rider_id: number } }
  | {
      fn: 'unload_piece';
      args:
        | { p_piece_id: number; p_mode: 'place'; p_planet_id: string; p_q: number; p_r: number; p_layer: number }
        | { p_piece_id: number; p_mode: 'store' | 'attach'; p_target_kind: 'unit' | 'facility'; p_target_id: number };
    }
  // R3-10: into the base activated (p_active true) or dormant (false, the server's default).
  | { fn: 'store_unit'; args: { p_unit_id: number; p_base_id: number; p_active: boolean } }
  | { fn: 'combine_units'; args: { p_unit_id: number; p_other_id: number } }
  | {
      fn: 'split_group';
      args:
        | { p_unit_id: number; p_count: number }
        | { p_unit_id: number; p_count: number; p_planet_id: string | null; p_q: number; p_r: number };
    };

// ── Pickers ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The choices a player makes on the board — attach, load, detach and unload (rules 3, 4, 5), and
 * combine and split a group (R2-7). Each is also a board mode.
 */
export type MilitaryVerb = 'attach' | 'load' | 'detach' | 'unload' | 'combine' | 'split';

const MILITARY_VERBS: readonly string[] = ['attach', 'load', 'detach', 'unload', 'combine', 'split'];

/** True for a board mode that is one of the military pickers. */
export function isMilitaryVerb(mode: string): mode is MilitaryVerb {
  return MILITARY_VERBS.includes(mode);
}

/** Which picker is open, and for which of the player's units. Everything else is derived. */
export interface PickerSubject {
  verb: MilitaryVerb;
  /**
   * The rider being attached or detached, the piece being loaded or unloaded, or the unit or group
   * being combined or split.
   */
  pieceId: number;
  /** Split only: how many members split off. Absent = 1 (the smallest split). */
  count?: number;
}

/** A board place: a planet cell, or (`planetId` null) a cell of open space. */
export interface BoardSpot {
  planetId: string | null;
  q: number;
  r: number;
}

/** One thing the player can pick: a cell, a host, a carrier or a base. */
export interface PickOption {
  /** Unique within its picker. */
  key: string;
  /** The heading it is listed under. */
  group: string;
  label: string;
  /** What the confirm button says when this option is chosen. */
  confirm: string;
  /** Where it is on the board: the cell to glow, and to click. */
  at: BoardSpot;
  /** The piece a click on the board matches it by. Absent for a bare cell. */
  piece?: { kind: 'unit' | 'facility'; id: number };
  call: MilitaryCall;
}

/** An open picker: what is being decided, and every choice there is. */
export interface Picker {
  verb: MilitaryVerb;
  title: string;
  instructions: string;
  options: PickOption[];
  /** Why there is nothing to pick, in words. Null whenever there are options. */
  empty: string | null;
  /**
   * Split only: how many members split off, chosen beside the cells — the counts on offer, and the
   * one every option's call carries now.
   */
  count?: { label: string; value: number; choices: number[] };
}

/** What every builder here reads. */
export interface MilitaryContext {
  /** The signed-in nation. */
  nationId: string | null;
  /** The viewer's OWN rows: every rider, cargo piece, host, carrier and base a verb can touch. */
  units: readonly Unit[];
  facilities: readonly Facility[];
  unitTypes: readonly UnitType[];
  compat: readonly HostingCompat[];
  /** Every placed piece, every nation (`board_pieces`) — what stands where. */
  boardRows: readonly BoardPieceRow[];
  /** A planet's terrain with the host's painted labels applied, or null when the board has none. */
  mapFor: (planetId: string) => PlanetMap | null;
  /**
   * The cells of a planet the host has PAINTED as water — the only water the server knows
   * (`planet_cells`, terrain 'ocean'). `mapFor` also carries water the art suggests but nobody
   * painted, which the server cannot see; the detach picker needs both to agree with
   * `detach_rider` (see {@link detachPicker}). Absent = nothing painted.
   */
  paintedWaterFor?: (planetId: string) => readonly Axial[];
  /**
   * Game time now (`gameTime()`): a piece whose arrival time has passed is standing — it arrived,
   * or stopped short of a blocked cell (`isParked`). Absent = only a piece with no arrival time
   * counts as standing, and every unit with one blocks its cell (the cautious answers).
   */
  now?: () => number;
  /**
   * True for a cell of OPEN SPACE on the board (`board_is_space_cell`). A group in open space splits
   * onto its own cell or a touching one of open space. Absent = only its own cell is offered there.
   */
  isSpaceCell?: (q: number, r: number) => boolean;
  /**
   * The interval counter now (`game_state.interval`): a group that split in it may not split again
   * until the next one (R3-1). Absent = not known here; the server decides.
   */
  interval?: number | null;
}

// ── Names ───────────────────────────────────────────────────────────────────────────────────────

/**
 * "Cruise Missile #3" — the dashboard's numbering, or the player's own name for it. A group says how
 * many it is: "Troops #3 ×4" (R2-7).
 */
export function unitName(
  u: Pick<Unit, 'custom_name' | 'unit_type' | 'type_id' | 'global_id'> & Partial<Pick<Unit, 'group_size'>>,
): string {
  return `${u.custom_name || `${u.unit_type} #${u.type_id ?? u.global_id}`}${groupSuffix(groupSizeOf(u))}`;
}

/** "Military Base #1" — the dashboard's numbering, or the player's own name for it. */
export function facilityName(f: Pick<Facility, 'custom_name' | 'facility_type' | 'type_id' | 'global_id'>): string {
  return f.custom_name || `${f.facility_type} #${f.type_id ?? f.global_id}`;
}

/** A board row in words: yours by its number, a rival's by its nation; a group with its "×4". */
function rowName(ctx: MilitaryContext, row: BoardPieceRow): string {
  const size = groupSuffix(row.kind === 'unit' ? groupSizeOf(row) : 1);
  if (row.nation !== ctx.nationId) return `${row.type_key ?? row.kind}${size} (Nation ${row.nation ?? '?'})`;
  if (row.kind === 'facility') {
    const f = ctx.facilities.find((x) => x.global_id === row.id);
    if (f) return facilityName(f);
  }
  return `${row.type_key ?? row.kind} #${row.type_id ?? row.id}${size}`;
}

// ── Small reads ─────────────────────────────────────────────────────────────────────────────────

const ownUnit = (ctx: MilitaryContext, id: number | null | undefined): Unit | undefined =>
  id == null ? undefined : ctx.units.find((u) => u.global_id === id && u.nation_id === ctx.nationId);

const ownFacility = (ctx: MilitaryContext, id: number | null | undefined): Facility | undefined =>
  id == null ? undefined : ctx.facilities.find((f) => f.global_id === id && f.owner_nation === ctx.nationId);

const typeOf = (ctx: MilitaryContext, unitType: string | null | undefined): UnitType | undefined =>
  ctx.unitTypes.find((t) => t.unit_type === unitType);

/** Game time now, or null when the board did not say. */
const nowOf = (ctx: MilitaryContext): number | null => ctx.now?.() ?? null;

/** On the board and not on its way — what every verb here needs of a piece that stands somewhere. */
const standing = (ctx: MilitaryContext, u: Unit): boolean => unitState(u) === 'placed' && isParked(u, nowOf(ctx));

const hasCell = (p: { q: number | null; r: number | null }): boolean => Number.isInteger(p.q) && Number.isInteger(p.r);

/** The pieces a carrier holds as CARGO (missiles, ICBMs, radars) — the viewer's own rows. */
export function cargoPieces(carrierId: number, units: readonly Unit[]): Unit[] {
  return units
    .filter((u) => u.hosting === 'cargo' && u.host_unit === carrierId)
    .sort((a, b) => a.unit_type.localeCompare(b.unit_type) || a.global_id - b.global_id);
}

/** The riders attached to a host — the viewer's own rows (a rider is always its host's nation's). */
export function attachedRiders(host: { kind: string; id: number }, units: readonly Unit[]): Unit[] {
  return units
    .filter(
      (u) =>
        u.hosting === 'attachment' &&
        (host.kind === 'unit' ? u.host_unit === host.id : host.kind === 'facility' && u.host_facility === host.id),
    )
    .sort((a, b) => a.unit_type.localeCompare(b.unit_type) || a.global_id - b.global_id);
}

/** A carrier: `unit_types.is_shipment_enabled` (default D6). */
function isCarrier(ctx: MilitaryContext, u: Unit): boolean {
  return !!typeOf(ctx, u.unit_type)?.is_shipment_enabled;
}

/** Room for one more piece aboard: under `cargo_capacity` when it is set (Plane 1), else no limit. */
function hasRoom(ctx: MilitaryContext, carrier: Unit): boolean {
  const cap = typeOf(ctx, carrier.unit_type)?.cargo_capacity;
  if (typeof cap !== 'number') return true;
  return cargoPieces(carrier.global_id, ctx.units).length < cap;
}

/**
 * The level a STANDING unit is at — the ground or the air (`unitLevel`, the server's
 * `board_unit_level`): open space is all air; a flyer held mid-air (a paused flight) is in the air.
 * Only for a unit that is not on its way (`standing`); a moving one is not on a cell to hand over to.
 */
function standingLevel(ctx: MilitaryContext, u: Unit): AttackLevel {
  const held = u.departed_interval == null && u.arrives_interval == null ? u.route : null;
  return unitLevel({
    domain: typeOf(ctx, u.unit_type)?.domain,
    inOpenSpace: u.planet_id == null,
    moving: false,
    heldRoute: held,
  });
}

/** A missile, ICBM, radar or warhead (`unit_types.class` 'Projectile', the server's `is_projectile_type`). */
function isProjectile(ctx: MilitaryContext, unitType: string | null | undefined): boolean {
  return typeOf(ctx, unitType)?.class === 'Projectile';
}

/** A placed, switched-on Military Base of the viewer's. */
function isUsableBase(f: Facility): boolean {
  return f.facility_type === MILITARY_BASE_TYPE && f.is_active !== false && hasCell(f) && typeof f.planet_id === 'string';
}

/**
 * True for a unit that may be moved by itself: not a missile, ICBM or radar (rule 3: "they are
 * not allowed to move on their own"), and actually on the board rather than in a base, on a host or
 * aboard a carrier. `unit` is the viewer's own row when there is one; without it only the type is known.
 */
export function canMoveOnItsOwn(
  unit: Pick<Unit, 'q' | 'inactive_facility' | 'hosting' | 'is_active'> | undefined,
  typeKey: string | null,
  compat: readonly HostingCompat[],
): boolean {
  if (isRiderType(compat, typeKey)) return false;
  return !unit || unitState(unit) === 'placed';
}

// ── Cells ───────────────────────────────────────────────────────────────────────────────────────

/**
 * The free cells as close to `center` as possible on `planetId` (rule 5, default D5), or within
 * `maxDistance` of it. "Free" is the server's: no facility or settlement there, no parked unit
 * there, and not water — a missile cannot rest on the sea.
 */
function freeCellsAround(ctx: MilitaryContext, planetId: string, center: Axial, maxDistance?: number): Axial[] {
  const map = ctx.mapFor(planetId);
  if (!map) return [];
  return closestFreeCells(center, occupiedCellsOn(ctx.boardRows, planetId, nowOf(ctx)), waterTiles(map), map.tiles, maxDistance);
}

/** Every tile a piece cannot rest on: water (painted or not) and the void between planets. */
const waterTiles = (map: PlanetMap): Axial[] => map.tiles.filter((t) => isWater(t.type) || t.type === 'space');

/** Cells as options, numbered in a stable order and named by what stands beside them. */
function cellOptions(
  ctx: MilitaryContext,
  planetId: string,
  cells: readonly Axial[],
  group: string,
  confirm: string,
  keyPrefix: string,
  call: (cell: Axial, layer: number) => MilitaryCall,
): PickOption[] {
  const map = ctx.mapFor(planetId);
  return cells.map((c, i) => {
    const near = adjacentStructure(ctx.boardRows, planetId, c);
    return {
      key: `${keyPrefix}cell:${c.q},${c.r}`,
      group,
      label: `Cell ${i + 1} — ${near ? `next to ${rowName(ctx, near)}` : 'open ground'}`,
      confirm,
      at: { planetId, q: c.q, r: c.r },
      call: call(c, map ? layerAt(map, c.q, c.r) : 0),
    };
  });
}

const unitSpot = (u: Unit): BoardSpot => ({ planetId: u.planet_id ?? null, q: u.q as number, r: u.r as number });
const facilitySpot = (f: Facility): BoardSpot => ({ planetId: f.planet_id ?? null, q: f.q as number, r: f.r as number });

// ── Attach (rule 4b) ────────────────────────────────────────────────────────────────────────────

const ATTACH_GROUP = 'Hosts in touching cells';

/**
 * Attach a standalone placed rider to a host of yours in a touching cell (rule 4b, D4: the same
 * cell counts). Only hosts `canAttachLocally` accepts are offered — the pairing, the room left and
 * one-missile-kind-at-a-time all checked — so the list never offers a refusal.
 */
export function attachPicker(riderId: number, ctx: MilitaryContext): Picker | null {
  const rider = ownUnit(ctx, riderId);
  if (!rider || !isRiderType(ctx.compat, rider.unit_type)) return null;
  const actx = { nationId: ctx.nationId, compat: ctx.compat, units: ctx.units, nowInterval: nowOf(ctx) };
  const options: PickOption[] = [];
  for (const u of ctx.units) {
    if (u.global_id === rider.global_id || unitState(u) !== 'placed' || frameDistance(rider, u) > 1) continue;
    if (!canAttachLocally(rider, { kind: 'unit', unit: u }, actx).ok) continue;
    options.push({
      key: `unit:${u.global_id}`, group: ATTACH_GROUP, label: unitName(u), confirm: 'Attach it',
      at: unitSpot(u), piece: { kind: 'unit', id: u.global_id },
      call: { fn: 'attach_rider', args: { p_rider_id: rider.global_id, p_host_kind: 'unit', p_host_id: u.global_id } },
    });
  }
  for (const f of ctx.facilities) {
    if (f.owner_nation !== ctx.nationId || frameDistance(rider, f) > 1) continue;
    if (!canAttachLocally(rider, { kind: 'facility', facility: f }, actx).ok) continue;
    options.push({
      key: `facility:${f.global_id}`, group: ATTACH_GROUP, label: facilityName(f), confirm: 'Attach it',
      at: facilitySpot(f), piece: { kind: 'facility', id: f.global_id },
      call: { fn: 'attach_rider', args: { p_rider_id: rider.global_id, p_host_kind: 'facility', p_host_id: f.global_id } },
    });
  }
  const empty =
    options.length > 0
      ? null
      : !standing(ctx, rider)
        ? 'Wait until it stops moving.'
        : `Nothing of yours within one cell can take a ${rider.unit_type}. Bring a host that carries one into a touching cell, or load it onto a carrier.`;
  return {
    verb: 'attach',
    title: `Attach ${unitName(rider)}`,
    instructions: 'Pick the host to attach it to — from this list, or click it on the board.',
    options,
    empty,
  };
}

// ── Load onto a carrier (rule 3b, default D6) ───────────────────────────────────────────────────

const LOAD_GROUP = 'Carriers in touching cells';

/** Load a standalone placed rider onto a carrier of yours within one cell that has room for it. */
export function loadPicker(pieceId: number, ctx: MilitaryContext): Picker | null {
  const piece = ownUnit(ctx, pieceId);
  if (!piece || !isRiderType(ctx.compat, piece.unit_type)) return null;
  const options: PickOption[] = [];
  if (standing(ctx, piece)) {
    for (const u of ctx.units) {
      if (u.global_id === piece.global_id || !standing(ctx, u) || !isCarrier(ctx, u)) continue;
      if (frameDistance(piece, u) > 1 || !hasRoom(ctx, u)) continue;
      options.push({
        key: `unit:${u.global_id}`, group: LOAD_GROUP, label: unitName(u), confirm: 'Load it',
        at: unitSpot(u), piece: { kind: 'unit', id: u.global_id },
        call: { fn: 'load_piece', args: { p_piece_id: piece.global_id, p_carrier_id: u.global_id } },
      });
    }
  }
  const empty =
    options.length > 0
      ? null
      : !standing(ctx, piece)
        ? 'It must be standing on the board to be loaded.'
        : 'No carrier of yours with room for it is standing in a touching cell. Park one next to it first.';
  return {
    verb: 'load',
    title: `Load ${unitName(piece)}`,
    instructions: 'Pick the carrier to load it onto — from this list, or click it on the board.',
    options,
    empty,
  };
}

// ── Detach (rule 5, default D5) ─────────────────────────────────────────────────────────────────

/** The option that puts a radar on a Military Base back into that base's storage (R2-5). */
const BACK_INTO_BASE_GROUP = 'Back into the base';

/**
 * Take a rider off its host. Where it goes depends on where the host is (rule 5):
 *   - host stored in a base: the rider stays in that base, unattached;
 *   - host on a planet: the rider is put down on the closest free cell to it — the player picks
 *     among the closest ones;
 *   - host in the AIR (open space, or a flyer held mid-air over a planet): only onto a piece of
 *     yours in a touching cell that is in the air too — attached to a host that can carry it, or
 *     loaded onto a carrier as cargo. Never to the ground, never left alone (founder, 2026-12-16).
 * A Defense Radar on a Military Base may ALSO go back into that base's storage, activated (R2-5:
 * "Let's give an option for either") — offered first, and always there, so even a base hemmed in
 * on every side can take its radar off. Clicking the base on the board picks it.
 */
export function detachPicker(riderId: number, ctx: MilitaryContext): Picker | null {
  const rider = ownUnit(ctx, riderId);
  if (!rider || rider.hosting !== 'attachment') return null;
  const hostUnit = ownUnit(ctx, rider.host_unit);
  const hostFacility = hostUnit ? undefined : ownFacility(ctx, rider.host_facility);
  if (!hostUnit && !hostFacility) return null;
  const hostLabel = hostUnit ? unitName(hostUnit) : facilityName(hostFacility as Facility);
  const base = {
    verb: 'detach' as const,
    title: `Detach ${unitName(rider)} from ${hostLabel}`,
    instructions: 'Pick where it goes — from this list, or click a glowing spot on the board.',
  };
  const none = (empty: string): Picker => ({ ...base, options: [], empty });

  // The host is in a Military Base: the rider stays there, as a piece of its own (rule 5).
  if (hostUnit && isStored(unitState(hostUnit))) {
    const store = ownFacility(ctx, hostUnit.inactive_facility);
    return {
      ...base,
      options: [{
        key: 'base', group: 'In the base', label: `Stays in ${store ? facilityName(store) : 'the base'}, unattached`,
        confirm: 'Detach', at: { planetId: store?.planet_id ?? null, q: store?.q ?? 0, r: store?.r ?? 0 },
        call: { fn: 'detach_rider', args: { p_rider_id: rider.global_id } },
      }],
      empty: null,
    };
  }

  // A radar on a Military Base: back into the base's storage, or onto a cell beside it (R2-5).
  const intoBase: PickOption[] =
    hostFacility && hostFacility.facility_type === MILITARY_BASE_TYPE && rider.unit_type === RADAR_TYPE
      ? [{
          key: 'into-base',
          group: BACK_INTO_BASE_GROUP,
          label: `Into ${facilityName(hostFacility)}’s storage, activated`,
          confirm: 'Put it in the base',
          at: facilitySpot(hostFacility),
          piece: { kind: 'facility', id: hostFacility.global_id },
          call: { fn: 'detach_radar_to_base', args: { p_rider_id: rider.global_id } },
        }]
      : [];
  /** The closest-cell answer, with the base's own option in front of it when there is one. */
  const withBase = (picker: Picker): Picker =>
    intoBase.length === 0 ? picker : { ...picker, options: [...intoBase, ...picker.options], empty: null };

  const host: { planet_id: string | null; q: number | null; r: number | null } = hostUnit ?? (hostFacility as Facility);
  if (hostUnit && unitState(hostUnit) !== 'placed') return none('Its host is not on the board.');
  if (!hasCell(host)) return withBase(none('Its host is not on the board.'));
  if (hostUnit && !isParked(hostUnit, nowOf(ctx))) return none('Wait until the host stops moving.');
  const hostCell = { q: host.q as number, r: host.r as number };

  // In the AIR — open space, or a flyer held mid-air over a planet — it never goes to the ground
  // and is never left on its own: only a piece of yours beside it, in the air too, takes it.
  // One that can carry it as an attachment takes it so (it stays launchable), else a carrier with
  // room, as cargo (founder, 2026-12-16; `detach_rider`, 20261216213000).
  if (host.planet_id == null || (hostUnit && standingLevel(ctx, hostUnit) === 'air')) {
    const options: PickOption[] = [];
    for (const u of ctx.units) {
      if (u.global_id === hostUnit?.global_id || u.nation_id !== ctx.nationId || !standing(ctx, u)) continue;
      if ((u.planet_id ?? null) !== (host.planet_id ?? null) || !hasCell(u)) continue;
      if (axialDistance(hostCell, { q: u.q as number, r: u.r as number }) > 1 || standingLevel(ctx, u) !== 'air') continue;
      const attaches = attachRefusal(ctx.compat, u.unit_type, rider.unit_type, ridersOn(ctx.units, { kind: 'unit', id: u.global_id })) === null;
      if (!attaches && !(isCarrier(ctx, u) && hasRoom(ctx, u))) continue;
      options.push({
        key: `unit:${u.global_id}`,
        group: attaches ? 'Hosts alongside, in the air' : 'Carriers alongside, in the air',
        label: unitName(u),
        confirm: attaches ? 'Attach it to this' : 'Load it onto this',
        at: unitSpot(u), piece: { kind: 'unit', id: u.global_id },
        call: { fn: 'detach_rider', args: { p_rider_id: rider.global_id, p_carrier_id: u.global_id } },
      });
    }
    return options.length > 0
      ? { ...base, options, empty: null }
      : none(
          `${hostLabel} is in the air, so the ${rider.unit_type} cannot be dropped to the ground or left on its own. ` +
            'Bring a carrier with room, or a host that can carry it, alongside in the air first' +
            (host.planet_id == null ? '.' : ' — or land first.'),
        );
  }

  // On a planet: the closest ring on which the SERVER sees a free cell of the planet (D5). It knows
  // only painted water, so its ring can be one whose every cell is, in truth, water — a ship at sea
  // on an unpainted planet. Offering the next ring out then would be offering cells `detach_rider`
  // refuses every time ("A closer cell is free"), so the picker says why instead. Cells past the
  // planet's edge it does not count (F13), and neither does this.
  const planetId = host.planet_id;
  const map = ctx.mapFor(planetId);
  if (!map) return withBase(none('This planet’s map has not loaded yet, so there is no cell to pick. Try again in a moment.'));
  const occupied = occupiedCellsOn(ctx.boardRows, planetId, nowOf(ctx));
  const { ring, cells } = detachCells(
    hostCell,
    [...occupied, ...(ctx.paintedWaterFor?.(planetId) ?? [])],
    occupied,
    waterTiles(map),
    map.tiles,
  );
  // A BUILDING hands its rider straight to a carrier of yours on the ground beside it — "detach and
  // send as shipment (all as one)" (founder, 2026-12-17; `detach_rider` p_carrier_id, 20261217130000).
  // Attached when the carrier can carry it so, else as cargo. Offered ahead of the cells.
  const handOver: PickOption[] = [];
  if (hostFacility) {
    for (const u of ctx.units) {
      if (u.nation_id !== ctx.nationId || !standing(ctx, u) || u.planet_id !== planetId || !hasCell(u)) continue;
      if (axialDistance(hostCell, { q: u.q as number, r: u.r as number }) > 1 || standingLevel(ctx, u) === 'air') continue;
      const attaches = attachRefusal(ctx.compat, u.unit_type, rider.unit_type, ridersOn(ctx.units, { kind: 'unit', id: u.global_id })) === null;
      if (!attaches && !(isCarrier(ctx, u) && hasRoom(ctx, u))) continue;
      handOver.push({
        key: `unit:${u.global_id}`,
        group: attaches ? HAND_TO_HOST : HAND_TO_CARRIER,
        label: unitName(u),
        confirm: attaches ? 'Attach it to this' : 'Load it onto this',
        at: unitSpot(u), piece: { kind: 'unit', id: u.global_id },
        call: { fn: 'detach_rider', args: { p_rider_id: rider.global_id, p_carrier_id: u.global_id } },
      });
    }
  }
  const withHandOver = (picker: Picker): Picker =>
    handOver.length === 0 ? picker : { ...picker, options: [...handOver, ...picker.options], empty: null };

  const options = cellOptions(ctx, planetId, cells, 'Closest free cells', 'Detach it here', '', (c, layer) => ({
    fn: 'detach_rider',
    args: { p_rider_id: rider.global_id, p_planet_id: planetId, p_q: c.q, p_r: c.r, p_layer: layer },
  }));
  if (options.length > 0) return withHandOver(withBase({ ...base, options, empty: null }));
  if (ring === null) return withHandOver(withBase(none(`There is no free cell on this planet to put the ${rider.unit_type} down on.`)));
  const away = `${ring} cell${ring === 1 ? '' : 's'}`;
  return withHandOver(withBase(none(
    `A rider comes off onto the closest open cells only, and every open cell ${away} from ${hostLabel} is water or past the edge of the planet.` +
      (hostUnit ? ` Move ${hostLabel} next to dry land first.` : ''),
  )));
}

const HAND_TO_CARRIER = 'Onto a carrier beside it, as a shipment';
const HAND_TO_HOST = 'Onto a host beside it, attached';

// ── Unload a piece from a carrier (rules 3b, 4c, defaults D6, D7) ───────────────────────────────

const UNLOAD_PLACE = 'Put it down beside the carrier';
const UNLOAD_STORE = 'Store it in a Military Base';
const UNLOAD_ATTACH = 'Attach this shipment to';

/**
 * Hand a piece aboard a parked carrier over (rule 3b): put it down on a free cell touching the
 * carrier (not in open space), store it dormant in a Military Base of yours within one cell, or —
 * "attach this shipment" (rule 4c) — attach it to a host of yours within one cell that accepts it.
 * Only the carrier's owner unloads, and only to their own base or host (default D7).
 */
export function unloadPicker(pieceId: number, ctx: MilitaryContext): Picker | null {
  const piece = ownUnit(ctx, pieceId);
  if (!piece || piece.hosting !== 'cargo') return null;
  const carrier = ownUnit(ctx, piece.host_unit);
  if (!carrier) return null;
  const base = {
    verb: 'unload' as const,
    title: `Unload ${unitName(piece)} from ${unitName(carrier)}`,
    instructions: 'Pick where it goes — from this list, or click a glowing spot on the board.',
  };
  if (unitState(carrier) !== 'placed') return { ...base, options: [], empty: 'The carrier is not on the board.' };
  if (!isParked(carrier, nowOf(ctx))) return { ...base, options: [], empty: 'Wait until the carrier stops moving.' };

  const options: PickOption[] = [];
  const at = { q: carrier.q as number, r: carrier.r as number };

  // (3b1) On the ground beside it — a planet only, and not a missile, ICBM or radar from a carrier
  // in the air (founder, 2026-12-16: never "detached just onto the ground when its in the sky").
  const planetId = carrier.planet_id;
  const dropsFromSky = isProjectile(ctx, piece.unit_type) && standingLevel(ctx, carrier) === 'air';
  if (planetId != null && !dropsFromSky) {
    const cells = freeCellsAround(ctx, planetId, at, 1);
    options.push(
      ...cellOptions(ctx, planetId, cells, UNLOAD_PLACE, 'Put it down', 'place:', (c, layer) => ({
        fn: 'unload_piece',
        args: { p_piece_id: piece.global_id, p_mode: 'place', p_planet_id: planetId, p_q: c.q, p_r: c.r, p_layer: layer },
      })),
    );
  }

  // (3b2) Into a Military Base of yours, dormant. Only military pieces are stored (default D8).
  if (isMilitaryClass(typeOf(ctx, piece.unit_type))) {
    for (const f of ctx.facilities) {
      if (f.owner_nation !== ctx.nationId || !isUsableBase(f) || frameDistance(carrier, f) > 1) continue;
      options.push({
        key: `store:facility:${f.global_id}`, group: UNLOAD_STORE, label: facilityName(f), confirm: 'Store it',
        at: facilitySpot(f), piece: { kind: 'facility', id: f.global_id },
        call: { fn: 'unload_piece', args: { p_piece_id: piece.global_id, p_mode: 'store', p_target_kind: 'facility', p_target_id: f.global_id } },
      });
    }
  }

  // (4c) "Attach this shipment" to a host of yours within one cell that accepts it.
  for (const u of ctx.units) {
    if (u.global_id === piece.global_id || !standing(ctx, u) || frameDistance(carrier, u) > 1) continue;
    if (attachRefusal(ctx.compat, u.unit_type, piece.unit_type, ridersOn(ctx.units, { kind: 'unit', id: u.global_id })) !== null) continue;
    options.push({
      key: `attach:unit:${u.global_id}`, group: UNLOAD_ATTACH,
      label: u.global_id === carrier.global_id ? `${unitName(u)} (the carrier itself)` : unitName(u),
      confirm: 'Attach it', at: unitSpot(u), piece: { kind: 'unit', id: u.global_id },
      call: { fn: 'unload_piece', args: { p_piece_id: piece.global_id, p_mode: 'attach', p_target_kind: 'unit', p_target_id: u.global_id } },
    });
  }
  for (const f of ctx.facilities) {
    if (f.owner_nation !== ctx.nationId || !hasCell(f) || frameDistance(carrier, f) > 1) continue;
    if (attachRefusal(ctx.compat, f.facility_type, piece.unit_type, ridersOn(ctx.units, { kind: 'facility', id: f.global_id })) !== null) continue;
    options.push({
      key: `attach:facility:${f.global_id}`, group: UNLOAD_ATTACH, label: facilityName(f),
      confirm: 'Attach it', at: facilitySpot(f), piece: { kind: 'facility', id: f.global_id },
      call: { fn: 'unload_piece', args: { p_piece_id: piece.global_id, p_mode: 'attach', p_target_kind: 'facility', p_target_id: f.global_id } },
    });
  }

  return {
    ...base,
    options,
    empty:
      options.length > 0
        ? null
        : planetId == null
          ? 'In open space a piece cannot be put down. Fly the carrier next to a Military Base of yours, or a host that takes it.'
          : dropsFromSky
            ? `${unitName(carrier)} is in the air, so the ${piece.unit_type} cannot be put down. Land it first, or bring a host that takes it alongside.`
            : 'Nothing beside the carrier can take it: no free cell, no Military Base of yours and no host of yours that accepts it within one cell.',
  };
}

// ── Combine and split a group (R2-7) ────────────────────────────────────────────────────────────

const COMBINE_GROUP = 'Same type, on this cell or a touching one';
const SPLIT_GROUP = 'Where the members split off go';

/**
 * Combine one of your Troops (or Space Fighters) on the board with another of the same type on the
 * same cell or a TOUCHING one (`combine_units`, founder 2026-12-16: "combine into a larger troups that
 * can move as one and attack as one"; round 3, R3-1: "They should be on separate cells"). The unit
 * the player started from keeps its own row, cell and number — the group stays on its cell; the other
 * joins it there — the "×N" grows, the health and the ready attacks pool. Only partners the server
 * would take are offered (parked, on its cell or a touching one, at most {@link MAX_GROUP_SIZE}
 * together). Units in a base combine from the Military screen.
 */
export function combinePicker(unitId: number, ctx: MilitaryContext): Picker | null {
  const unit = ownUnit(ctx, unitId);
  if (!unit || !canGroup(unit.unit_type) || unitState(unit) !== 'placed') return null;
  const size = groupSizeOf(unit);
  const onBoard = ctx.units.filter((u) => u.nation_id === ctx.nationId && unitState(u) === 'placed');
  const options: PickOption[] = combinePartners(unit, onBoard, nowOf(ctx)).map((other) => ({
    key: `unit:${other.global_id}`,
    group: COMBINE_GROUP,
    // One on a touching cell moves onto this one (the group stays where `unit` stands).
    label: `${unitName(other)} — together ×${size + groupSizeOf(other)}${other.q === unit.q && other.r === unit.r ? '' : ', moves onto this cell'}`,
    confirm: 'Combine',
    at: unitSpot(other),
    piece: { kind: 'unit', id: other.global_id },
    call: { fn: 'combine_units', args: { p_unit_id: unit.global_id, p_other_id: other.global_id } },
  }));
  const empty =
    options.length > 0
      ? null
      : !standing(ctx, unit)
        ? 'Wait until it stops moving.'
        : size >= MAX_GROUP_SIZE
          ? `${unitName(unit)} is already a full group: a group holds at most ${MAX_GROUP_SIZE}.`
          : `No other ${unit.unit_type} of yours stands still on this cell or a touching one with room to join. Move one next to it first — a group holds at most ${MAX_GROUP_SIZE}.`;
  return {
    verb: 'combine',
    title: `Combine ${unitName(unit)}`,
    instructions: `Pick the ${unit.unit_type} to join it — from this list, or click it on the board. The group stays on ${unitName(unit)}’s cell and keeps its number.`,
    options,
    empty,
  };
}

/** The touching cells of a planet the members split off may stand on: on it, not water, no structure. */
function splitCellsOnPlanet(ctx: MilitaryContext, planetId: string, center: Axial): Axial[] {
  const map = ctx.mapFor(planetId);
  if (!map) return [];
  const painted = new Set((ctx.paintedWaterFor?.(planetId) ?? []).map((c) => `${c.q},${c.r}`));
  const structures = new Set(
    ctx.boardRows
      .filter((row) => row.kind !== 'unit' && row.planet_id === planetId && hasCell(row))
      .map((row) => `${row.q},${row.r}`),
  );
  return axialNeighbors(center)
    .filter((c) => {
      const tile = map.tileAt(c.q, c.r);
      if (!tile || isWater(tile.type) || tile.type === 'space') return false;
      const id = `${c.q},${c.r}`;
      return !painted.has(id) && !structures.has(id);
    })
    .sort((a, b) => a.q - b.q || a.r - b.r);
}

/** The label of the group's own cell in the split picker: they stay stacked with the group. */
export const SPLIT_OWN_CELL = 'This cell — stacked with the group';

/**
 * Split some members off one of your groups on the board (`split_group`): they become a unit of
 * their own, with the next number, on a touching cell of the same frame — never water, never a
 * building's cell — which they WALK to at their speed (a one-step journey, 20261216103000), or on the
 * group's own cell (units may share a cell). They take full health; the wound stays with the group
 * left, so a badly hurt group offers fewer. How many is chosen beside the cells (`subject.count`,
 * default 1). Groups in a base split from the Military screen.
 *
 * Touching cells come FIRST — free ones (nothing standing there) before ones a unit already stands
 * on — and the group's own cell LAST (review 2026-12-16): the default used to be the own cell, where
 * the new unit is drawn inside the group's model and cannot be clicked apart from it.
 *
 * At most ONE split per interval (R3-1: "they can only split once per interval"); the members split
 * off carry the mark too. A group that already split shows why (`SPLIT_ONCE`) and no cells.
 */
export function splitPicker(subject: PickerSubject, ctx: MilitaryContext): Picker | null {
  const group = ownUnit(ctx, subject.pieceId);
  if (!group || unitState(group) !== 'placed' || groupSizeOf(group) <= 1) return null;
  const maxHealth = typeOf(ctx, group.unit_type)?.max_health;
  const choices = splitCounts(group, maxHealth);
  const value = choices.includes(subject.count ?? 1) ? subject.count ?? 1 : choices[0] ?? 1;
  const base = {
    verb: 'split' as const,
    title: `Split ${unitName(group)}`,
    instructions:
      'Choose how many split off, then where they go: a touching cell, which they walk to at their own speed, or the group’s own cell — from this list, or click a glowing cell on the board.',
    ...(choices.length > 0 ? { count: { label: 'How many split off', value, choices } } : {}),
  };
  const refusal = splitRefusal(group, maxHealth, ctx.interval);
  if (refusal) return { ...base, options: [], empty: refusal };
  if (!standing(ctx, group)) return { ...base, options: [], empty: 'Wait until it stops moving.' };

  const confirm = `Split off ${value}`;
  const split = (spot: BoardSpot): MilitaryCall => ({
    fn: 'split_group',
    args: { p_unit_id: group.global_id, p_count: value, p_planet_id: spot.planetId, p_q: spot.q, p_r: spot.r },
  });
  const here = unitSpot(group);
  const options: PickOption[] = [];
  const planetId = group.planet_id ?? null;
  // A cell where a piece is drawn standing now; the free ones are listed first.
  const now = nowOf(ctx);
  const taken = new Set(
    ctx.boardRows
      .filter((row) => (row.planet_id ?? null) === planetId && hasCell(row) && (row.kind !== 'unit' || isParked(row, now)))
      .map((row) => `${row.q},${row.r}`),
  );
  const freeFirst = (cells: Axial[]): Axial[] => [
    ...cells.filter((c) => !taken.has(`${c.q},${c.r}`)),
    ...cells.filter((c) => taken.has(`${c.q},${c.r}`)),
  ];
  if (planetId != null) {
    const cells = freeFirst(splitCellsOnPlanet(ctx, planetId, here));
    options.push(...cellOptions(ctx, planetId, cells, SPLIT_GROUP, confirm, 'split:', (c) => split({ planetId, q: c.q, r: c.r })));
  } else if (ctx.isSpaceCell) {
    // Open space: a Space Fighter group splits onto open space beside it — named, never by coordinates.
    const isSpace = ctx.isSpaceCell;
    freeFirst(
      axialNeighbors(here)
        .filter((c) => isSpace(c.q, c.r))
        .sort((a, b) => a.q - b.q || a.r - b.r),
    ).forEach((c, i) => {
      const spot: BoardSpot = { planetId: null, q: c.q, r: c.r };
      options.push({ key: `split:space:${c.q},${c.r}`, group: SPLIT_GROUP, label: `Cell ${i + 1} — open space`, confirm, at: spot, call: split(spot) });
    });
  }
  options.push({ key: 'own-cell', group: SPLIT_GROUP, label: SPLIT_OWN_CELL, confirm, at: here, call: split(here) });
  return { ...base, options, empty: null };
}

/** What an open picker says once its piece is no longer in the state it was opened for. */
export const PICKER_GONE = 'That piece is no longer where it was when you started — it may have been moved, attached, unloaded or lost. Close this and start again from its card.';

function builderFor(subject: PickerSubject, ctx: MilitaryContext): Picker | null {
  switch (subject.verb) {
    case 'attach':
      return attachPicker(subject.pieceId, ctx);
    case 'load':
      return loadPicker(subject.pieceId, ctx);
    case 'detach':
      return detachPicker(subject.pieceId, ctx);
    case 'unload':
      return unloadPicker(subject.pieceId, ctx);
    case 'combine':
      return combinePicker(subject.pieceId, ctx);
    case 'split':
      return splitPicker(subject, ctx);
  }
}

/**
 * The open picker for a subject. Never null: a piece that has left the state the picker was opened
 * for (attached from another screen, destroyed, its carrier unloaded) gets an empty picker saying
 * so, rather than a panel that silently vanishes and leaves the board in its mode.
 */
export function militaryPicker(subject: PickerSubject, ctx: MilitaryContext): Picker {
  return (
    builderFor(subject, ctx) ?? {
      verb: subject.verb,
      title: 'Nothing to choose any more',
      instructions: '',
      options: [],
      empty: PICKER_GONE,
    }
  );
}

/** The options under their headings, in the order they were offered. */
export function pickerGroups(picker: Picker): { label: string; options: PickOption[] }[] {
  const groups: { label: string; options: PickOption[] }[] = [];
  for (const option of picker.options) {
    const group = groups.find((g) => g.label === option.group);
    if (group) group.options.push(option);
    else groups.push({ label: option.group, options: [option] });
  }
  return groups;
}

/**
 * The option that is chosen: the player's pick while it is still on offer, else the first one.
 * Derived rather than stored, so a choice that leaves the list (a cell taken meanwhile) can never
 * be confirmed.
 */
export function chosenOption(picker: Picker | null, key: string | null): PickOption | null {
  if (!picker) return null;
  return picker.options.find((o) => o.key === key) ?? picker.options[0] ?? null;
}

/**
 * Which option a click on the board means: a piece on offer when the click named one, otherwise a
 * bare cell on offer at the clicked spot. Null when the click is on nothing the picker offers.
 */
export function optionAt(
  picker: Picker,
  spot: BoardSpot,
  hit: { kind: string; id: number } | null,
): PickOption | null {
  if (hit) {
    const byPiece = picker.options.find((o) => o.piece && o.piece.kind === hit.kind && o.piece.id === hit.id);
    if (byPiece) return byPiece;
  }
  return (
    picker.options.find(
      (o) => !o.piece && (o.at.planetId ?? null) === (spot.planetId ?? null) && o.at.q === spot.q && o.at.r === spot.r,
    ) ?? null
  );
}

/**
 * The cells to glow on each planet while a picker is open — every option's spot — and the chosen
 * one, which glows differently. Open space has no tile to glow on, so it is left out.
 */
export function pickerGlow(
  picker: Picker | null,
  chosen: PickOption | null,
): Map<string, { cells: Axial[]; selected: Axial | null }> {
  const glow = new Map<string, { cells: Axial[]; selected: Axial | null }>();
  if (!picker) return glow;
  for (const o of picker.options) {
    if (o.at.planetId == null) continue;
    const entry = glow.get(o.at.planetId) ?? { cells: [], selected: null };
    if (!entry.cells.some((c) => c.q === o.at.q && c.r === o.at.r)) entry.cells.push({ q: o.at.q, r: o.at.r });
    if (chosen && o.key === chosen.key) entry.selected = { q: o.at.q, r: o.at.r };
    glow.set(o.at.planetId, entry);
  }
  return glow;
}

/**
 * Which piece's card to show once a pick has gone through: the host a rider was attached to, or the
 * carrier a piece was loaded onto — the rider itself has left the board, so its own card would
 * close on the very message saying where it went. After a combine or a split, the group itself:
 * picking the partner (or a cell with a piece on it) on the board opened THAT piece's card, and a
 * partner that joined the group is gone. Null keeps the card that is open.
 */
export function cardAfterPick(verb: MilitaryVerb, option: PickOption): { kind: 'unit' | 'facility'; id: number } | null {
  if ((verb === 'attach' || verb === 'load') && option.piece) return option.piece;
  if (option.call.fn === 'combine_units' || option.call.fn === 'split_group') return { kind: 'unit', id: option.call.args.p_unit_id };
  return null;
}

// ── The piece card ──────────────────────────────────────────────────────────────────────────────

/** A verb on a piece's card: open a picker, or make one call straight away. */
export type CardVerb =
  | { key: string; label: string; open: PickerSubject }
  | { key: string; label: string; call: MilitaryCall; cardAfter: { kind: 'facility'; id: number } };

/**
 * The Military Bases of yours a placed unit can go back into from where it stands: on the same
 * planet, in a touching cell (default D2). Only military units (default D8), and never a missile,
 * ICBM or radar on its own — rule 3 lets those only be attached or shipped.
 */
export function storeTargets(unit: Unit, ctx: MilitaryContext): Facility[] {
  if (unit.nation_id !== ctx.nationId || !standing(ctx, unit) || unit.planet_id == null) return [];
  if (!isMilitaryClass(typeOf(ctx, unit.unit_type)) || isRiderType(ctx.compat, unit.unit_type)) return [];
  const at = { q: unit.q as number, r: unit.r as number };
  return ctx.facilities.filter(
    (f) =>
      f.owner_nation === ctx.nationId &&
      isUsableBase(f) &&
      f.planet_id === unit.planet_id &&
      axialDistance(at, { q: f.q as number, r: f.r as number }) === 1,
  );
}

/**
 * The military verbs on one of YOUR pieces' cards:
 *   - a missile, ICBM or radar standing on its own: "Attach to…" and "Load onto carrier…", each
 *     offered only when something within one cell can take it (rule 3);
 *   - a military unit next to a base of yours: "Store in <base> (active)" and "… (dormant)"
 *     (default D2, R3-10);
 *   - a carrier with pieces aboard: "Unload <piece>…" for each (rules 3b, 4c);
 *   - a host with riders: "Detach <rider>…" for each (rule 5);
 *   - Troops or a Space Fighter on the board: "Combine…" when one of the same type stands on its
 *     cell with room to join, and "Split…" for a group (R2-7).
 * A rival's piece has none.
 */
export function militaryCardVerbs(row: BoardPieceRow, ctx: MilitaryContext): CardVerb[] {
  if (!ctx.nationId || row.nation !== ctx.nationId) return [];
  const verbs: CardVerb[] = [];
  if (row.kind === 'unit') {
    const unit = ownUnit(ctx, row.id);
    if (!unit) return [];
    if (unitState(unit) === 'placed' && isRiderType(ctx.compat, unit.unit_type)) {
      if ((attachPicker(unit.global_id, ctx)?.options.length ?? 0) > 0) {
        verbs.push({ key: 'mil-attach', label: 'Attach to…', open: { verb: 'attach', pieceId: unit.global_id } });
      }
      if ((loadPicker(unit.global_id, ctx)?.options.length ?? 0) > 0) {
        verbs.push({ key: 'mil-load', label: 'Load onto carrier…', open: { verb: 'load', pieceId: unit.global_id } });
      }
    }
    // R3-10 (founder, 2026-12-16): from a touching cell "it can be stored as an active or dormant
    // unit" — one option for each, per base.
    for (const base of storeTargets(unit, ctx)) {
      for (const active of [true, false]) {
        verbs.push({
          key: `mil-store-${base.global_id}-${active ? 'active' : 'dormant'}`,
          label: `Store in ${facilityName(base)} (${active ? 'active' : 'dormant'})`,
          call: { fn: 'store_unit', args: { p_unit_id: unit.global_id, p_base_id: base.global_id, p_active: active } },
          cardAfter: { kind: 'facility', id: base.global_id },
        });
      }
    }
    // Offered only when it has somewhere to go right now (founder, 2026-12-17: too many buttons).
    for (const piece of cargoPieces(unit.global_id, ctx.units)) {
      if ((unloadPicker(piece.global_id, ctx)?.options.length ?? 0) === 0) continue;
      verbs.push({ key: `mil-unload-${piece.global_id}`, label: `Unload ${unitName(piece)}…`, open: { verb: 'unload', pieceId: piece.global_id } });
    }
    // A group of Troops or Space Fighters (R2-7): offered only when there is something to do.
    if ((combinePicker(unit.global_id, ctx)?.options.length ?? 0) > 0) {
      verbs.push({ key: 'mil-combine', label: 'Combine…', open: { verb: 'combine', pieceId: unit.global_id } });
    }
    if (canGroup(unit.unit_type) && unitState(unit) === 'placed' && groupSizeOf(unit) > 1) {
      verbs.push({ key: 'mil-split', label: 'Split…', open: { verb: 'split', pieceId: unit.global_id } });
    }
  }
  if (row.kind === 'facility') verbs.push(...acceptDeliveryVerbs(row.id, ctx));
  if (row.kind === 'unit' || row.kind === 'facility') {
    for (const rider of attachedRiders({ kind: row.kind, id: row.id }, ctx.units)) {
      if ((detachPicker(rider.global_id, ctx)?.options.length ?? 0) === 0) continue;
      verbs.push({ key: `mil-detach-${rider.global_id}`, label: `Detach ${unitName(rider)}…`, open: { verb: 'detach', pieceId: rider.global_id } });
    }
  }
  return verbs;
}

/**
 * "Accept delivery and attach" on a building's card (founder, 2026-12-17, on the Launcher: "If a
 * shipping unit is next to it that is carry an ICBM or missiles as cargo, it should show an option to
 * accept delivery and attach (all as one)"). One verb per piece aboard a parked carrier of yours
 * beside it that the building can take now — only up to what it carries (the hosting trigger's
 * maximum, one kind at a time), so it never takes an extra. One call: `unload_piece` mode 'attach'.
 */
export function acceptDeliveryVerbs(facilityId: number, ctx: MilitaryContext): CardVerb[] {
  const building = ownFacility(ctx, facilityId);
  if (!building || !hasCell(building)) return [];
  const aboard = ridersOn(ctx.units, { kind: 'facility', id: building.global_id });
  const verbs: CardVerb[] = [];
  for (const carrier of ctx.units) {
    if (carrier.nation_id !== ctx.nationId || unitState(carrier) !== 'placed' || !isParked(carrier, nowOf(ctx))) continue;
    if (frameDistance(carrier, building) > 1) continue;
    for (const piece of cargoPieces(carrier.global_id, ctx.units)) {
      if (attachRefusal(ctx.compat, building.facility_type, piece.unit_type, aboard) !== null) continue;
      verbs.push({
        key: `mil-accept-${piece.global_id}`,
        label: `Accept ${unitName(piece)} from ${unitName(carrier)} and attach`,
        call: {
          fn: 'unload_piece',
          args: { p_piece_id: piece.global_id, p_mode: 'attach', p_target_kind: 'facility', p_target_id: building.global_id },
        },
        cardAfter: { kind: 'facility', id: building.global_id },
      });
    }
  }
  return verbs;
}

// ── Art ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * The art to draw for a piece: the manifest's LOADOUT for its host type carrying exactly its
 * riders (a Battleship with two Cruise Missiles), falling back to the host's own art when the
 * artist has not drawn that combination or it carries nothing. Null when there is no art at all,
 * which draws nothing (see `LivePieceMarker`).
 */
export function pieceArtRef(
  manifest: PackManifest,
  piece: Pick<LivePiece, 'kind' | 'typeKey' | 'riders'>,
): string | null {
  const loadout = piece.riders && piece.riders.length > 0 ? findLoadout(manifest, piece.typeKey, piece.riders) : null;
  if (loadout && typeof loadout.asset_ref === 'string' && loadout.asset_ref.length > 0) return loadout.asset_ref;
  return assetRefForKey(manifest, PIECE_CATEGORY[piece.kind], piece.typeKey ?? '');
}
