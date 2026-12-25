/**
 * cellOccupancy.ts — who may END UP on a cell: one piece per cell, except Troops and Tanks.
 *
 * Founder, 2026-12-16: "Only troops and tanks should ever be placed in the same cell."
 *
 * The client's copy of `cell_taken_refusal` (migration 20261216212000), so a placement or a route
 * the server would refuse is refused on the click, in the SAME sentence. The server is the authority;
 * this only saves the round trip.
 *
 *   - A cell has a ground level and an air level; open space is all air. Each holds one piece —
 *     except that any number of Troops and Tanks ({@link crowds}) share a ground cell.
 *   - No unit stands on a building; no building goes where a unit stands. A flyer in the air above
 *     a cell does not conflict with what is on the ground.
 *   - A piece on its way somewhere is not on any cell yet: it counts where it ends up.
 *   - A BRIDGE section's cell is the exception (founder, 2026-12-24): one driving piece may stand on
 *     its deck and one boat beneath it, each still alone on its own level of the bridge. It needs the
 *     units' movement domains, which `domainOf` supplies; without it a unit may still go onto a
 *     bridge, but two units are judged as on any other cell (the server decides).
 *
 * Pure: no React, no three.js.
 */
import { crowds } from './cellCrowd';
import { isBridgeType } from './bridges';

export type CellLevel = 'ground' | 'air';
export type OccupantKind = 'unit' | 'facility' | 'settlement';

/** A piece standing on one level of a cell. */
export interface CellOccupant {
  kind: OccupantKind;
  typeKey: string | null;
  level: CellLevel;
  /** Identifies the piece, so a piece is never in its own way. */
  key: string;
}

/** The piece that would end up there. */
export interface Arriving {
  kind: OccupantKind;
  typeKey: string | null;
  level: CellLevel;
  /** True in open space (no planet). */
  inSpace?: boolean;
  /** The arriving piece's own key, skipped among the occupants. */
  key?: string;
}

/** How a sentence names a piece: "A Truck is", "An ICBM is", "Troops are". Mirrors `piece_on_cell_phrase`. */
export function occupantPhrase(typeKey: string | null | undefined): string {
  const type = typeKey && typeKey.length > 0 ? typeKey : 'piece';
  if (type === 'Troops') return 'Troops are';
  return `${/^[aeiou]/i.test(type) ? 'An' : 'A'} ${type} is`;
}

/** The structure's name in a sentence, as the server falls back to it. */
function structureType(o: CellOccupant): string {
  if (o.typeKey && o.typeKey.length > 0) return o.typeKey;
  return o.kind === 'settlement' ? 'Settlement' : 'Facility';
}

/** A unit type's movement domain (`unit_types.domain`: surface / sea / air), or null when unknown. */
export type DomainOf = (typeKey: string | null) => string | null | undefined;

/** The domains that use a bridge: driving pieces on its deck, boats beneath it. */
const BRIDGE_DOMAINS: ReadonlySet<string> = new Set(['surface', 'sea']);

/**
 * Why `arriving` cannot end up on a cell holding `occupants`, in the server's sentence — or null.
 * Occupants on the other level are ignored. Structures are checked before units, as the server does.
 * `domainOf` lets a bridge cell hold a driving piece and a boat at once (see the module comment).
 */
export function cellTakenRefusal(
  occupants: readonly CellOccupant[],
  arriving: Arriving,
  domainOf?: DomainOf,
): string | null {
  const here = occupants
    .filter((o) => o.level === arriving.level && (arriving.key === undefined || o.key !== arriving.key))
    .sort((a, b) => Number(a.kind === 'unit') - Number(b.kind === 'unit'));
  const bridgeHere = here.some((o) => o.kind === 'facility' && isBridgeType(o.typeKey));
  const domain = (typeKey: string | null): string | null => domainOf?.(typeKey) ?? null;
  for (const o of here) {
    if (arriving.kind !== 'unit') {
      if (o.kind === 'unit') return `${occupantPhrase(o.typeKey)} on that cell. A building needs a cell with no unit on it.`;
      return 'That cell is already occupied.';
    }
    if (o.kind !== 'unit') {
      // A driving piece goes onto a bridge, a boat beneath it.
      const usesBridge = !domainOf || BRIDGE_DOMAINS.has(domain(arriving.typeKey) ?? '');
      if (arriving.level === 'ground' && isBridgeType(o.typeKey) && usesBridge) continue;
      return `${occupantPhrase(structureType(o)).replace(/ is$/, '')} stands on that cell. Units cannot stand on a building.`;
    }
    // On a bridge's cell the deck and the water beneath are different places.
    const mine = domain(arriving.typeKey);
    const theirs = domain(o.typeKey);
    if (bridgeHere && mine !== null && theirs !== null && mine !== theirs) continue;
    if (arriving.level === 'ground' && crowds(arriving.typeKey) && crowds(o.typeKey)) continue;
    if (arriving.inSpace) {
      return `${occupantPhrase(o.typeKey)} already on that cell of open space. Only one piece can hold a cell of open space.`;
    }
    if (arriving.level === 'air') {
      return `${occupantPhrase(o.typeKey)} already in the air there. Only one piece can hold a spot in the air.`;
    }
    return `${occupantPhrase(o.typeKey)} already on that cell. Only Troops and Tanks can share a cell.`;
  }
  return null;
}

