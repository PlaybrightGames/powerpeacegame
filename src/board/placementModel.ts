/**
 * placementModel.ts — the pure decision layer behind LIVE piece placement on `/board`.
 *
 * `livePieces.ts` reads the database onto the board; this module is the other direction:
 * everything the board must decide BEFORE it asks the server to write a position, plus how
 * the server's answer is turned into something a person can read. No React, no three.js and
 * no Supabase here, so every rule below is unit-testable.
 *
 * THE SPLIT OF RESPONSIBILITY (read this before changing anything):
 *   - `src/lib/placement.ts` owns the RULES (`canPlace`, `isBuildable`, `buildTerritory`,
 *     `cellKey`). It is not reimplemented here — this module only assembles its inputs.
 *   - `place_piece()` (migration 20260817231000) owns OWNERSHIP and structure-vs-structure
 *     OCCUPANCY. It cannot see terrain: terrain lives in the baked mapData, client-side only.
 *     So the client must run `canPlace()` first; the server is the tamper guard, not the
 *     rules engine.
 *   - `classifyRpcMessage` (`src/lib/rpcStatus.ts`) owns SEVERITY. A `NOTICE:` from the
 *     server ("that cell is already occupied") is a refusal, not an error banner.
 *
 * OPEN GAME-DESIGN QUESTIONS this module has to touch (flagged, not silently decided):
 *   - land ownership comes from the host's painted cell owners (`planet_cells`), which the
 *     "flag" entity does not exist in the schema yet).
 *   - a nation with no anchors on a non-frontier planet has no territory there at all, so
 *     the gate is not applied to its first piece — otherwise the very first placement on a
 *     home planet would be impossible. See {@link placeContextFor}.
 */
import type { Facility, FacilityType, Planet, Settlement, Unit, UnitType } from '../types';
import { DEFAULT_TUNING } from '../lib/tuning';
import type { PlanetMap } from '../lib/mapData';
import {
  BRIDGE_BUILD_RULES,
  buildOwnedLand,
  canPlace,
  cellKey,
  type BuildRight,
  type PlaceContext,
  type PlacingPiece,
  type PlaceResult,
} from '../lib/placement';
import { classifyRpcMessage, type RpcSeverity } from '../lib/rpcStatus';
import { axialDistance, axialNeighbors, type Axial } from '../lib/hex';
import { TERRAIN_TYPES, type TerrainType } from '../lib/terrain';
import { TERRAIN_LABEL } from './cellPaintStyle';
import { MILITARY_BASE_TYPE, WORKER_TYPE, unitState } from '../lib/militaryState';
import { PIECE_KIND_LABEL, type LivePiece, type PieceKind } from './livePieces';
import { cellTakenRefusal, occupantsAt } from '../lib/cellOccupancy';
import { bridgeFacingOf, chainLengthIfPlaced, isBridgeType, MAX_BRIDGE_SECTIONS } from '../lib/bridges';
import { bridgeSectionsFromLive } from './bridgeBoard';

// ── The player's own unplaced pieces ─────────────────────────────────────────

/** One of the player's pieces that exists in the database but is not on the board yet. */
export interface PlaceablePiece {
  /** Stable key — `global_id` is only unique per table, so the kind is part of it. */
  key: string;
  kind: PieceKind;
  /** The row's `global_id`, i.e. `place_piece(p_id)`. */
  globalId: number;
  /** DB type key (`unit_type` / `facility_type` / `settlement_type`). */
  typeKey: string | null;
  /** What the selector shows, e.g. `Truck #12`. */
  label: string;
  /** Must stand on the shore — a facility whose type has `requires_coast` (Oxygen Condenser). */
  requiresCoast?: boolean;
  /** The only terrains it may stand on — its facility type's `allowed_terrains` (Oil Well: desert). */
  allowedTerrains?: readonly TerrainType[];
  /** Must stand on water touching land — its type's `requires_port` (Hydro Power Plant). */
  requiresPort?: boolean;
  /** Must stand on the planet's outer edge — its type's `requires_edge` (Solar Power Plant). */
  requiresEdge?: boolean;
  /**
   * The Military Base a STORED unit is waiting in. Rule 2: "When placing, it MUST be
   * placed in a cell right next to the military base" — so a piece carrying this may only go on a
   * cell touching the base, on the base's planet. Absent for everything else, whose rules are
   * unchanged.
   */
  base?: PlaceableBase;
}

