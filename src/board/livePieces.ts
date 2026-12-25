/**
 * livePieces.ts — turn the LIVE database rows into the flat list the 3D board draws.
 *
 * The board draws exactly ONE layer of pieces: the actual `units` / `facilities` /
 * `settlements` rows from Supabase, at the planet-local `(planet_id, q, r, layer)` they
 * carry. (There used to be a second, client-only "demo" layer of locally-placed facilities;
 * it is gone — placement is a real database write now, and two placement models on one
 * board would contradict each other.)
 *
 * This module is the pure bridge between the two shapes: DB rows in, renderable pieces out.
 * No React, no three.js, no I/O — so the selection/validation rules are unit-testable and the
 * renderer stays a thin presentation layer (same convention as `src/lib/boardLayout.ts`).
 *
 * READ direction only: nothing here writes a position back. The write path is
 * `place_piece()`, wired up in `./placementModel.ts` + `Board.tsx`; its result returns
 * through the realtime refetch and lands back here as ordinary rows.
 *
 * Rules encoded here (and only here):
 *   - a piece is drawable only when it has a `planet_id` **and** finite integer `q`/`r`
 *     (all four columns are nullable — "never placed" is the normal state today, so an
 *     empty result is a valid board, not a bug);
 *   - `planets.slot` — the DB's own column — decides which board tile a piece lands on;
 *     rows whose planet is unknown or whose slot is outside the 2×2 layout are dropped
 *     rather than guessed at;
 *   - the owning nation comes from the row's own owner column (`nation_id` on units,
 *     `owner_nation` on facilities and settlements) and drives the piece colour;
 *   - a unit that is stored in a Military Base, attached to a host or carried as cargo is NOT on
 *     the board (rule 12) — it is drawn as part of its host, whose `riders` say what it carries.
 */
import { isBridgeFacing } from '../lib/bridges';
import type { Facility, Planet, Settlement, Unit } from '../types';
import type { AssetCategory } from '../lib/assetResolver';
import type { LoadoutRider } from '../lib/loadouts';
import { WORKER_TYPE, ridersOn, unitState } from '../lib/militaryState';
import { groupSizeOf } from '../lib/unitGroups';
import { unitFacingOf } from '../lib/facing';
import { SLOT_COUNT } from '../lib/boardGeometry';
import { PLACEHOLDER_TILE_COLOR } from '../lib/boardLayout';
import { nationColors } from '../styleConstants';
import {
  crossJourneyOf,
  heldPoint,
  heldRoute,
  journeyOf,
  leavesPlanet,
  liftFrom,
  startsAirborne,
  type CrossJourney,
  type FlightStep,
  type Journey,
} from './journey';
import { AIR_CRUISE_ALTITUDE, FLIGHT_ALTITUDE } from './pieceScale';

/** Which family of piece a row came from — drives the marker's silhouette. */
export type PieceKind = 'unit' | 'facility' | 'settlement';

