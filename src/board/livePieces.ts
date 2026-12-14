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
 *     `owner_nation` on facilities and settlements) and drives the piece colour.
 */
import type { Facility, Planet, Settlement, Unit } from '../types';
import type { AssetCategory } from '../lib/assetResolver';
import { SLOT_COUNT } from '../lib/boardGeometry';
import { PLACEHOLDER_TILE_COLOR } from '../lib/boardLayout';
import { nationColors } from '../styleConstants';
import {
  crossJourneyOf,
  heldRoute,
  journeyOf,
  leavesPlanet,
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
   */
  hover?: number;
  /**
   * The quarter-turn this piece is drawn at, in DEGREES (0/90/180/270), in the PLANET-LOCAL frame
   * — so it turns with the planet's spin rather than against it. Structures only; a unit is always
   * 0, because a travelling unit's heading comes from its route, not from a stored value.
   */
  facing: number;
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
   * Quarter-turn in degrees for a structure, 0 for a unit. Optional, and read through
   * {@link facingOf}, so the board keeps working against a database where
   * `20261211100000_structure_facing.sql` has not been applied yet — those rows simply draw at 0.
   */
  facing?: number | string | null;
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
    const at = placedAt(u, slots);
    if (!at) continue;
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
 */
export function boardRowsFromOwnTables(input: LivePieceInput): BoardPieceRow[] {
  const rows: BoardPieceRow[] = [];
  for (const f of input.facilities ?? []) {
    rows.push({ kind: 'facility', id: f.global_id, nation: f.owner_nation ?? null, type_key: f.facility_type ?? null, planet_id: f.planet_id ?? null, q: f.q ?? null, r: f.r ?? null, layer: f.layer ?? null });
  }
  for (const s of input.settlements ?? []) {
    rows.push({ kind: 'settlement', id: s.global_id, nation: s.owner_nation ?? null, type_key: s.settlement_type ?? null, planet_id: s.planet_id ?? null, q: s.q ?? null, r: s.r ?? null, layer: s.layer ?? null });
  }
  for (const u of input.units ?? []) {
    rows.push({ kind: 'unit', id: u.global_id, nation: u.nation_id ?? null, type_key: u.unit_type ?? null, planet_id: u.planet_id ?? null, q: u.q ?? null, r: u.r ?? null, layer: u.layer ?? null });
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
 * Every placed piece from the shared `board_pieces` view, in one draw list.
 *
 * The same selection rules as {@link livePieces} — a piece needs a known planet and integer
 * `q`/`r`, and its planet's `slot` decides which tile it lands on — applied to the all-nations
 * projection rather than to the signed-in nation's own rows. Ordering follows the view, which
 * lists facilities, then settlements, then units, so keys and draw order stay stable across
 * refetches the same way {@link livePieces} does.
 *
 * Kept beside `livePieces` rather than replacing it: the per-nation path is still what the board
 * falls back to when the view is missing, and both must agree about what "placed" means.
 */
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
 * Read a row's `facing` defensively. Anything that is not one of the four quarter-turns becomes 0:
 * a row written before the column existed, a unit (always 0), or a numeric that arrived as a
 * string over the wire. Drawing a piece at its default beats refusing to draw it.
 */
export function facingOf(value: number | string | null | undefined): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && (FACINGS as readonly number[]).includes(n) ? n : 0;
}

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
    const at =
      placedAt({ planet_id: row.planet_id, q: row.q, r: row.r }, slots) ??
      (kind === 'unit' ? parkedInSpace(row) : null);
    if (!at) continue;
    const journey = kind === 'unit' && at.planetId !== null ? journeyOf(row, at.planetId) : null;
    const crossJourney = kind === 'unit' && !journey ? crossJourneyOf(row, at.planetId) : null;
    // PAUSED in mid-air: a held route (no clock) whose first step is a mid-air waypoint. It hovers
    // at the cruise of the trip it is holding — its own planet's, or the deeper one between planets.
    const held = kind === 'unit' && !journey && !crossJourney ? heldRoute(row) : null;
    const hover = held && startsAirborne(held) ? (leavesPlanet(held) ? FLIGHT_ALTITUDE : AIR_CRUISE_ALTITUDE) : 0;
    pieces.push({
      key: `${kind}:${row.id}`,
      kind,
      globalId: row.id,
      ...at,
      layer: layerOf(row.layer),
      facing: facingOf(row.facing),
      nationId: typeKeyOf(row.nation),
      typeKey: typeKeyOf(row.type_key),
      ...(journey ? { journey } : {}),
      ...(crossJourney ? { crossJourney } : {}),
      ...(hover > 0 ? { hover } : {}),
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
