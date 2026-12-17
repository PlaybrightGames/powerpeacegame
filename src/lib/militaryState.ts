/**
 * militaryState.ts — where a unit IS under the founder's military rules (2026-12-15), and what the
 * UI may offer for it.
 *
 * The build contract (`MILITARY_DESIGN.md` §1) gives every unit exactly ONE state, read from its
 * columns: placed on the board, on the roster (built, never placed), stored in a Military Base
 * (dormant or activated), attached to a host as a rider, or carried as cargo. Everything the
 * military screens and the board decide — what to list, what to draw, which buttons to show —
 * starts from {@link unitState}, so the three of them cannot disagree about where a piece is.
 *
 * The gates here ({@link canAttachLocally}, {@link attachRefusal}, {@link closestFreeCells}) are
 * for SHOWING the right options only. The server (`attach_rider`, `detach_rider`, `unload_piece`
 * and the `check_unit_hosting` trigger) is the authority and re-checks everything; when the two
 * disagree, the server's sentence is what the player sees.
 *
 * Pure: no React, no three.js, no I/O.
 */
import type { Facility, HostingCompat, Unit, UnitType } from '../types';
import type { LoadoutRider } from './loadouts';
import { axialDistance, hexesInRange, type Axial } from './hex';
import { hexRadiusCells } from './planetPresets';

// ── Type keys the founder's rules name ──────────────────────────────────────────────────────────
// These are game-rule identifiers, not art or tuning: rule 2 names the base, the launcher, the
// radar and "missiles" (Cruise Missiles and ICBMs, default D3) by name, and the server checks the
// same names.

/** The facility that stores units off the board (rules 1, 2, 12). */
export const MILITARY_BASE_TYPE = 'Military Base';
/** The worker unit type: never a piece on the board itself, drawn at the facility it works (2026-12-17). */
export const WORKER_TYPE = 'Worker';
/** The facility missiles stored in a LINKED base may attach to directly (rule 2, D1). */
export const LAUNCHER_TYPE = 'Launcher';
/** The rider that may attach to the very base it is stored in (rule 2). */
export const RADAR_TYPE = 'Defense Radar';
/** What rule 2's launcher clause means by "missiles" (default D3). */
export const LAUNCHER_RIDER_TYPES: readonly string[] = ['Cruise Missile', 'ICBM'];
/** Unit classes that are NOT military — they cannot be stored in a base (default D8). */
export const NON_MILITARY_CLASSES: readonly string[] = ['Trade', 'Labor'];

// ── The state model ─────────────────────────────────────────────────────────────────────────────

/** Where a unit is. Exactly one holds for any unit (`MILITARY_DESIGN.md` §1). */
export type UnitState =
  /** On the board — a cell on a planet, or open space. */
  | 'placed'
  /** Built, never placed, not stored: waiting to be placed or stored. */
  | 'roster'
  /** In a Military Base, switched off: off the board, no upkeep, cannot be placed. */
  | 'stored_dormant'
  /** In a Military Base, switched on: may be placed next to the base, or attach inside it. */
  | 'stored_active'
  /** A rider on a host. It goes wherever the host goes. */
  | 'attached'
  /** A piece riding a carrier as cargo. */
  | 'carried';

/** The columns {@link unitState} reads. Any unit row will do. */
export interface UnitStateFields {
  q?: number | null;
  inactive_facility?: number | null;
  hosting?: string | null;
  is_active?: boolean | null;
}

/**
 * Which state a unit is in.
 *
 * Read in this order — hosted, then stored, then positioned — which is also how a row that breaks
 * the invariant is resolved: a unit both stored in a base AND carrying a position (live row #15 did,
 * before the A1 migration cleared it) is IN THE BASE, because a stored piece is never on the board
 * (rule 12). A unit with no position and nothing holding it is on the roster.
 *
 * `is_active` null (rows from before A1 made it NOT NULL) counts as activated, which is what the
 * A1 backfill turns it into.
 */
export function unitState(unit: UnitStateFields): UnitState {
  if (unit.hosting != null) return unit.hosting === 'cargo' ? 'carried' : 'attached';
  if (unit.inactive_facility != null) return unit.is_active === false ? 'stored_dormant' : 'stored_active';
  if (Number.isInteger(unit.q)) return 'placed';
  return 'roster';
}