/** A database row that is actually placed on the board, ready to draw. */
export interface LivePiece {
  /** Stable React key. `global_id` is only unique per table, so the kind is part of it. */
  key: string;
  kind: PieceKind;
  globalId: number;
  /**
   * Board slot 0..3 of the planet this piece stands on (from `planets.slot`), or {@link SPACE_SLOT}
   * for a unit parked in open space, between the planets.
   */
  slot: number;
  /** Planet-local axial hex. */
  q: number;
  r: number;
  /** Discrete elevation tier, or null on rows placed before `layer` was populated. */
  layer: number | null;
  /** Owning nation id, or null when the row carries none. */
  nationId: string | null;
  /**
   * The owner's colour, resolved by the board from the host's choices (`nation_scores`). Absent,
   * {@link pieceColor} falls back to the app's default for the nation.
   */
  color?: string;
  /** DB type key (`unit_type` / `facility_type` / `settlement_type`) — the art-manifest key. */
  typeKey: string | null;
  /** Planet id the row points at — null for a unit parked in open space, between the planets. */
  planetId: string | null;
  /**
   * The journey this piece is on — a carrier on the move (`board_pieces` carries routes for
   * carriers only). ABSENT, not null, when standing still, so a standing piece is exactly the shape
   * it always was. Set by `boardPieces` only.
   */
  journey?: Journey;
  /** A FLIGHT to another planet (air units that can leave their planet). Absent otherwise. */
  crossJourney?: CrossJourney;
  /**
   * How far above its cell this piece HOVERS, in world units — 0 for everything on the ground.
   *
   * A flight the player paused stops in mid-air, and it is drawn there: its held route begins at the
   * mid-air waypoint it stopped at (`FlightStep.a`), so resuming it carries straight on from the
   * height it is already at instead of sinking to the ground and climbing back (founder,
   * 2026-11-30).
   *
   * Since 20261216210000 it hovers at the very height it was paused at: the share of its cruise it
   * had climbed to (`FlightStep.h`), at a flight's cruise when it was held from one (`fl`).
   */
  hover?: number;
  /**
   * The EXACT point it is drawn at, in its own frame (the planet's local hex plane, or open space) —
   * a unit paused mid-journey stays exactly where it was, not at its cell's centre
   * (`pause_journey`, 20261216210000). Absent: at its cell's centre.
   */
  point?: { x: number; z: number };
  /**
   * The quarter-turn this piece is drawn at, in DEGREES (0/90/180/270), in the PLANET-LOCAL frame
   * — so it turns with the planet's spin rather than against it. Structures only; a unit is always
   * 0, because a travelling unit's heading comes from its route, not from a stored value.
   */
  facing: number;
  /**
   * What this host carries as ATTACHMENTS (missiles, an ICBM, a radar), one entry per type ordered
   * by type — the input to `findLoadout`, which picks the combination's art. ABSENT, not empty,
   * when it carries nothing, so a plain piece is exactly the shape it always was.
   */
  riders?: LoadoutRider[];
  /**
   * Just HIT: drawn red for a few seconds (founder, 2026-12-16 — R2-9: "the piece/cell should turn
   * red for a few seconds"). Set by the board at draw time from the hits it has read
   * (`hitFlash.ts`); ABSENT on every piece that was not hit.
   */
  hit?: boolean;
  /**
   * How many members this unit is — a group of Troops or Space Fighters (founder, 2026-12-16 —
   * R2-7). Drawn as that many models, linked (founder, 2026-12-17 — `groupMembers.ts`). ABSENT for
   * a single unit and for every structure, so a plain piece is exactly the shape it always was.
   */
  groupSize?: number;
  /**
   * A DESTROYED piece drawn as its red ghost (R2-9), held at the game time it was hit, so it stays
   * where it was drawn when it went — at a flyer's height, part-way down its road, hovering — rather
   * than dropped onto its cell (review, 2026-12-16; `hitFlash.ts` `rememberDestroyed`). ABSENT on
   * every piece still standing.
   */
  frozenAt?: number;
}

/**
 * One row of the `board_pieces` view — every PLACED piece, every nation.
 *
 * The three live tables are read per-nation (their RLS says so, and their columns are private).
 * The board is not per-nation: it is shared world state, so it reads this projection instead,
 * which carries only what gets drawn. Same shape for all three kinds, hence the flat `kind`.
 */
export interface BoardPieceRow {
  kind: string;
  id: number;
  nation: string | null;
  type_key: string | null;
  planet_id: string | null;
  q: number | null;
  r: number | null;
  layer: number | null;
  /**
   * A CARRIER's journey — `board_pieces` exposes these for shipment-enabled units only, null for
   * everything else. Optional so rows read before the columns existed still type-check.
   */
  route?: RouteStep[] | null;
  /**
   * The stretch of the INTERVAL COUNTER this journey runs over (`game_time()`), not moments in the
   * day — so a pause freezes it and a change of interval length does not move it. Postgres
   * `numeric` arrives as a string over the wire.
   */
  departed_interval?: number | string | null;
  arrives_interval?: number | string | null;
  /**
   * The per-type number ("Truck 2") — what the dashboard shows, and what complete_shipment() looks a
   * delivery DESTINATION up by. Optional so rows read before the column existed still type-check.
   */
  type_id?: number | null;
  /**
   * Quarter-turn in degrees for a structure; any whole degree 0..359 for a unit (where it last
   * stopped or fired, 20261216211000 — read through `unitFacingOf`). Optional, and read through
   * {@link facingOf}, so the board keeps working against a database where
   * `20261211100000_structure_facing.sql` has not been applied yet — those rows simply draw at 0.
   */
  facing?: number | string | null;
  /**
   * The attachments on this host (a unit or facility row), as `[{ type, count }]` ordered by type;
   * `[]` for no riders and for settlements. Read through {@link ridersOf}. Optional so rows read
   * before the column existed (the A1 military migration) still type-check — they draw no riders.
   */
  riders?: LoadoutRider[] | null;
  /**
   * How many members a unit row is (R2-7): 2..4 for a group of Troops or Space Fighters, 1 for
   * everything else (facilities and settlements included). Read through `groupSizeOf`. Optional so
   * rows read before the column existed still type-check — they draw as single pieces.
   */
  group_size?: number | null;
  /**
   * Workers working at a facility row (20261217230000); 0 for everything else. Read by nothing now:
   * the worker drawn at its facility was tabled (founder, 2026-12-17 — DEFERRED_TODO.md).
   */
  workers?: number | string | null;
}