/** Where a stored unit's Military Base stands, and what it is called. */
export interface PlaceableBase {
  globalId: number;
  /** "Military Base #1" — the dashboard's numbering. */
  label: string;
  planetId: string | null;
  q: number | null;
  r: number | null;
}

/** The rows the selector reads, as `useGameData()` hands them over. */
export interface PlaceableInput {
  units: readonly Unit[];
  facilities: readonly Facility[];
  settlements: readonly Settlement[];
  /**
   * The signed-in nation. Rows owned by anyone else are dropped — the context already
   * filters by nation, so this is a second belt on top of RLS, not the primary gate.
   * `null`/omitted keeps every row (used by tests and by the admin view of the data).
   */
  nationId?: string | null;
  /**
   * The facility types, for each facility's terrain rules (`requires_coast`, `allowed_terrains`,
   * `requires_port`, `requires_edge`). Omitted, every facility may go on any land.
   */
  facilityTypes?: readonly Pick<
    FacilityType,
    'facility_type' | 'requires_coast' | 'allowed_terrains' | 'requires_port' | 'requires_edge'
  >[];
  /** The unit types, for each unit's movement domain: a sea unit may only be placed on water. */
  unitTypes?: readonly Pick<UnitType, 'unit_type' | 'domain'>[];
}

/** The terrain rules one facility type carries, as {@link PlaceablePiece} holds them. */
/**
 * Where a unit of this movement domain may be PLACED: a sea unit (Barge, Frigate, Battleship) only on
 * water — the same cells it may sail ({@link DEFAULT_TUNING}`.passability.sea`). Founder, 2026-12-26:
 * sea units were refused on water and allowed on land, because units carried no terrain rule and fell
 * back to the land-only default. Other domains keep that default (undefined).
 */
export function seaUnitTerrains(domain: string | null | undefined): readonly TerrainType[] | undefined {
  return domain === 'sea' ? DEFAULT_TUNING.passability.sea : undefined;
}

type TerrainRule = Pick<PlaceablePiece, 'requiresCoast' | 'allowedTerrains' | 'requiresPort' | 'requiresEdge'>;

/**
 * A facility type's terrain rules, from its row (balance sheet 0.7b). Only the rules it actually
 * has are set; an unknown terrain name in `allowed_terrains` is dropped rather than trusted.
 */
export function terrainRuleOf(
  type: Pick<FacilityType, 'requires_coast' | 'allowed_terrains' | 'requires_port' | 'requires_edge'> | undefined,
): TerrainRule {
  if (!type) return {};
  const allowed = (type.allowed_terrains ?? []).filter((t): t is TerrainType =>
    (TERRAIN_TYPES as readonly string[]).includes(t),
  );
  return {
    ...(type.requires_coast === true ? { requiresCoast: true } : {}),
    ...(allowed.length > 0 ? { allowedTerrains: allowed } : {}),
    ...(type.requires_port === true ? { requiresPort: true } : {}),
    ...(type.requires_edge === true ? { requiresEdge: true } : {}),
  };
}

/**
 * True when a row carries NO board position. All four position columns are nullable and
 * "never placed" is the normal state, so this is the common case rather than an edge one.
 * Deliberately the exact complement of what `livePieces()` will draw: a row is placed when
 * it has a planet and integer `q`/`r`.
 */