/** How each state reads on screen, so every surface words it the same way. */
export const UNIT_STATE_LABEL: Readonly<Record<UnitState, string>> = {
  placed: 'On the board',
  roster: 'Not placed yet',
  stored_dormant: 'In base — dormant',
  stored_active: 'In base — activated',
  attached: 'Attached',
  carried: 'Aboard a carrier',
};

/** True when the unit is in a Military Base, dormant or activated. */
export function isStored(state: UnitState): boolean {
  return state === 'stored_dormant' || state === 'stored_active';
}

/**
 * True when the unit is not on its way anywhere: it stands on the cell its row says. This is the
 * server's predicate (migration 20261215205000, used by store_unit, attach_rider, detach_rider,
 * load_piece, unload_piece and piece_blocked_cells): `arrives_interval` is null, OR it has already
 * passed. Not `route is null`:
 *   - `pause_journey` KEEPS the rest of the route and clears only the intervals, leaving the unit
 *     standing on its cell;
 *   - a unit that STOPPED SHORT (`advance_journeys` found the way blocked) keeps its route AND both
 *     intervals, and stands where the server stopped it — sometimes for many intervals. Each verb
 *     above first commits every arrival that is due, so anything past `arrives_interval` stands.
 * Either way it may be stored, attached to, loaded or unloaded, and its cell is taken.
 *
 * `nowInterval` is game time (`gameTime()`, the interval counter with its fraction). Without it
 * only a null `arrives_interval` counts — the cautious answer for a verb: an option is hidden
 * rather than offered and refused.
 */
export function isParked(unit: { arrives_interval?: unknown }, nowInterval?: number | null): boolean {
  if (unit.arrives_interval == null) return true;
  if (nowInterval == null || !Number.isFinite(nowInterval)) return false;
  const arrives = Number(unit.arrives_interval);
  return Number.isFinite(arrives) && arrives <= nowInterval;
}

/**
 * True for a unit type that may be stored in a Military Base or sent to one from the store
 * (default D8): any class except `Trade` and `Labor`. A type with no class is not military —
 * the server's `class not in (…)` is not true for NULL either.
 */
export function isMilitaryClass(type: Pick<UnitType, 'class'> | null | undefined): boolean {
  const cls = type?.class;
  return typeof cls === 'string' && cls.length > 0 && !NON_MILITARY_CLASSES.includes(cls);
}

// ── Positions ───────────────────────────────────────────────────────────────────────────────────

/** A board position as every piece table carries it. `planet_id` null with a cell = open space. */
export interface FramePosition {
  planet_id: string | null;
  q: number | null;
  r: number | null;
}

/**
 * Hex distance between two placed pieces in the SAME frame — the same planet, or both in open
 * space — mirroring the server's `hex_distance`. `Infinity` when either is not placed or they are
 * in different frames: no number of cells on one planet reaches another.
 */
export function frameDistance(a: FramePosition, b: FramePosition): number {
  if (!Number.isInteger(a.q) || !Number.isInteger(a.r)) return Infinity;
  if (!Number.isInteger(b.q) || !Number.isInteger(b.r)) return Infinity;
  if ((a.planet_id ?? null) !== (b.planet_id ?? null)) return Infinity;
  return axialDistance({ q: a.q as number, r: a.r as number }, { q: b.q as number, r: b.r as number });
}

/**
 * How many cells a piece must move to bring a target within its attack range (rules 8, 9, 11):
 * 0 when it is already in range. A missing range counts as 0 (it can only strike its own cell).
 * An unreachable target (`Infinity`, e.g. on another planet — see {@link frameDistance}) or a
 * distance that is not a number gives `Infinity`.
 */
export function cellsToMove(distance: number, range: number | null | undefined): number {
  if (!Number.isFinite(distance)) return Infinity;
  const reach = Number.isFinite(range) ? Math.max(0, Math.floor(range as number)) : 0;
  return Math.max(0, Math.ceil(distance) - reach);
}

// ── Riders (hosting_compat) ─────────────────────────────────────────────────────────────────────

/** Every unit type that attaches to a host: a `rider_type` of an `'attachment'` row. */
export function riderTypes(compat: readonly HostingCompat[]): Set<string> {
  const types = new Set<string>();
  for (const row of compat) if (row.relationship === 'attachment') types.add(row.rider_type);
  return types;
}

/**
 * True for a missile, ICBM or radar — a piece with no ability of its own (rule 3). It cannot move
 * by itself, may travel as cargo (default D6), and is useful only attached to a host.
 */