/** One step of a stored route. `p` is the planet it is on, or null for the between-planets grid. */
/**
 * One step of a stored route. The board and the database call this a route step; the drawing code
 * calls it a flight step — it is one type, declared with the rest of the journey model.
 */
export type RouteStep = FlightStep;

/** One resource aboard a shipment, from the `shipment_items` manifest. */
export interface ShipmentCargo {
  resource: string;
  amount: number;
}

/**
 * One row of the `world_shipments` view — every shipment in flight, every nation.
 *
 * The `shipments` table is scoped to the nation that SENT each row; this is the shared ledger.
 * It carries the journey (where from, where to, when it left), the route the PLAYER chose, and the
 * manifest — everything the board needs to draw a convoy moving, without a second query.
 *
 * `route` is null on shipments created before routing existed, and `cargo` is empty until the
 * manifest migration is applied — both are normal, and neither is a reason to drop the row.
 */
export interface WorldShipmentRow {
  shipment_id: number;
  origin_nation: string | null;
  destination_nation: string | null;
  /** Legacy free-text destination, kept while the spatial columns take over. */
  destination: string | null;
  unit_type: string | null;
  unit_id: number | null;
  /** Departure time — the zero point `travel.locateAtTime` measures progress from. */
  departed_at: string | null;
  origin_planet_id: string | null;
  origin_q: number | null;
  origin_r: number | null;
  dest_planet_id: string | null;
  dest_q: number | null;
  dest_r: number | null;
  route: RouteStep[] | null;
  cargo: ShipmentCargo[];
}

/** The live rows the board reads, exactly as `useGameData()` hands them over. */
export interface LivePieceInput {
  planets: readonly Planet[];
  units: readonly Unit[];
  facilities: readonly Facility[];
  settlements: readonly Settlement[];
}

/**
 * `planet_id` → board slot, for the planets the 2×2 layout can actually show.
 *
 * Rows with a non-integer or out-of-range slot are skipped: the board has exactly
 * {@link SLOT_COUNT} tiles, and silently folding a slot-7 planet onto tile 3 would draw
 * pieces on a planet they are not standing on.
 */
export function planetSlotsById(planets: readonly Planet[]): Map<string, number> {
  const slots = new Map<string, number>();
  for (const planet of planets) {
    if (!planet || typeof planet.planet_id !== 'string') continue;
    const { slot } = planet;
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) continue;
    slots.set(planet.planet_id, slot);
  }
  return slots;
}

/** True when a row carries a complete planet-local cell reference. */
function placedAt(
  row: { planet_id: string | null; q: number | null; r: number | null },
  slots: ReadonlyMap<string, number>,
): { slot: number; planetId: string; q: number; r: number } | null {
  const { planet_id: planetId, q, r } = row;
  if (typeof planetId !== 'string' || planetId.length === 0) return null;
  if (!Number.isInteger(q) || !Number.isInteger(r)) return null;
  const slot = slots.get(planetId);
  if (slot === undefined) return null;
  return { slot, planetId, q: q as number, r: r as number };
}

/**
 * The `slot` of a unit parked in OPEN SPACE, between the planets. No tile has it, so no tile draws
 * it — the board draws it in world space instead.
 */
export const SPACE_SLOT = -1;