function isUnplaced(row: { planet_id: string | null; q: number | null; r: number | null }): boolean {
  const placed =
    typeof row.planet_id === 'string' &&
    row.planet_id.length > 0 &&
    Number.isInteger(row.q) &&
    Number.isInteger(row.r);
  return !placed;
}

/** `Truck #12` — the type key when the row has one, else the kind. */
export function pieceLabel(kind: PieceKind, typeKey: string | null, globalId: number): string {
  const name = typeKey && typeKey.length > 0 ? typeKey : PIECE_KIND_LABEL[kind];
  return `${name} #${globalId}`;
}

const ownedBy = (owner: string | null | undefined, nationId: string | null | undefined): boolean =>
  !nationId || owner === nationId;

/**
 * Whether a unit belongs in the "Piece to place" list, under the unit state model
 * (`MILITARY_DESIGN.md` §1):
 *   - attached to a host or aboard a carrier: no — it goes wherever its host or carrier goes;
 *   - parked in open space (a cell, no planet): no — it IS placed, and rule 1 says a placed piece
 *     "can't be picked up and placed somewhere new";
 *   - otherwise: when it has no complete board position (the roster, or stored in a base — which
 *     may only go next to its base, see {@link baseRefusal}).
 */
function unitIsPlaceable(u: Unit): boolean {
  // A Worker is never a piece on the board (founder, 2026-12-17): it is drawn at the facility it
  // works. `place_piece` refuses one too, so this only keeps it off the list.
  if (u.unit_type === WORKER_TYPE) return false;
  const state = unitState(u);
  if (state === 'attached' || state === 'carried') return false;
  const inOpenSpace = (u.planet_id === null || u.planet_id === undefined) && Number.isInteger(u.q) && Number.isInteger(u.r);
  return !inOpenSpace && isUnplaced(u);
}

/** The base a stored unit is waiting in, as the placement rules need it. */
function baseOf(u: Unit, facilities: readonly Facility[]): PlaceableBase | undefined {
  if (unitState(u) !== 'stored') return undefined;
  const id = u.inactive_facility as number;
  const f = facilities.find((x) => x.global_id === id);
  if (!f) return { globalId: id, label: MILITARY_BASE_TYPE, planetId: null, q: null, r: null };
  return {
    globalId: f.global_id,
    label: f.custom_name || `${f.facility_type} #${f.type_id ?? f.global_id}`,
    planetId: typeof f.planet_id === 'string' ? f.planet_id : null,
    q: Number.isInteger(f.q) ? f.q : null,
    r: Number.isInteger(f.r) ? f.r : null,
  };
}

/**
 * Every piece the player owns that has no board position yet, in a single list.
 *
 * Ordering matches `livePieces()` — settlements, then facilities, then units, each in the
 * order the context supplied them — so the selector doesn't reshuffle on every refetch.
 */
export function unplacedPieces(input: PlaceableInput): PlaceablePiece[] {
  const { nationId } = input;
  const out: PlaceablePiece[] = [];

  for (const s of input.settlements ?? []) {
    if (!isUnplaced(s) || !ownedBy(s.owner_nation, nationId)) continue;
    const typeKey = typeof s.settlement_type === 'string' ? s.settlement_type : null;
    out.push({
      key: `settlement:${s.global_id}`,
      kind: 'settlement',
      globalId: s.global_id,
      typeKey,
      label: pieceLabel('settlement', typeKey, s.global_id),
    });
  }

  const typeRows = new Map((input.facilityTypes ?? []).map((t) => [t.facility_type, t]));
  for (const f of input.facilities ?? []) {
    if (!isUnplaced(f) || !ownedBy(f.owner_nation, nationId)) continue;
    const typeKey = typeof f.facility_type === 'string' ? f.facility_type : null;
    out.push({
      key: `facility:${f.global_id}`,
      kind: 'facility',
      globalId: f.global_id,
      typeKey,
      label: pieceLabel('facility', typeKey, f.global_id),
      ...terrainRuleOf(typeKey ? typeRows.get(typeKey) : undefined),
    });
  }

  const unitDomains = new Map((input.unitTypes ?? []).map((t) => [t.unit_type, t.domain]));
  for (const u of input.units ?? []) {
    if (!unitIsPlaceable(u) || !ownedBy(u.nation_id, nationId)) continue;
    const typeKey = typeof u.unit_type === 'string' ? u.unit_type : null;
    const base = baseOf(u, input.facilities ?? []);
    const water = typeKey ? seaUnitTerrains(unitDomains.get(typeKey)) : undefined;
    out.push({
      key: `unit:${u.global_id}`,
      kind: 'unit',
      globalId: u.global_id,
      typeKey,
      label: base
        ? `${pieceLabel('unit', typeKey, u.global_id)} — in ${base.label}`
        : pieceLabel('unit', typeKey, u.global_id),
      ...(base ? { base } : {}),
      ...(water ? { allowedTerrains: water } : {}),
    });
  }

  return out;
}