export function isRiderType(compat: readonly HostingCompat[], unitType: string | null | undefined): boolean {
  if (!unitType) return false;
  return compat.some((row) => row.relationship === 'attachment' && row.rider_type === unitType);
}

/** The `hosting_compat` row letting `hostType` carry `riderType` as an attachment, or null. */
export function compatRule(
  compat: readonly HostingCompat[],
  hostType: string | null | undefined,
  riderType: string | null | undefined,
): HostingCompat | null {
  if (!hostType || !riderType) return null;
  return (
    compat.find(
      (row) => row.relationship === 'attachment' && row.host_type === hostType && row.rider_type === riderType,
    ) ?? null
  );
}

/** A host as `ridersOn` addresses it. */
export interface HostKey {
  kind: 'unit' | 'facility';
  id: number;
}

/**
 * The riders attached to a host, one entry per type ordered by type — the same shape
 * `board_pieces.riders` carries, built from the viewer's OWN unit rows (a rider always belongs to
 * its host's nation, so a nation's own rows hold every rider on its own hosts).
 *
 * `exceptUnitId` leaves one unit out — the rider being checked, so it never counts against itself.
 */
export function ridersOn(
  units: readonly Pick<Unit, 'global_id' | 'unit_type' | 'hosting' | 'host_unit' | 'host_facility'>[],
  host: HostKey,
  exceptUnitId?: number,
): LoadoutRider[] {
  const counts = new Map<string, number>();
  for (const u of units) {
    if (u.hosting !== 'attachment' || u.global_id === exceptUnitId || !u.unit_type) continue;
    const on = host.kind === 'unit' ? u.host_unit : u.host_facility;
    if (on !== host.id) continue;
    counts.set(u.unit_type, (counts.get(u.unit_type) ?? 0) + 1);
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([type, count]) => ({ type, count }));
}

/**
 * Why `hostType` cannot take one more `riderType` given what it already carries — or null when it
 * can. Mirrors the `check_unit_hosting` trigger's three rules: a pairing `hosting_compat` allows,
 * at most `max_count` of the type, and never two kinds from one `exclusive_group` (a host carries
 * Cruise Missiles OR an ICBM, never both). The last two refusals use the trigger's own sentences;
 * the first is worded for a player ("cannot be attached to") rather than the trigger's
 * "cannot be carried by a … as attachment".
 *
 * `current` is the host's ATTACHMENT riders (cargo never takes an attachment slot), without the
 * rider being checked.
 */
export function attachRefusal(
  compat: readonly HostingCompat[],
  hostType: string | null | undefined,
  riderType: string | null | undefined,
  current: readonly LoadoutRider[],
): string | null {
  const rule = compatRule(compat, hostType, riderType);
  if (!rule) return `A ${riderType ?? 'piece'} cannot be attached to a ${hostType ?? 'piece'}.`;
  const already = current.find((r) => r.type === rule.rider_type)?.count ?? 0;
  if (already >= rule.max_count) {
    return `A ${rule.host_type} can carry at most ${rule.max_count} ${rule.rider_type}.`;
  }
  if (rule.exclusive_group) {
    const clash = current.some(
      (r) => r.type !== rule.rider_type && r.count > 0 && compatRule(compat, rule.host_type, r.type)?.exclusive_group === rule.exclusive_group,
    );
    if (clash) {
      return `A ${rule.host_type} already carries a different kind of ${rule.exclusive_group}; it carries one kind at a time.`;
    }
  }
  return null;
}

// ── Attaching (rule 4, rule 2) ──────────────────────────────────────────────────────────────────

/** The rider columns {@link canAttachLocally} reads. */
export type AttachRider = Pick<
  Unit,
  'global_id' | 'unit_type' | 'nation_id' | 'planet_id' | 'q' | 'r' | 'inactive_facility' | 'hosting' | 'is_active' | 'arrives_interval'
>;

/** The host: a unit, or a facility (a Launcher, a Military Base). */
export type AttachHost =
  | { kind: 'unit'; unit: AttachRider }
  | { kind: 'facility'; facility: Pick<Facility, 'global_id' | 'facility_type' | 'owner_nation' | 'planet_id' | 'q' | 'r'> };