/** The minimum of a drawn piece the rule needs (a `LivePiece` fits). */
export interface OccupyingPiece {
  key: string;
  kind: OccupantKind;
  typeKey: string | null;
  q: number;
  r: number;
  planetId: string | null;
  /** Set (> 0) for a flyer held in the air. */
  hover?: number;
  journey?: { arrivesInterval: number };
  crossJourney?: { arrivesInterval: number };
}

/**
 * The pieces standing on cell `(q, r)` of `planetId` (null: open space), each on its level. A piece
 * whose journey has not arrived by `now` (game time, in intervals) is not on any cell; with no `now`,
 * any piece on a journey is taken to be on its way.
 */
export function occupantsAt(
  pieces: readonly OccupyingPiece[],
  planetId: string | null,
  q: number,
  r: number,
  now?: number,
): CellOccupant[] {
  const out: CellOccupant[] = [];
  for (const p of pieces ?? []) {
    if (p.planetId !== planetId || p.q !== q || p.r !== r) continue;
    const trip = p.journey ?? p.crossJourney;
    if (trip && (now === undefined || now < trip.arrivesInterval)) continue;
    const level: CellLevel = p.kind !== 'unit' ? 'ground' : planetId === null || (p.hover ?? 0) > 0 ? 'air' : 'ground';
    out.push({ kind: p.kind, typeKey: p.typeKey, level, key: p.key });
  }
  return out;
}

/** The minimum of a `board_pieces` row the rule needs (a `BoardPieceRow` fits). */
export interface OccupyingRow {
  kind: string;
  id: number;
  type_key: string | null;
  planet_id: string | null;
  q: number | null;
  r: number | null;
  route?: readonly { p?: string | null; a?: boolean }[] | null;
  departed_interval?: number | string | null;
  arrives_interval?: number | string | null;
}

const asKind = (k: string): OccupantKind | null =>
  k === 'unit' || k === 'facility' || k === 'settlement' ? k : null;

/**
 * {@link occupantsAt} for `board_pieces` rows: a row whose arrival is still ahead of `now` is on its
 * way (with no `now`, any row with an arrival is); a unit held with its first step in the air
 * (`a`, or no planet) hovers — `board_unit_level`'s reading.
 */
export function rowOccupantsAt(
  rows: readonly OccupyingRow[],
  planetId: string | null,
  q: number,
  r: number,
  now?: number,
): CellOccupant[] {
  const out: CellOccupant[] = [];
  for (const row of rows ?? []) {
    const kind = asKind(row.kind);
    if (!kind || row.planet_id !== planetId || row.q !== q || row.r !== r) continue;
    const arrives = row.arrives_interval == null ? null : Number(row.arrives_interval);
    if (arrives !== null && (now === undefined || now < arrives)) continue;
    const route = row.route;
    const heldInAir =
      kind === 'unit' &&
      row.departed_interval == null &&
      arrives === null &&
      Array.isArray(route) &&
      route.length >= 2 &&
      !!route[0] &&
      (route[0].a === true || route[0].p === null);
    const level: CellLevel = kind !== 'unit' ? 'ground' : planetId === null || heldInAir ? 'air' : 'ground';
    out.push({ kind, typeKey: row.type_key, level, key: `${kind}:${row.id}` });
  }
  return out;
}

/**
 * Why a unit of `typeKey` cannot END a journey on `(planetId, q, r)` — a planet's ground, or a cell
 * of open space (`planetId` null) — or null. `route_dest_refusal`'s standing-piece half; the server
 * also refuses a cell another piece is on its way to.
 */
export function routeEndRefusal(
  rows: readonly OccupyingRow[],
  unit: { id: number | null | undefined; typeKey: string | null | undefined },
  planetId: string | null,
  q: number,
  r: number,
  now?: number,
  domainOf?: DomainOf,
): string | null {
  return cellTakenRefusal(rowOccupantsAt(rows, planetId, q, r, now), {
    kind: 'unit',
    typeKey: unit.typeKey ?? null,
    level: planetId === null ? 'air' : 'ground',
    inSpace: planetId === null,
    key: unit.id == null ? undefined : `unit:${unit.id}`,
  }, domainOf);
}