// ── Where a click may land ───────────────────────────────────────────────────

/** The planet occupying a board slot, or null when the DB has no row for it. */
export function planetForSlot(planets: readonly Planet[], slot: number): Planet | null {
  for (const p of planets ?? []) {
    if (p && typeof p.planet_id === 'string' && p.slot === slot) return p;
  }
  return null;
}

/**
 * Cells a structure may not be placed on because another STRUCTURE stands there — `place_piece()`'s
 * structure-on-structure check ("Another structure already stands on that cell."). Units on a cell
 * are judged separately, by the one-piece-per-cell rule in {@link placementIntent}
 * (`src/lib/cellOccupancy.ts`, 20261216212000).
 */
export function occupiedStructureCells(pieces: readonly LivePiece[]): Set<string> {
  const cells = new Set<string>();
  for (const p of pieces ?? []) {
    if (p.kind === 'unit') continue;
    cells.add(cellKey(p.q, p.r));
  }
  return cells;
}

/**
 * How far (in hex cells) a nation's territory spreads from each anchor.
 *
 * PLACEHOLDER — pending game design. It is a named constant in one place precisely so the
 * founder can set the real number without hunting through the renderer.
 */
/** Everything needed to judge one click on one planet. */
export interface PlaceContextInput {
  /** The planet's baked/generated terrain — the only place terrain exists. */
  map: PlanetMap;
  /** The live pieces already drawn on THIS planet (occupancy). */
  pieces: readonly LivePiece[];
  /** The placing nation. */
  nationId: string | null | undefined;
  /** `planets.is_frontier` — an open body (the moon) that anyone may build on. */
  frontier: boolean;
  /**
   * Owner of a cell from the host's painted labels, or `null` for unpainted land. Omitted while a
   * planet has no painted set, which leaves every cell open — see {@link buildOwnedLand}.
   */
  cellOwner?: (q: number, r: number) => string | null;
  /** The unused build rights this nation holds ({@link activeBuildRights}). */
  buildRights?: readonly BuildRight[];
  /** The planet being built on, and the piece being placed — for a right that names either. */
  planetId?: string | null;
  piece?: PlacingPiece | null;
  /** The piece must stand on the shore (its facility type's `requires_coast`). */
  requiresCoast?: boolean;
  /** Its facility type's `allowed_terrains`, `requires_port` and `requires_edge` (balance 0.7b). */
  allowedTerrains?: readonly TerrainType[];
  requiresPort?: boolean;
  requiresEdge?: boolean;
  /** The piece is a bridge section, which may stand on water ({@link BRIDGE_BUILD_RULES}). */
  bridge?: boolean;
}