/** A unit with a cell but no planet is parked in open space — the one planetless row the board shows. */
function parkedInSpace(
  row: { planet_id: string | null; q: number | null; r: number | null },
): { slot: number; planetId: null; q: number; r: number } | null {
  if (row.planet_id !== null && row.planet_id !== undefined) return null;
  if (!Number.isInteger(row.q) || !Number.isInteger(row.r)) return null;
  return { slot: SPACE_SLOT, planetId: null, q: row.q as number, r: row.r as number };
}

/** Normalise the nullable `layer` column: only a finite integer is a real tier. */
function layerOf(layer: number | null | undefined): number | null {
  return Number.isInteger(layer) ? (layer as number) : null;
}

/** Normalise a DB type key: a non-empty string, else null (→ fallback silhouette). */
function typeKeyOf(key: unknown): string | null {
  return typeof key === 'string' && key.length > 0 ? key : null;
}

/**
 * Read a row's `riders` defensively: one entry per type with a whole, positive count, ordered by
 * type. Anything else — a row from before the column existed, a malformed entry — contributes
 * nothing, so the worst case is a host drawn with its own art rather than a board that fails.
 */
export function ridersOf(value: unknown): LoadoutRider[] {
  if (!Array.isArray(value)) return [];
  const counts = new Map<string, number>();
  for (const raw of value) {
    const type = (raw as { type?: unknown } | null)?.type;
    const count = Number((raw as { count?: unknown } | null)?.count);
    if (typeof type !== 'string' || type.length === 0 || !Number.isInteger(count) || count < 1) continue;
    counts.set(type, (counts.get(type) ?? 0) + count);
  }
  return [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([type, count]) => ({ type, count }));
}

/** A unit is on the board only in the `placed` state — not stored, attached or carried. */
function isOnBoard(u: Unit): boolean {
  return unitState(u) === 'placed';
}

/**
 * Every placed piece across the three tables, in a single draw list.
 *
 * Ordering is stable and deterministic: settlements, then facilities, then units, each in
 * the order the context supplied them — so React keys and draw order don't churn between
 * realtime refreshes.
 */
export function livePieces(input: LivePieceInput): LivePiece[] {
  const slots = planetSlotsById(input.planets);
  if (slots.size === 0) return [];

  const pieces: LivePiece[] = [];

  for (const s of input.settlements ?? []) {
    const at = placedAt(s, slots);
    if (!at) continue;
    pieces.push({
      key: `settlement:${s.global_id}`,
      kind: 'settlement',
      globalId: s.global_id,
      ...at,
      layer: layerOf(s.layer),
      nationId: typeKeyOf(s.owner_nation),
      typeKey: typeKeyOf(s.settlement_type),
      facing: facingOf(s.facing),
    });
  }

  for (const f of input.facilities ?? []) {
    const at = placedAt(f, slots);
    if (!at) continue;
    pieces.push({
      key: `facility:${f.global_id}`,
      kind: 'facility',
      globalId: f.global_id,
      ...at,
      layer: layerOf(f.layer),
      nationId: typeKeyOf(f.owner_nation),
      typeKey: typeKeyOf(f.facility_type),
      facing: facingOf(f.facing),
    });
  }

  for (const u of input.units ?? []) {
    if (!isOnBoard(u)) continue;
    const at = placedAt(u, slots);
    if (!at) continue;
    const size = groupSizeOf(u);
    pieces.push({
      key: `unit:${u.global_id}`,
      kind: 'unit',
      globalId: u.global_id,
      ...at,
      layer: layerOf(u.layer),
      nationId: typeKeyOf(u.nation_id),
      // Units carry no stored facing: a travelling unit's heading comes from its route.
      facing: 0,
      typeKey: typeKeyOf(u.unit_type),
      ...(size > 1 ? { groupSize: size } : {}),
    });
  }

  return pieces;
}

/**
 * The signed-in nation's OWN rows, in `board_pieces` shape.
 *
 * A degraded fallback for when the view is unavailable — most obviously before its migration has
 * been applied. It restores exactly the old behaviour (you see your own nation and nobody else's)
 * rather than emptying the board, so a missing view is a smaller board, never a broken one.
 * Everything else downstream is identical, which is the point: one draw path, two sources.
 *
 * It follows the view's rules for units: a unit stored in a base, attached to a host or carried
 * as cargo is left out (rule 12 — off the board), each unit or facility host lists its
 * attachments in `riders`, counted from the same rows (a rider is always its host's nation's), and
 * `group_size` is the unit's own (1 for structures, as the view gives them — R2-7).
 */