/** What {@link canAttachLocally} needs besides the two pieces. */
export interface AttachContext {
  /** The signed-in nation. Both pieces must be theirs. */
  nationId: string | null;
  compat: readonly HostingCompat[];
  /** The viewer's own units — read for the riders the host already carries. */
  units: readonly Pick<Unit, 'global_id' | 'unit_type' | 'hosting' | 'host_unit' | 'host_facility'>[];
  /**
   * `same_link('facility', base, 'facility', launcher)` — true when the base and the launcher are
   * in one trading Link (path d, default D1). Build it with {@link sameLinkFrom}. Absent = no links
   * known, so path d is never offered.
   */
  sameLink?: (baseId: number, launcherId: number) => boolean;
  /**
   * Game time, for {@link isParked}: a placed piece that stopped short is standing. Absent = only a
   * piece with no arrival time counts as standing (the cautious answer).
   */
  nowInterval?: number | null;
}

/**
 * Which of the contract's attach paths allows it:
 *   - `a` both stored and activated in the same base (rule 4a);
 *   - `b` both placed in touching cells, or the same cell (rule 4b, default D4);
 *   - `d` a missile or ICBM activated in a base, onto a Launcher linked to that base (rule 2);
 *   - `e` a radar activated in a base, onto that base itself (rule 2).
 * (Path `c`, a shipment delivered to its host, is `unload_piece(…, 'attach')`, not this.)
 */
export type AttachPath = 'a' | 'b' | 'd' | 'e';

export type AttachCheck = { ok: true; path: AttachPath } | { ok: false; reason: string };

const refuse = (reason: string): AttachCheck => ({ ok: false, reason });

/**
 * May `rider` attach to `host` right now? For UI gating only — `attach_rider` decides.
 *
 * Mirrors `attach_rider`'s checks: both pieces the caller's; the rider a rider type, not already
 * hosted, and parked if it is placed; a host unit not hosted and parked; a host facility on the
 * board; the pairing allowed with room to spare (the trigger's rules); and one of paths a/b/d/e.
 * A refusal carries a sentence saying what is needed.
 */
export function canAttachLocally(rider: AttachRider, host: AttachHost, ctx: AttachContext): AttachCheck {
  const hostId = host.kind === 'unit' ? host.unit.global_id : host.facility.global_id;
  const hostType = host.kind === 'unit' ? host.unit.unit_type : host.facility.facility_type;
  const hostOwner = host.kind === 'unit' ? host.unit.nation_id : host.facility.owner_nation;

  if (host.kind === 'unit' && host.unit.global_id === rider.global_id) return refuse('A piece cannot attach to itself.');
  if (!ctx.nationId || rider.nation_id !== ctx.nationId || hostOwner !== ctx.nationId) {
    return refuse('You can only attach your own pieces to each other.');
  }
  if (!isRiderType(ctx.compat, rider.unit_type)) return refuse(`A ${rider.unit_type} does not attach to other pieces.`);

  const riderState = unitState(rider);
  if (riderState === 'attached') return refuse('It is already attached to something.');
  if (riderState === 'carried') return refuse('It is aboard a carrier — attach it from the carrier when it arrives.');
  if (riderState === 'placed' && !isParked(rider, ctx.nowInterval)) return refuse('Wait until it stops moving.');

  let hostState: UnitState | null = null;
  if (host.kind === 'unit') {
    hostState = unitState(host.unit);
    if (hostState === 'attached' || hostState === 'carried') {
      return refuse('That host is itself attached to something or aboard a carrier.');
    }
    if (!isParked(host.unit, ctx.nowInterval)) return refuse('Wait until the host stops moving.');
  } else if (!Number.isInteger(host.facility.q) || !Number.isInteger(host.facility.r)) {
    return refuse(`That ${hostType} is not on the board.`);
  }

  const room = attachRefusal(ctx.compat, hostType, rider.unit_type, ridersOn(ctx.units, { kind: host.kind, id: hostId }, rider.global_id));
  if (room) return refuse(room);

  const base = riderState === 'stored_active' ? rider.inactive_facility : null;

  // (a) Both activated in the same base.
  if (host.kind === 'unit' && base != null && hostState === 'stored_active' && host.unit.inactive_facility === base) {
    return { ok: true, path: 'a' };
  }
  if (host.kind === 'facility' && base != null) {
    // (e) A radar onto the very base it is stored in.
    if (rider.unit_type === RADAR_TYPE && host.facility.global_id === base) return { ok: true, path: 'e' };
    // (d) A missile onto a Launcher linked to its base.
    if (
      LAUNCHER_RIDER_TYPES.includes(rider.unit_type) &&
      host.facility.facility_type === LAUNCHER_TYPE &&
      ctx.sameLink?.(base, host.facility.global_id) === true
    ) {
      return { ok: true, path: 'd' };
    }
  }
  // (b) Both on the board, touching or in the same cell.
  const hostPos = host.kind === 'unit' ? host.unit : host.facility;
  const apart = riderState === 'placed' && (hostState === null || hostState === 'placed') ? frameDistance(rider, hostPos) : Infinity;
  if (apart <= 1) return { ok: true, path: 'b' };

  // Not allowed: say what would make it allowed.
  if (riderState === 'stored_dormant') return refuse('Activate it first.');
  if (riderState === 'roster') return refuse('Place it next to the host, or store and activate both in the same base, first.');
  if (riderState === 'stored_active') {
    if (hostState === 'stored_dormant' && host.kind === 'unit' && host.unit.inactive_facility === base) {
      return refuse('Activate the host first.');
    }
    if (host.kind === 'facility' && host.facility.facility_type === LAUNCHER_TYPE && LAUNCHER_RIDER_TYPES.includes(rider.unit_type)) {
      return refuse('That Launcher is not linked to the base it is stored in.');
    }
    return refuse('Both must be activated in the same base, or placed in touching cells.');
  }
  // The rider is placed.
  if (hostState !== null && hostState !== 'placed') return refuse('The host must be on the board, in a cell touching it.');
  if (apart === Infinity) return refuse('They must be on the same planet (or both in open space) to attach.');
  return refuse(`Move them into touching cells first — they are ${apart} cells apart.`);
}