/**
 * Assemble the {@link PlaceContext} `canPlace()` consumes: terrain from the map, occupancy
 * from the live structures, and land ownership from the host's painted cell owners.
 *
 * The land gate is skipped entirely on a frontier body (the DB's own `is_frontier`, not a guess).
 * Everywhere else it applies, and an unpainted cell passes — so a planet nobody has painted yet
 * behaves exactly as it did before the rule existed. The old "first placement would be impossible"
 * problem is gone with the radius rule that caused it: ownership no longer grows from your own
 * pieces, so there is no chicken-and-egg to work around.
 */
export function placeContextFor(input: PlaceContextInput): PlaceContext {
  const occupied = occupiedStructureCells(input.pieces);
  const requiresCoast = input.requiresCoast === true;
  const rules = input.bridge ? BRIDGE_BUILD_RULES : undefined;
  const terrain = {
    ...(input.allowedTerrains && input.allowedTerrains.length > 0 ? { allowedTerrains: input.allowedTerrains } : {}),
    ...(input.requiresPort ? { requiresPort: true } : {}),
    ...(input.requiresEdge ? { requiresEdge: true } : {}),
  };
  if (input.frontier) return { map: input.map, occupied, requiresCoast, rules, ...terrain };
  return {
    map: input.map,
    occupied,
    requiresCoast,
    rules,
    ...terrain,
    onOwnLand: buildOwnedLand({
      nationId: input.nationId ?? '',
      cellOwner: input.cellOwner,
      buildRights: input.buildRights,
      planetId: input.planetId,
      piece: input.piece,
    }),
  };
}

/**
 * The client-side gate: may this piece go on cell `(q, r)`? Thin on purpose — the rules are
 * `canPlace()`'s, this only wires the context up. Must pass before the RPC is issued.
 */
export function checkPlacement(q: number, r: number, input: PlaceContextInput): PlaceResult {
  return canPlace(q, r, placeContextFor(input));
}

/** The elevation tier to store with a placement — the baked layer of the cell landed on. */
export function layerAt(map: PlanetMap, q: number, r: number): number {
  return map.tileAt(q, r)?.layer ?? 0;
}

// ── One click → either a refusal or an RPC call ──────────────────────────────

/** Exactly the arguments `place_piece(p_kind, p_id, p_planet_id, p_q, p_r, p_layer)` takes. */
export interface PlacePieceArgs {
  p_kind: PieceKind;
  p_id: number;
  p_planet_id: string;
  p_q: number;
  p_r: number;
  p_layer: number;
  /**
   * Quarter-turn to place the structure at, in degrees (0/90/180/270). Units ignore it — their
   * heading comes from their route — and `place_piece()` does not write it for them.
   */
  p_facing: number;
}

/**
 * Fold any facing to one of the four legal quarter-turns, matching the CHECK constraint in
 * `20261211100000_structure_facing.sql`. Keeping it here means the client never produces an
 * argument the database would reject — the same guarantee `placementIntent` gives for terrain.
 */
export function normaliseFacing(facing: number | null | undefined): number {
  if (typeof facing !== 'number' || !Number.isFinite(facing)) return 0;
  const wrapped = ((Math.trunc(facing) % 360) + 360) % 360;
  return wrapped % 90 === 0 ? wrapped : 0;
}