export function boardRowsFromOwnTables(input: LivePieceInput): BoardPieceRow[] {
  const units = input.units ?? [];
  const rows: BoardPieceRow[] = [];
  for (const f of input.facilities ?? []) {
    rows.push({ kind: 'facility', id: f.global_id, nation: f.owner_nation ?? null, type_key: f.facility_type ?? null, planet_id: f.planet_id ?? null, q: f.q ?? null, r: f.r ?? null, layer: f.layer ?? null, riders: ridersOn(units, { kind: 'facility', id: f.global_id }), group_size: 1 });
  }
  for (const s of input.settlements ?? []) {
    rows.push({ kind: 'settlement', id: s.global_id, nation: s.owner_nation ?? null, type_key: s.settlement_type ?? null, planet_id: s.planet_id ?? null, q: s.q ?? null, r: s.r ?? null, layer: s.layer ?? null, riders: [], group_size: 1 });
  }
  for (const u of units) {
    if (!isOnBoard(u)) continue;
    rows.push({ kind: 'unit', id: u.global_id, nation: u.nation_id ?? null, type_key: u.unit_type ?? null, planet_id: u.planet_id ?? null, q: u.q ?? null, r: u.r ?? null, layer: u.layer ?? null, riders: ridersOn(units, { kind: 'unit', id: u.global_id }), group_size: groupSizeOf(u) });
  }
  return rows;
}

/** `board_pieces.kind` → the drawable kind. Anything else is a row we have no silhouette for. */
const ROW_KINDS: Readonly<Record<string, PieceKind>> = {
  facility: 'facility',
  settlement: 'settlement',
  unit: 'unit',
};

/**
 * Which manifest category holds a kind's art.
 *
 * The DB splits type keys across three tables (`unit_type` / `facility_type` / `settlement_type`)
 * but the manifest mirrors that split one-for-one, so the kind alone says where to look.
 */
export const PIECE_CATEGORY: Readonly<Record<PieceKind, AssetCategory>> = {
  unit: 'unit_types',
  facility: 'facility_types',
  settlement: 'settlement_types',
};

/** Legal quarter-turns, in the order the rotate control steps through them. */
export const FACINGS = [0, 90, 180, 270] as const;

/**
 * Read a row's `facing` defensively. Anything that is not one of the four quarter-turns — or one of
 * the six hex directions a BRIDGE section faces (`bridges.ts`) — becomes 0: a row written before the
 * column existed, a unit (always 0), or a numeric that arrived as a string over the wire. Drawing a
 * piece at its default beats refusing to draw it.
 */
export function facingOf(value: number | string | null | undefined): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && ((FACINGS as readonly number[]).includes(n) || isBridgeFacing(n)) ? n : 0;
}

/**
 * Every placed piece from the shared `board_pieces` view, in one draw list.
 *
 * The same selection rules as {@link livePieces} — a piece needs a known planet and integer
 * `q`/`r`, and its planet's `slot` decides which tile it lands on — applied to the all-nations
 * projection rather than to the signed-in nation's own rows. Ordering follows the view, which
 * lists facilities, then settlements, then units, so keys and draw order stay stable across
 * refetches the same way {@link livePieces} does.
 *
 * This is the board's ONE draw path. When the view is missing, the provider feeds it the
 * nation's own rows in the same shape ({@link boardRowsFromOwnTables}), so both sources agree
 * about what "placed" means: stored, attached and carried units are never drawn (the view's
 * `hosting is null and inactive_facility is null`), and a host's `riders` pick its loadout art.
 */