/** A stored trading Link, as far as {@link sameLinkFrom} needs one (`src/board/linkLines.ts`). */
export interface LinkMembership {
  members: readonly { kind: string; pieceId: number }[];
}

/**
 * Build {@link AttachContext.sameLink} from the stored links — the client mirror of the server's
 * `same_link('facility', a, 'facility', b)`: two DIFFERENT facilities that are members of one link.
 */
export function sameLinkFrom(links: readonly LinkMembership[]): (aId: number, bId: number) => boolean {
  return (aId, bId) =>
    aId !== bId &&
    links.some(
      (link) =>
        link.members.some((m) => m.kind === 'facility' && m.pieceId === aId) &&
        link.members.some((m) => m.kind === 'facility' && m.pieceId === bId),
    );
}

// ── Cell pickers (detach, unload) ───────────────────────────────────────────────────────────────

/** A board row as {@link occupiedCellsOn} reads it (`BoardPieceRow` fits). */
export interface OccupancyRow {
  kind: string;
  planet_id: string | null;
  q: number | null;
  r: number | null;
  arrives_interval?: unknown;
}

/**
 * The cells on `planetId` a piece cannot be put down on, by the server's definition of "free"
 * (`piece_blocked_cells`): a facility or settlement is there, or a STANDING unit is
 * ({@link isParked} at `nowInterval` — a paused unit, and one that stopped short of a blocked cell,
 * both stand on and block their cell). A unit on its way somewhere still holds its departure cell
 * in the row but does not block it.
 *
 * The board knows a unit is on its way only where `board_pieces` shows the journey columns
 * (carriers and your own units). A rival's moving non-carrier shows none, so it is counted as
 * blocking; so is every unit with an arrival time when `nowInterval` is unknown (null). Either way
 * a picker may hide a cell the server would allow, never offer one it refuses.
 */
export function occupiedCellsOn(rows: readonly OccupancyRow[], planetId: string, nowInterval: number | null): Axial[] {
  const cells: Axial[] = [];
  for (const row of rows) {
    if (row.planet_id !== planetId || !Number.isInteger(row.q) || !Number.isInteger(row.r)) continue;
    if (row.kind === 'unit' && nowInterval != null && !isParked(row, nowInterval)) continue;
    cells.push({ q: row.q as number, r: row.r as number });
  }
  return cells;
}

const cellId = (c: Axial): string => `${c.q},${c.r}`;