/** Everything one click on the board carries. */
export interface PlacementIntentInput {
  /** The piece the player chose, or null if they chose none. */
  piece: PlaceablePiece | null;
  /** The signed-in nation, or null when nobody is signed in. */
  nationId: string | null | undefined;
  /** Board slot clicked, and the planets table (the slot's `planet_id` comes from there). */
  slot: number;
  planets: readonly Planet[];
  /** The clicked cell and that planet's terrain. */
  q: number;
  r: number;
  map: PlanetMap;
  /** Live pieces already on THAT planet (occupancy). */
  pieces: readonly LivePiece[];
  /** The quarter-turn the player has dialled up on the placement bar. Defaults to 0. */
  facing?: number;
  /**
   * Owner of a cell from the host's painted labels (`null` = unpainted). Omit it when the planet has
   * no painted set; every cell then reads as open, which is how the board behaves today.
   */
  cellOwner?: (q: number, r: number) => string | null;
  /** The unused build rights this nation holds ({@link activeBuildRights}). */
  buildRights?: readonly BuildRight[];
  /**
   * Game time now, in intervals: a piece whose journey has not arrived by then is on its way, on no
   * cell. Omitted, every piece on a journey is taken to be on its way.
   */
  now?: number;
  /**
   * The HOST is placing (admin controls on), for `nationId` — which may be another nation. The host
   * may go anywhere (founder, 2026-12-26): the land rule and the stored-unit "next to its base" rule
   * are skipped, as `place_piece` skips them for `is_admin()`. Terrain, occupancy and the board's
   * edge still apply. A cell off that nation's land is warned about before confirming
   * ({@link offLandWarning}), not refused.
   */
  host?: boolean;
}

/** `cell_taken_refusal`'s structure-on-structure answer; the board says that one its own way. */
const STRUCTURE_ON_STRUCTURE = 'That cell is already occupied.';

/** Either "don't call the server, here's why" or "call it with exactly these arguments". */
export type PlacementIntent =
  | { ok: false; status: PlacementStatus }
  | { ok: true; args: PlacePieceArgs };

/**
 * Decide what one click means, without performing it.
 *
 * This is the guarantee the whole write path rests on: **no RPC is ever produced for a cell
 * `canPlace()` refuses**. Terrain and territory are invisible to `place_piece()` — the
 * database has no terrain — so if this ordering is ever broken, the server will cheerfully
 * put a factory in the ocean. Keeping the decision here (rather than inline in the click
 * handler) is what makes that ordering testable.
 */
export function placementIntent(input: PlacementIntentInput): PlacementIntent {
  const { piece, nationId, slot, planets, q, r, map, pieces } = input;
  // A unit is always sent as 0: `place_piece()` ignores facing for units, and sending the bar's
  // dialled-up value would imply the board stores something it does not. A bridge section faces one
  // of the six hex directions instead of a quarter turn.
  const bridge = input.piece?.kind === 'facility' && isBridgeType(input.piece.typeKey);
  const facing =
    input.piece?.kind === 'unit' ? 0 : bridge ? bridgeFacingOf(input.facing ?? 0) : normaliseFacing(input.facing);

  if (!nationId) {
    return {
      ok: false,
      status: { tone: 'notice', message: 'Sign in to place your pieces on the board.' },
    };
  }
  if (!piece) {
    return {
      ok: false,
      status: { tone: 'notice', message: 'Pick one of your pieces first, then click a cell.' },
    };
  }

  const planet = planetForSlot(planets, slot);
  if (!planet) {
    return {
      ok: false,
      status: {
        tone: 'notice',
        message: 'This tile has no planet row in the database, so nothing can be placed on it.',
      },
    };
  }

  const fromBase = input.host ? null : baseRefusal(piece.base, planet.planet_id, q, r);
  if (fromBase) return { ok: false, status: { tone: 'notice', message: fromBase } };

  // One piece per cell — Troops and Tanks may share (founder, 2026-12-16; `place_piece` since
  // 20261216212000), in the server's sentence. Structure-on-structure keeps its own wording below.
  if (map.tileAt(q, r)) {
    const taken = cellTakenRefusal(occupantsAt(pieces, planet.planet_id, q, r, input.now), {
      kind: piece.kind,
      typeKey: piece.typeKey,
      level: 'ground',
      key: piece.key,
    });
    if (taken && taken !== STRUCTURE_ON_STRUCTURE) return { ok: false, status: { tone: 'notice', message: taken } };
  }

  const verdict = checkPlacement(q, r, {
    map,
    pieces,
    nationId,
    // The host may place on any nation's land: no land gate, exactly as on the open frontier.
    frontier: planet.is_frontier || input.host === true,
    cellOwner: input.cellOwner,
    buildRights: input.buildRights,
    planetId: planet.planet_id,
    piece: { kind: piece.kind, id: piece.globalId },
    requiresCoast: piece.requiresCoast,
    allowedTerrains: piece.allowedTerrains,
    requiresPort: piece.requiresPort,
    requiresEdge: piece.requiresEdge,
    bridge,
  });
  if (!verdict.ok) return { ok: false, status: refusalStatus(verdict.reason, piece.allowedTerrains) };

  // A bridge joins the sections along its line, up to three (`place_piece` counts the same way).
  if (bridge) {
    const sections = bridgeSectionsFromLive(pieces.filter((p) => p.planetId === planet.planet_id));
    if (chainLengthIfPlaced(sections, q, r, facing, piece.key) > MAX_BRIDGE_SECTIONS) {
      return {
        ok: false,
        status: {
          tone: 'notice',
          message: `A bridge can be at most ${MAX_BRIDGE_SECTIONS} sections long — this one would join a bridge that is already that long.`,
        },
      };
    }
  }

  return {
    ok: true,
    args: {
      p_kind: piece.kind,
      p_id: piece.globalId,
      p_planet_id: planet.planet_id,
      p_q: q,
      p_r: r,
      p_layer: layerAt(map, q, r),
      p_facing: facing,
    },
  };
}