export function boardPieces(
  rows: readonly BoardPieceRow[] | null | undefined,
  planets: readonly Planet[],
): LivePiece[] {
  const slots = planetSlotsById(planets);
  if (slots.size === 0) return [];

  const pieces: LivePiece[] = [];
  for (const row of rows ?? []) {
    const kind = ROW_KINDS[row.kind];
    if (!kind) continue;
    // A Worker is never a piece on the board (founder, 2026-12-17). `place_piece` refuses them, so
    // this only skips older data.
    if (kind === 'unit' && row.type_key === WORKER_TYPE) continue;
    const at =
      placedAt({ planet_id: row.planet_id, q: row.q, r: row.r }, slots) ??
      (kind === 'unit' ? parkedInSpace(row) : null);
    if (!at) continue;
    const journey = kind === 'unit' && at.planetId !== null ? journeyOf(row, at.planetId) : null;
    const crossJourney = kind === 'unit' && !journey ? crossJourneyOf(row, at.planetId) : null;
    // PAUSED in mid-air: a held route (no clock) whose first step is a mid-air waypoint. It hovers
    // at the cruise of the trip it is holding — its own planet's, or the deeper one between planets.
    const held = kind === 'unit' && !journey && !crossJourney ? heldRoute(row) : null;
    const cruise = held && (held[0].fl === true || leavesPlanet(held)) ? FLIGHT_ALTITUDE : AIR_CRUISE_ALTITUDE;
    const hover = held && startsAirborne(held) ? cruise * liftFrom(held) : 0;
    const point = held ? heldPoint(row, { planetId: at.planetId, q: at.q, r: at.r }) : null;
    const riders = kind === 'settlement' ? [] : ridersOf(row.riders);
    // A group of Troops or Space Fighters is one piece, drawn as its members, linked (R2-7, 2026-12-17).
    const size = kind === 'unit' ? groupSizeOf(row) : 1;
    pieces.push({
      key: `${kind}:${row.id}`,
      kind,
      globalId: row.id,
      ...at,
      layer: layerOf(row.layer),
      // A unit points any whole degree (where it last stopped or fired, 20261216211000); a structure
      // stands at a quarter turn.
      facing: kind === 'unit' ? unitFacingOf(row.facing) : facingOf(row.facing),
      nationId: typeKeyOf(row.nation),
      typeKey: typeKeyOf(row.type_key),
      ...(journey ? { journey } : {}),
      ...(crossJourney ? { crossJourney } : {}),
      ...(hover > 0 ? { hover } : {}),
      ...(point ? { point } : {}),
      ...(riders.length > 0 ? { riders } : {}),
      ...(size > 1 ? { groupSize: size } : {}),
    });
  }
  return pieces;
}

/**
 * Bucket the draw list by board slot, so each tile can render only its own pieces
 * (they live inside that tile's rotating group and must spin with its surface).
 * Always returns exactly `slotCount` buckets, empty ones included.
 */
export function piecesBySlot(
  pieces: readonly LivePiece[],
  slotCount: number = SLOT_COUNT,
): LivePiece[][] {
  const bySlot: LivePiece[][] = Array.from({ length: slotCount }, () => []);
  for (const piece of pieces) {
    if (piece.slot >= 0 && piece.slot < slotCount) bySlot[piece.slot].push(piece);
  }
  return bySlot;
}

/**
 * Colour for a piece's owning nation — the SAME per-nation palette the leaderboard and the
 * tile labels use (`styleConstants.nationColors`), so one nation reads as one colour across
 * the whole app. Unknown/absent owner falls back to the neutral placeholder tint.
 *
 * `chosen` is the per-nation colour the GAME holds (`nation.piece_color`), which wins when a nation
 * has one. Nothing fills it yet: the column exists and is NULL for all 26 nations, and a player's
 * RLS on `nation` returns only their OWN row, so showing every nation's chosen colour needs the
 * colours exposed as shared world data first (a migration, owner-gated — see ART_NOTES.md). Until
 * then every caller passes nothing and the palette below is the dev colour set, which is also what
 * the founder asked for: "you can assign temporary colors now for dev purposes" (2026-12-02).
 */
export function pieceColor(
  nationId: string | null | undefined,
  chosen?: Readonly<Record<string, string | null>>,
): string {
  if (!nationId) return PLACEHOLDER_TILE_COLOR;
  return chosen?.[nationId] || nationColors[nationId] || PLACEHOLDER_TILE_COLOR;
}

/** Human-readable kind label, for the legend and (later) hover labels. */
export const PIECE_KIND_LABEL: Record<PieceKind, string> = {
  unit: 'Unit',
  facility: 'Facility',
  settlement: 'Settlement',
};

/** How many pieces of each kind are drawn — powers the on-screen live-layer readout. */
export function countByKind(pieces: readonly LivePiece[]): Record<PieceKind, number> {
  const counts: Record<PieceKind, number> = { unit: 0, facility: 0, settlement: 0 };
  for (const piece of pieces) counts[piece.kind] += 1;
  return counts;
}