/**
 * The free cells as close to `host` as possible (rule 5, default D5): every cell of the planet that
 * is not occupied, not painted water, and not the host's own cell, at the SMALLEST distance any
 * such cell has — the touching ring if any of it is free, otherwise the next ring out, and so on.
 * The player picks among them; the server refuses anything farther.
 *
 * `cells` is the planet's grid (every cell a piece may stand on). `maxDistance` caps the search —
 * unloading from a carrier must be within 1 of it — so an empty result means nowhere in reach is
 * free. Ordered by `q`, then `r`, so a picker does not reshuffle between renders.
 */
export function closestFreeCells(
  host: Axial,
  occupied: Iterable<Axial>,
  water: Iterable<Axial>,
  cells: Iterable<Axial>,
  maxDistance: number = Infinity,
): Axial[] {
  const blocked = new Set<string>();
  for (const c of occupied) blocked.add(cellId(c));
  for (const c of water) blocked.add(cellId(c));

  let best = Infinity;
  let found: Axial[] = [];
  const seen = new Set<string>();
  for (const c of cells) {
    const id = cellId(c);
    if (seen.has(id) || blocked.has(id)) continue;
    seen.add(id);
    const d = axialDistance(host, c);
    if (d < 1 || d > maxDistance || d > best) continue;
    if (d < best) {
      best = d;
      found = [];
    }
    found.push({ q: c.q, r: c.r });
  }
  return found.sort((a, b) => a.q - b.q || a.r - b.r);
}

/**
 * The distance `detach_rider` insists a rider is put down at (rule 5, default D5) — the server's
 * `piece_closest_free_ring`: the smallest distance k ≥ 1 from `host` at which a cell OF THE PLANET
 * (within `rings` of its centre — the server's `board_is_planet_cell`) is not blocked. Null when no
 * cell of the planet is free at all.
 *
 * Pass only what the SERVER counts as blocked: structures, standing units, and PAINTED water. It
 * cannot see procedural terrain, so to it a cell on unpainted water is free. That is why a picker
 * must never fall back to a farther ring of its own: when every usable cell of this ring is gone,
 * the server refuses every farther cell too ("A closer cell is free"). Cells past the planet's edge
 * are not cells at all: they used to count as free, so a host at the edge was held to ring 1 by
 * cells nothing may be put on (review 2026-12-15, F13).
 */
export function serverClosestFreeRing(
  host: Axial,
  serverBlocked: Iterable<Axial>,
  rings: number = hexRadiusCells(),
): number | null {
  const blocked = new Set<string>();
  for (const c of serverBlocked) blocked.add(cellId(c));
  let best: number | null = null;
  for (const c of hexesInRange(rings)) {
    const k = axialDistance(host, c);
    if (k < 1 || (best !== null && k >= best) || blocked.has(cellId(c))) continue;
    best = k;
  }
  return best;
}

/** The cells a detach picker may offer, and the ring they are on. */
export interface DetachCells {
  /** {@link serverClosestFreeRing}: the only distance `detach_rider` accepts. Null: no free cell at all. */
  ring: number | null;
  /** The cells at exactly that distance that are on the planet, not taken and not water. */
  cells: Axial[];
}

/**
 * Where a rider detached from a host on a planet may go (rule 5, default D5), as the server will
 * accept it: the ring is the server's ({@link serverClosestFreeRing} over `serverBlocked`); the
 * cells offered are the ones of THAT ring the player can really use — on the planet's grid
 * (`cells`), not taken (`occupied`) and not water (`water`, which may include terrain the server
 * cannot see). Empty when every cell of the ring is unusable: the honest answer is then "not here",
 * never a cell farther out that the server would refuse. Ordered by `q`, then `r`.
 */
export function detachCells(
  host: Axial,
  serverBlocked: Iterable<Axial>,
  occupied: Iterable<Axial>,
  water: Iterable<Axial>,
  cells: Iterable<Axial>,
  rings: number = hexRadiusCells(),
): DetachCells {
  const ring = serverClosestFreeRing(host, serverBlocked, rings);
  if (ring === null) return { ring, cells: [] };
  const unusable = new Set<string>();
  for (const c of occupied) unusable.add(cellId(c));
  for (const c of water) unusable.add(cellId(c));
  const seen = new Set<string>();
  const found: Axial[] = [];
  for (const c of cells) {
    const id = cellId(c);
    if (seen.has(id) || unusable.has(id) || axialDistance(host, c) !== ring) continue;
    seen.add(id);
    found.push({ q: c.q, r: c.r });
  }
  return { ring, cells: found.sort((a, b) => a.q - b.q || a.r - b.r) };
}