/**
 * The host's warning before placing a piece off its nation's land (founder, 2026-12-26: "Host can go
 * anywhere, but if outside of the nation's owned land, give that warning before placing"). Null on
 * the nation's own land, on the open frontier, and on a planet with no painted owners (where nobody
 * owns anything, so "outside its land" means nothing).
 */
export function offLandWarning(input: {
  nationId: string;
  frontier: boolean;
  cellOwner?: (q: number, r: number) => string | null;
  q: number;
  r: number;
}): string | null {
  if (input.frontier || !input.cellOwner) return null;
  const owner = input.cellOwner(input.q, input.r);
  if (owner === input.nationId) return null;
  return owner
    ? `This cell is not Nation ${input.nationId}'s land — it belongs to Nation ${owner}.`
    : `This cell is not Nation ${input.nationId}'s land — nobody owns it.`;
}

/**
 * Why a stored unit may not go on `(planetId, q, r)`, or null when it may — or when the
 * piece is not from a base at all. Rule 2: "it MUST be placed in a cell right next to the military
 * base … they don't get to freely choose to put it wherever, only adjacent cells of the base are
 * allowed." `place_piece` enforces the same on the server.
 */
export function baseRefusal(base: PlaceableBase | undefined, planetId: string, q: number, r: number): string | null {
  if (!base) return null;
  if (base.planetId === null || !Number.isInteger(base.q) || !Number.isInteger(base.r)) {
    return `${base.label} is not on the board, so there is no cell next to it to place this on.`;
  }
  if (base.planetId !== planetId) {
    return `It is stored in ${base.label}, on another planet — place it on a cell touching the base.`;
  }
  if (axialDistance({ q, r }, { q: base.q as number, r: base.r as number }) !== 1) {
    return `Place it on a cell touching ${base.label} — a piece from a base can only go right next to it.`;
  }
  return null;
}

/**
 * The cells a stored unit may be placed on: the six touching its base that the usual
 * rules (terrain, occupancy, land) also allow — what the board glows while it is chosen. Empty for
 * a piece that is not from a base, or a base on another tile than `slot`.
 */
export function baseCellsFor(input: Omit<PlacementIntentInput, 'q' | 'r'>): Axial[] {
  const base = input.piece?.base;
  if (!base || base.planetId === null || !Number.isInteger(base.q) || !Number.isInteger(base.r)) return [];
  if (planetForSlot(input.planets, input.slot)?.planet_id !== base.planetId) return [];
  return axialNeighbors({ q: base.q as number, r: base.r as number }).filter(
    (c) => placementIntent({ ...input, q: c.q, r: c.r }).ok,
  );
}

// ── Feedback ─────────────────────────────────────────────────────────────────

/** Why the client refused, in words. Keys are exactly `PlaceResult`'s reasons. */
type Refusal = Extract<PlaceResult, { ok: false }>['reason'];

export const REFUSAL_MESSAGE: Record<Refusal, string> = {
  'off-map': 'That cell is off the edge of the planet.',
  wasteland: '☢ That cell is nuclear wasteland: nothing can be built or placed there.',
  'unbuildable-terrain': 'That ground cannot be built on — pick land, not ocean or open space.',
  'wrong-terrain': 'That terrain is not allowed for this piece.',
  'not-coast': 'This has to be built on the shore — pick land right next to water. The moon has no shore.',
  'not-port': 'This has to be built on water right next to land.',
  'not-edge': 'This has to be built on the outer edge of the planet.',
  occupied: 'Another structure already stands on that cell.',
  'not-your-land':
    'That cell belongs to another nation. You need a build-rights contract to build there.',
};

/**
 * How a placement outcome is shown. The tone reuses the app's RPC severities, so a server
 * `NOTICE:` and a client refusal read the same way — both are "we did not place it", not
 * "something broke".
 */
export interface PlacementStatus {
  tone: RpcSeverity;
  message: string;
}

/** Tone in words, so the status never depends on colour alone (WCAG 1.4.1). */
export const TONE_LABEL: Record<RpcSeverity, string> = {
  success: 'Placed',
  notice: 'Not placed',
  error: 'Placement failed',
};

/** A client-side refusal, phrased for the player. Never reaches the server. */
export function refusalStatus(reason: Refusal, allowed?: readonly TerrainType[]): PlacementStatus {
  if (reason === 'wrong-terrain' && allowed && allowed.length > 0) {
    return { tone: 'notice', message: `This can only be placed on ${terrainList(allowed)}.` };
  }
  return { tone: 'notice', message: REFUSAL_MESSAGE[reason] };
}

/** "Desert", "Water", "Plain, Forest or Swamp" — the paint panel's own names. */
export function terrainList(types: readonly TerrainType[]): string {
  const names = types.map((t) => TERRAIN_LABEL[t]);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

/**
 * Strip the severity marker the game's RPCs prefix their payload with, for DISPLAY only.
 * Severity itself always comes from `classifyRpcMessage` — this never decides anything.
 */
function withoutMarker(text: string): string {
  const colon = text.indexOf(':');
  if (colon === -1) return text.trim();
  const marker = text.slice(0, colon).trim();
  // Only a bare ALL-CAPS marker ("SUCCESS", "CRITICAL ERROR") is chrome; anything else is
  // part of the sentence and must survive intact.
  if (!/^[A-Z ]+$/.test(marker)) return text.trim();
  return text.slice(colon + 1).trim();
}

const FALLBACK_MESSAGE: Record<RpcSeverity, string> = {
  success: 'The piece is on the board.',
  notice: 'The server did not place the piece.',
  error: 'The server refused the placement.',
};

/**
 * Turn `place_piece()`'s answer into a status line.
 *
 * `error` is the transport/Postgres error Supabase returns separately; when it is present
 * the call never ran, so it wins. Otherwise the payload's severity decides — via
 * `classifyRpcMessage`, never by matching strings here.
 */
export function statusFromRpc(
  data: unknown,
  error?: { message?: string } | null,
): PlacementStatus {
  if (error) {
    return { tone: 'error', message: error.message || FALLBACK_MESSAGE.error };
  }
  const tone = classifyRpcMessage(data);
  const text = typeof data === 'string' ? withoutMarker(data) : '';
  return { tone, message: text.length > 0 ? text : FALLBACK_MESSAGE[tone] };
}
