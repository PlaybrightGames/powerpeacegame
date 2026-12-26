/**
 * shipmentRouting.ts — deciding where a shipment is now, where it may go, and by which route.
 *
 * The board's sibling to `placementModel.ts`, and deliberately the same shape: a discriminated
 * intent (`ok` with RPC args, or `ok: false` with something to show the player), so every refusal
 * has one worded explanation and the component stays a renderer.
 *
 * The founder's three cases are ONE operation, which is why there is one verb here and one in SQL:
 *
 *   * a shipment created before anyone knew where it was going — a destination that is still null;
 *   * a shipment being sent somewhere for the first time;
 *   * a shipment being redirected mid-journey.
 *
 * The only thing that differs between them is WHERE IT STARTS, and that is a question this module
 * answers rather than a mode the player has to declare: a held shipment starts at its carrier's
 * cell; one already moving starts wherever it has got to, which `travel.locateAtTime` can say
 * exactly. Re-routing is therefore just sending, from now, from there.
 *
 * A destination is a CELL. The founder was explicit that "somewhere on the board" is a legal
 * destination on its own, not only a building — and a building stands on a cell anyway, so cells
 * are the general case. Unloading INTO a piece stays with `complete_shipment`.
 *
 * Pure: no three.js, no React, no I/O.
 */
import { routeOptions } from '../lib/routeOptions';
import { axialDistance, axialLine, axialNeighbors } from '../lib/hex';
import { isWater } from '../lib/terrain';
import { canRest } from '../lib/cost';
import { WASTELAND_REFUSAL } from '../lib/wasteland';
import { planetForSlot, type PlacementStatus } from './placementModel';
import type { BoardPieceRow, RouteStep, WorldShipmentRow } from './livePieces';
import type { Stock } from '../lib/inventory';
import { directFlight, type CrossRoute, type RouteContext } from '../lib/crossFrame';
import { planetPos, worldPos, type BoardPosition } from '../lib/boardPosition';
import type { PlanetMap } from '../lib/mapData';
import type { MovementTuning } from '../lib/tuning';
import type { Domain } from '../lib/terrain';
import type { Planet } from '../types';
import type { Axial } from '../lib/hex';
import { pathCumulativeCosts } from '../lib/pathfinding';
import { routeEndRefusal, type DomainOf } from '../lib/cellOccupancy';
import { isBridgeType, onBridgeDeck, NO_BRIDGES, type BridgeIndex } from '../lib/bridges';
import { bridgesOnPlanet } from './bridgeBoard';

/** A cell on a specific planet. `planetId` null means the between-planets travel grid. */
export interface RouteCell {
  planetId: string | null;
  q: number;
  r: number;
}

/** Whether a shipment is sitting somewhere or on its way. */
export type ShipmentPhase = 'held' | 'in-transit' | 'arrived';

export interface RoutableShipment {
  /** Stable React key. */
  key: string;
  shipmentId: number;
  /** `units.global_id` of the carrier, or null on a shipment with no unit. */
  unitId: number | null;
  unitType: string | null;
  phase: ShipmentPhase;
  /** Human summary of the manifest, e.g. `10 Copper Ore`. Empty when nothing is aboard. */
  cargoLabel: string;
  destination: RouteCell | null;
  route: RouteStep[] | null;
  departedAt: string | null;
}

/** `[{resource, amount}]` → `10 Copper Ore + 2 Steel`. */
export function cargoLabel(cargo: WorldShipmentRow['cargo']): string {
  return (cargo ?? []).map((c) => `${c.amount} ${c.resource}`).join(' + ');
}

/**
 * This nation's shipments, as things the board can route.
 *
 * Own-nation only: you can send cargo INTO another nation, but redirecting theirs is not yours to
 * do — the same rule `route_shipment()` enforces server-side.
 */
export function routableShipments(
  rows: readonly WorldShipmentRow[] | null | undefined,
  nationId: string | null,
): RoutableShipment[] {
  if (!nationId) return [];
  const out: RoutableShipment[] = [];
  for (const row of rows ?? []) {
    if (row.origin_nation !== nationId) continue;
    const hasRoute = Array.isArray(row.route) && row.route.length > 0;
    out.push({
      key: `shipment:${row.shipment_id}`,
      shipmentId: row.shipment_id,
      unitId: row.unit_id ?? null,
      unitType: row.unit_type ?? null,
      // No route or no departure means it is sitting still, whatever its `destination` text says.
      phase: hasRoute && row.departed_at ? 'in-transit' : 'held',
      cargoLabel: cargoLabel(row.cargo),
      destination:
        row.dest_q !== null && row.dest_r !== null
          ? { planetId: row.dest_planet_id, q: row.dest_q, r: row.dest_r }
          : null,
      route: hasRoute ? (row.route as RouteStep[]) : null,
      departedAt: row.departed_at ?? null,
    });
  }
  return out;
}

/**
 * The carriers standing next to a facility, which are the only ones it can load onto.
 *
 * The founder's rule: "the shipping unit needs to be in an adjacent cell to be able to load
 * anything onto it." Cargo is handed over the fence, not teleported across the planet — so the
 * board offers exactly the units that could physically take it, and a facility with none is a
 * facility that cannot ship yet. That is worth saying out loud to the player rather than showing
 * an empty dropdown with no explanation.
 *
 * "Adjacent" is the six hex neighbours, not the cell itself: a truck parked ON the warehouse is a
 * placement the board does not produce, and treating it as loadable would quietly legalise it.
 *
 * `carrierTypes` is the set of `unit_types` with `is_shipment_enabled` — DB-owned, passed in, never
 * guessed at from the type name.
 */
export function adjacentCarriers(
  origin: RouteCell,
  pieces: readonly BoardPieceRow[],
  nationId: string | null,
  carrierTypes: ReadonlySet<string>,
): BoardPieceRow[] {
  if (!nationId) return [];
  const neighbours = new Set(
    axialNeighbors({ q: origin.q, r: origin.r }).map((c) => `${c.q},${c.r}`),
  );
  return pieces.filter(
    (p) =>
      p.kind === 'unit' &&
      p.nation === nationId &&
      p.planet_id === origin.planetId &&
      p.q !== null &&
      p.r !== null &&
      neighbours.has(`${p.q},${p.r}`) &&
      p.type_key !== null &&
      carrierTypes.has(p.type_key),
  );
}

/**
 * Cells a convoy cannot drive through: every STRUCTURE standing on this planet — except a BRIDGE,
 * which is not in the way but the way itself: trucks cross it by its own rules (`bridgeStep`, ends
 * only) and boats pass under it.
 *
 * The founder's rule — "it can overlap with trucks but it can't drive through buildings". Units are
 * deliberately absent: two vehicles sharing a cell is fine, a lorry inside a warehouse is not. All
 * nations' structures block, not just your own; a rival's town is as solid as your own.
 *
 * `except` spares cells a route may use regardless — in practice the ORIGIN, so a unit can always
 * drive away from where it stands. Nothing spares a destination: no route ends on a building
 * (`routeOffer` turns a click on one into the best free cell beside it).
 */
export function blockedCells(
  pieces: readonly BoardPieceRow[],
  planetId: string | null,
  except: readonly RouteCell[] = [],
): Set<string> {
  const spared = new Set(except.map((c) => `${c.q},${c.r}`));
  const out = new Set<string>();
  for (const p of pieces) {
    if (p.kind === 'unit') continue; // vehicles share ground
    if (isBridgeType(p.type_key)) continue; // crossed or sailed under, never driven around
    if (p.planet_id !== planetId || p.q === null || p.r === null) continue;
    const key = `${p.q},${p.r}`;
    if (!spared.has(key)) out.add(key);
  }
  return out;
}

/**
 * The facility or settlement standing on a cell, if any — a BRIDGE excepted: a unit sent to a bridge
 * goes onto it (a truck) or under it (a boat), not to the cell beside it.
 */
export function structureAt(
  pieces: readonly BoardPieceRow[],
  planetId: string | null,
  q: number,
  r: number,
): BoardPieceRow | null {
  return (
    pieces.find(
      (p) => p.kind !== 'unit' && !isBridgeType(p.type_key) && p.planet_id === planetId && p.q === q && p.r === r,
    ) ?? null
  );
}

/**
 * The building or town NEXT TO a cell, or null when the cell stands alone.
 *
 * A vehicle never stops ON a building — it parks beside one — so "where is it going?" is answered
 * by the thing it will be standing next to. Used by the shipment panel and by a piece's card, which
 * must agree: the panel once named only a structure ON the clicked cell, so a truck sent to a
 * factory (and correctly routed to the cell beside it) was announced as going to "open ground"
 * while its card said "next to Tier IV Factory #2" (founder, 2026-11-29).
 */
export function adjacentStructure(
  pieces: readonly BoardPieceRow[],
  planetId: string | null,
  at: Axial,
): BoardPieceRow | null {
  return (
    pieces.find(
      (p) =>
        p.kind !== 'unit' && p.planet_id === planetId && p.q !== null && p.r !== null &&
        axialDistance({ q: p.q, r: p.r }, at) === 1,
    ) ?? null
  );
}

/** The player's own rows, as the dashboard reads them — the only place a per-type number lives. */
export interface OwnRows {
  units: readonly { global_id?: number | null; type_id?: number | null }[];
  facilities: readonly { global_id?: number | null; type_id?: number | null }[];
  settlements: readonly { global_id?: number | null; type_id?: number | null }[];
}

/**
 * A piece's per-type number (`type_id`) from its board id (`global_id`).
 *
 * The board knows pieces by `global_id` — unique within its table — but `create_shipment`,
 * `add_shipment_resource` and `take_from_origin` look pieces up by `(type, type_id, nation)`: the
 * number the dashboard shows ("Truck 2"). Passing the board id there asked for "Truck #13" when the
 * truck was Truck 2 — and had that truck existed, the cargo would have come out of the wrong
 * factory, because the factory id was the board id too. Only the player's OWN pieces can be looked
 * up, which is all a shipment is ever built from.
 */
export function ownTypeId(kind: string, globalId: number, own: OwnRows): number | null {
  const rows =
    kind === 'unit' ? own.units : kind === 'facility' ? own.facilities : kind === 'settlement' ? own.settlements : [];
  const row = rows.find((x) => x.global_id === globalId);
  return row && typeof row.type_id === 'number' && Number.isInteger(row.type_id) ? row.type_id : null;
}

/** Everything a unit has aboard, summed across its shipments — a transfer hands a truck a second one. */
export function cargoOf(shipments: readonly WorldShipmentRow[]): Stock[] {
  const totals = new Map<string, number>();
  for (const s of shipments) {
    for (const item of s.cargo ?? []) {
      const n = Number(item.amount) || 0;
      if (n > 0) totals.set(item.resource, (totals.get(item.resource) ?? 0) + n);
    }
  }
  return [...totals].map(([resource, amount]) => ({ resource, amount }));
}

/**
 * Where a PARKED carrier can deliver: any building, town or settlement — any nation's — on a cell
 * next to it, or another carrier there (a TRANSFER). The same fence rule as loading: cargo changes
 * hands only between neighbours. A target needs its per-type number (`type_id`), which is how
 * complete_shipment() finds it; one without is not offered rather than offered and refused.
 */
export function deliveryTargets(
  unit: BoardPieceRow,
  at: Axial,
  pieces: readonly BoardPieceRow[],
  carrierTypes: ReadonlySet<string>,
  /** Building types that store nothing (the Launcher): never a place to deliver resources. */
  storeNothing: ReadonlySet<string> = new Set(),
): BoardPieceRow[] {
  const around = new Set(axialNeighbors(at).map((c) => `${c.q},${c.r}`));
  return pieces.filter(
    (p) =>
      p.planet_id === unit.planet_id &&
      p.q !== null && p.r !== null && around.has(`${p.q},${p.r}`) &&
      !(p.kind === 'unit' && p.id === unit.id) &&
      typeof p.type_id === 'number' && p.type_key !== null && p.nation !== null &&
      (p.kind !== 'unit' || carrierTypes.has(p.type_key)) &&
      !(p.kind === 'facility' && storeNothing.has(p.type_key)),
  );
}

/** Arguments for one `complete_shipment` call. */
export interface CompleteShipmentArgs {
  p_shipment_id: number;
  p_resource: string;
  p_amount: number;
  p_destination_id: number;
  p_destination_type: string;
  p_destination_nation: string;
}

/**
 * The complete_shipment() calls that deliver `lines` into `target`. It unloads ONE resource from ONE
 * shipment per call and a truck can hold several shipments, so each line is drawn from the carrier's
 * shipments in turn until it is covered. Own nation or another: the target's `nation` goes with it,
 * which is all that makes a delivery international.
 */
export function deliveryCalls(
  shipments: readonly WorldShipmentRow[],
  lines: readonly { resource: string; amount: number }[],
  target: BoardPieceRow,
): { ok: true; calls: CompleteShipmentArgs[] } | { ok: false; message: string } {
  if (typeof target.type_id !== 'number' || !target.type_key || !target.nation) {
    return { ok: false, message: 'That cannot be delivered to.' };
  }
  const ordered = [...shipments].sort((a, b) => a.shipment_id - b.shipment_id);
  const left = new Map<string, number>();
  for (const s of ordered) for (const it of s.cargo ?? []) left.set(`${s.shipment_id}:${it.resource}`, Number(it.amount) || 0);

  const calls: CompleteShipmentArgs[] = [];
  for (const line of lines) {
    let need = line.amount;
    if (!(need > 0)) continue;
    for (const s of ordered) {
      if (need <= 0) break;
      const key = `${s.shipment_id}:${line.resource}`;
      const have = left.get(key) ?? 0;
      if (have <= 0) continue;
      const take = Math.min(have, need);
      calls.push({
        p_shipment_id: s.shipment_id, p_resource: line.resource, p_amount: take,
        p_destination_id: target.type_id, p_destination_type: target.type_key, p_destination_nation: target.nation,
      });
      left.set(key, have - take);
      need -= take;
    }
    if (need > 0) {
      const aboard = cargoOf(shipments).find((c) => c.resource === line.resource)?.amount ?? 0;
      return { ok: false, message: `Only ${aboard} ${line.resource} aboard.` };
    }
  }
  if (calls.length === 0) return { ok: false, message: 'Choose what to deliver.' };
  return { ok: true, calls };
}


/**
 * The shipment id out of `create_shipment`'s answer ("SUCCESS: shipment 42 created").
 *
 * Sending from the board is TWO calls — `create_shipment` takes the cargo out of the warehouse and
 * makes the shipment, then `route_shipment` gives it a destination and starts the clock — and the
 * second needs the id the first minted. Parsing a success string is not lovely, but the format is
 * fixed in the function and the alternative (refetch, then guess which row is new) is worse.
 *
 * Worth knowing: if the second call fails, the first is NOT rolled back. That leaves a shipment
 * holding cargo with nowhere to go — which is a legal, first-class state here, not a broken one.
 * The player re-routes it later, exactly as they would one created before they had a destination.
 */
export function parseShipmentId(answer: string | null | undefined): number | null {
  const m = /shipment\s+(\d+)/i.exec(answer ?? '');
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isInteger(id) ? id : null;
}

/** Arguments for the `route_shipment` RPC, in its parameter order. */
export interface RouteShipmentArgs {
  p_shipment_id: number;
  p_origin_planet_id: string | null;
  p_origin_q: number;
  p_origin_r: number;
  p_dest_planet_id: string | null;
  p_dest_q: number;
  p_dest_r: number;
  p_route: RouteStep[];
  p_destination_nation: string | null;
  /**
   * How many INTERVALS the journey takes, as the client priced it.
   *
   * Intervals rather than a wall-clock moment so a pause freezes the trip and a change of pace does
   * not silently lengthen or shorten it (founder, 2026-11-29). Once the route-timing migration (B2)
   * is in, the server times a carrier's journey itself from the step costs `c` on `p_route` and its
   * own clock (`MILITARY_GEOMETRY.md` §3.4, E1), and this is kept only for the signature — and for a
   * shipment with no carrier, which has no speed for the server to divide by (E13).
   */
  p_intervals: number;
}

/**
 * The pieces this nation can ship FROM: its own structures.
 *
 * A unit is the thing that carries a shipment, not the thing that sends one — cargo comes out of a
 * factory, a mine or a town's store. Signed out (no nation), nothing is yours to send from.
 */
export function shippableOrigins(
  pieces: readonly BoardPieceRow[],
  nationId: string | null,
): BoardPieceRow[] {
  if (!nationId) return [];
  return pieces.filter((p) => p.kind !== 'unit' && p.nation === nationId);
}

/** One route the player can pick, with what it costs and how long it will take. */
export interface RouteChoice {
  cells: Axial[];
  cost: number;
  /** How many INTERVALS the trip takes — game time, so a pause or a pace change cannot distort it. */
  intervals: number;
  /**
   * The route as it is stored: each step's frame (`p` null out in space), its marks, and its cost so
   * far `c` (0 on the first step, `cost` on the last — `MILITARY_GEOMETRY.md` §3.2). Every choice
   * this module offers carries them; optional only for a choice built elsewhere, which
   * {@link routeShipmentArgs} prices as evenly spaced cells.
   */
  steps?: RouteStep[];
}

/**
 * Stamp each step with its cost so far, `c` (Q4, founder 2026-12-15: routes record per-step
 * timing). `costs[j]` belongs to step `j`; it is what the server times the journey by and what the
 * board draws the unit along (`routeSpacing`), so the two always agree where it is.
 */
function withCosts(steps: readonly RouteStep[], costs: readonly number[]): RouteStep[] {
  return steps.map((step, j) => ({ ...step, c: costs[j] }));
}

export interface RouteOfferInput {
  shipment: RoutableShipment | null;
  nationId: string | null;
  origin: RouteCell | null;
  /** The clicked destination: board slot + cell. */
  slot: number;
  q: number;
  r: number;
  /**
   * The click was in OPEN SPACE, between the planets: `q`,`r` are a cell of the between-planets grid
   * and `slot`/`map` are not used. Only spacecraft go there — somewhere to park (founder, 2026-09-11).
   */
  inSpace?: boolean;
  planets: readonly Planet[];
  /** The clicked planet's map — null while it is still loading, or for a click in open space. */
  map: PlanetMap | null;
  domain: Domain;
  tuning: MovementTuning;
  speed: number;
  intervalMs: number;
  /** How many alternatives to offer. Default 3. */
  count?: number;
  /**
   * The traveller is OFF THE GROUND right now — flying, or paused in mid-air.
   *
   * Its new route therefore begins in the air, which the first step is marked with so the board
   * draws it carrying straight on rather than dropping to the ground and climbing back out of it
   * (founder, 2026-11-30). Re-routing a craft mid-flight is the same case as resuming one.
   */
  airborne?: boolean;
  /** Everything on the board, so structures in the way can block the route. */
  pieces?: readonly BoardPieceRow[];
  /**
   * Each unit type's movement domain (`unit_types.domain`), so a truck on a bridge's deck and a boat
   * beneath it are not taken to be in each other's way (`cellTakenRefusal`).
   */
  domainOf?: DomainOf;
  /**
   * Game time now, in intervals — which pieces have arrived where they were going, for the
   * one-piece-per-cell rule. Omitted, every piece on a journey is taken to be on its way.
   */
  now?: number;
  /**
   * What lets a unit cross BETWEEN planets. Only air units whose `unit_types.can_leave_planet` is
   * true may; `ctx` is the world a flight is measured in (every planet's map, slot and live angle).
   * Absent: the unit stays on its planet.
   *
   * It used to carry an `angleAt` as well, to predict where each planet would have turned to by the
   * time the craft reached it, because a flight was stitched out of per-planet hex paths joined at
   * the spinning rim. A direct flight has nothing to predict: it is aimed at the destination CELL,
   * and the cell is read live, so the craft tracks it round (founder, 2026-11-30).
   */
  cross?: {
    canLeavePlanet: boolean;
    ctx: RouteContext;
  } | null;
}

export type RouteOffer =
  | {
      ok: true;
      origin: RouteCell;
      destination: RouteCell;
      /** The building the player clicked, when the destination was moved to the cell beside it. */
      beside: BoardPieceRow | null;
      choices: RouteChoice[];
    }
  | { ok: false; status: PlacementStatus };

const notice = (message: string): { ok: false; status: PlacementStatus } => ({
  ok: false,
  status: { tone: 'notice', message },
});

/**
 * The routes on offer between where a shipment is and the cell the player clicked.
 *
 * Several, not one: the founder wants to choose. `routeOptions` returns genuinely different
 * routes rather than the k cheapest, because the second-cheapest path is usually the best one
 * nudged sideways and is no choice at all.
 */
export function routeOffer(input: RouteOfferInput): RouteOffer {
  const { shipment, nationId, origin, slot, q, r, planets, map, domain, tuning } = input;

  if (!nationId) return notice('Sign in to route your shipments.');
  if (!shipment) return notice('Pick one of your shipments first, then click where it should go.');
  if (!origin) {
    return notice(
      shipment.phase === 'held'
        ? 'This shipment’s carrier is not on the board yet, so there is nowhere to send it from.'
        : 'This shipment’s current position cannot be worked out, so it cannot be re-routed.',
    );
  }

  // OPEN SPACE: somewhere to park between the planets — spacecraft only.
  if (input.inSpace) {
    if (!input.cross?.canLeavePlanet) {
      return notice('This unit cannot leave its planet — only spacecraft fly out into space.');
    }
    if (origin.planetId === null && origin.q === q && origin.r === r) {
      return notice('It is already parked there — pick a different spot.');
    }
    return spaceOffer(input, origin);
  }

  const planet = planetForSlot(planets, slot);
  if (!planet) return notice('This tile has no planet row in the database, so nothing can be sent to it.');
  if (!map || !map.tileAt(q, r)) return notice('That cell is off the edge of this planet.');

  if (origin.planetId === planet.planet_id && origin.q === q && origin.r === r) {
    return notice('The shipment is already there — pick a different cell.');
  }
  // ACROSS planets — or down from open space: only flyers that can leave their planet, routed by the
  // cross-frame router.
  if (origin.planetId !== planet.planet_id) {
    if (!input.cross?.canLeavePlanet) {
      return notice('This unit cannot leave its planet — only spacecraft fly between planets.');
    }
    return flightOffer(input, origin, planet, map);
  }

  // Buildings are solid; other vehicles are not. Only the ORIGIN is spared — a unit may always leave
  // where it stands. No route ENDS on a building either: a unit parks beside one (founder's rule; a
  // re-route aimed at a factory used to drive the truck into it). So a click on a building means
  // "go to it", answered with the cheapest free cell next to it.
  const pieces = input.pieces ?? [];
  const blocked = blockedCells(pieces, planet.planet_id, [origin]);
  // Bridges: a truck crosses a complete one, on and off at its ends (`bridgeStep`).
  const bridges = bridgesOnPlanet(pieces, planet.planet_id, map);
  const pathOpts = { blocked: (bq: number, br: number) => blocked.has(`${bq},${br}`), bridges };

  const beside = structureAt(pieces, planet.planet_id, q, r);
  let goal: Axial = { q, r };
  if (beside) {
    const what = beside.type_key ?? beside.kind;
    const around = axialNeighbors({ q, r });
    if (around.some((n) => n.q === origin.q && n.r === origin.r)) {
      return notice(`Already next to that ${what} — pick a different cell.`);
    }
    // A cell another vehicle is parked on is reachable, but arriving there means stopping short
    // (`advance_journeys` gives each cell to one unit), so a free one wins whenever there is one.
    const parked = new Set(
      pieces
        .filter((p) => p.kind === 'unit' && p.planet_id === planet.planet_id && p.q !== null && p.r !== null)
        .map((p) => `${p.q},${p.r}`),
    );
    let best: { cell: Axial; score: number } | null = null;
    for (const n of around) {
      if (!map.tileAt(n.q, n.r) || blocked.has(`${n.q},${n.r}`)) continue;
      if (restRefusal(domain, map, n.q, n.r, tuning, bridges)) continue;
      if (endRefusal(input, planet.planet_id, n.q, n.r)) continue;   // one piece per cell (20261216212000)
      const [cheapest] = routeOptions(map, { q: origin.q, r: origin.r }, n, domain, tuning, {
        count: 1,
        path: pathOpts,
      });
      if (!cheapest) continue;
      const score = cheapest.cost + (parked.has(`${n.q},${n.r}`) ? 1e6 : 0);
      if (!best || score < best.score) best = { cell: n, score };
    }
    if (!best) return notice(`No free cell next to that ${what} can be reached — every side is blocked.`);
    goal = best.cell;
  }

  const refusal = restRefusal(domain, map, goal.q, goal.r, tuning, bridges);
  if (refusal) return notice(refusal);
  const taken = endRefusal(input, planet.planet_id, goal.q, goal.r);
  if (taken) return notice(taken);

  const destination: RouteCell = { planetId: planet.planet_id, q: goal.q, r: goal.r };

  // A FLYER crosses its own planet the same way it crosses to another: DIRECT (founder,
  // 2026-11-30, "no taxiing or on-ground travel at all"). The straight line of cells, over
  // whatever lies under it — buildings, mountains, ocean — because none of that touches an air
  // unit's cost or its path. One route, because a straight line has no alternatives to offer.
  if (domain === 'air') {
    const line = axialLine({ q: origin.q, r: origin.r }, goal);
    if (line.every((c) => map.tileAt(c.q, c.r))) {
      // Every step of a flyer's line costs one cell (it flies above the terrain), so `c` counts them.
      const steps = withCosts(
        tagAirborne(
          tagNoRest(line.map((c) => ({ p: planet.planet_id, q: c.q, r: c.r })), () => map, domain, tuning),
          input.airborne,
        ),
        line.map((_, j) => j),
      );
      const cost = line.length - 1;
      return {
        ok: true,
        origin,
        destination,
        beside,
        choices: [{ cells: line, steps, cost, intervals: cost / input.speed }],
      };
    }
  }

  const found = routeOptions(map, { q: origin.q, r: origin.r }, goal, domain, tuning, {
    count: input.count ?? 3,
    path: pathOpts,
  });
  if (found.length === 0) {
    return notice(
      blocked.size > 0
        ? 'No route reaches that cell — buildings may be blocking every way through.'
        : 'No route reaches that cell for this carrier.',
    );
  }

  // Each step's cost so far is what this route was priced at — the same `pathCumulativeCosts` that
  // `pathCost` totals into `f.cost`. A route it cannot price is not offered: the server would have
  // nothing to time it by.
  const choices: RouteChoice[] = [];
  for (const f of found) {
    const costs = pathCumulativeCosts(map, f.cells, domain, tuning, { bridges });
    if (!costs) continue;
    choices.push({
      cells: f.cells,
      // Steps, not just cells, so the water flag reaches the server (`routeShipmentArgs` used to
      // stamp a bare planet id over the cells and lose it), and so does each step's cost.
      steps: withCosts(
        tagNoRest(f.cells.map((c) => ({ p: planet.planet_id, q: c.q, r: c.r })), () => map, domain, tuning, bridges),
        costs,
      ),
      cost: f.cost,
      intervals: f.cost / input.speed,
    });
  }
  if (choices.length === 0) return notice('No route reaches that cell for this carrier.');

  return {
    ok: true,
    origin,
    destination,
    beside,
    choices,
  };
}

/** Where a flight starts: the planet cell it stands on, or the open-space cell it is parked on. */
const startOf = (o: RouteCell): BoardPosition =>
  o.planetId === null ? worldPos(o.q, o.r, 0) : planetPos(o.planetId, o.q, o.r, 0);

/**
 * Cells a flight may not END on: a building's own cell, anywhere but where the craft stands.
 *
 * Not the router's business any more — a flight passes OVER buildings, as a flyer should. This is
 * only used to answer a click on a building with a cell beside it.
 */
function occupiedCells(input: RouteOfferInput, origin: RouteCell): (id: string, q: number, r: number) => boolean {
  const solid = new Set(
    (input.pieces ?? [])
      .filter((p) => p.kind !== 'unit' && p.planet_id && p.q !== null && p.r !== null)
      .map((p) => `${p.planet_id}:${p.q},${p.r}`),
  );
  const fromKey = `${origin.planetId}:${origin.q},${origin.r}`;
  return (id, q, r) => {
    const k = `${id}:${q},${r}`;
    return k !== fromKey && solid.has(k);
  };
}

/**
 * Why the travelling unit cannot END its journey on a cell — one piece per cell, Troops and Tanks
 * excepted (founder, 2026-12-16) — in `route_unit`'s sentence; null when it can.
 */
function endRefusal(input: RouteOfferInput, planetId: string | null, q: number, r: number): string | null {
  return routeEndRefusal(
    input.pieces ?? [],
    { id: input.shipment?.unitId, typeKey: input.shipment?.unitType ?? null },
    planetId,
    q,
    r,
    input.now,
    input.domainOf,
  );
}

/** One flight: the straight line from where the craft stands to the cell clicked. */
function fly(input: RouteOfferInput, origin: RouteCell, to: BoardPosition): CrossRoute | null {
  return directFlight(startOf(origin), to, input.cross!.ctx);
}

/**
 * Why this unit cannot come to rest on this cell, or null when it can.
 *
 * Three different rules wearing one coat (`canRest`): a truck may not stop on water because it
 * cannot go there at all, a boat may not stop on LAND for the same reason, and a flyer may cross
 * water freely but must not land on it.
 */
function restRefusal(
  domain: Domain,
  map: PlanetMap | null,
  q: number,
  r: number,
  tuning: MovementTuning,
  bridges: BridgeIndex = NO_BRIDGES,
): string | null {
  const tile = map?.tileAt(q, r);
  // Nuclear wasteland: nothing stops there — not a truck, not a boat, not a flyer (founder, 2026-12-25).
  if (tile?.wasteland) return WASTELAND_REFUSAL;
  if (!tile || canRest(domain, tile.type, tuning)) return null;
  // A truck may stop on a finished bridge's deck, whatever lies beneath it.
  if (domain === 'surface' && onBridgeDeck(bridges, q, r)) return null;
  if (domain === 'sea') return 'A boat can only stop on water — pick a cell at sea.';
  if (isWater(tile.type)) return 'Nothing can land on water — pick somewhere on land.';
  return 'That is not ground this unit can stop on.';
}

/** True when this unit could be left standing on this cell. */
const canRestOn = (
  domain: Domain,
  map: PlanetMap | null,
  q: number,
  r: number,
  tuning: MovementTuning,
  bridges: BridgeIndex = NO_BRIDGES,
): boolean => restRefusal(domain, map, q, r, tuning, bridges) === null;

/**
 * Mark every step of a route this unit may NOT be left standing on — water, for anything that
 * flies. `advance_journeys` walks past them when a blocked unit stops short, because only the
 * client knows terrain. A truck's and a boat's routes gain no marks at all: neither can enter the
 * ground it must not rest on in the first place.
 */
function tagNoRest(
  steps: readonly RouteStep[],
  mapOf: (planetId: string) => PlanetMap | null,
  domain: Domain,
  tuning: MovementTuning,
  bridges: BridgeIndex = NO_BRIDGES,
): RouteStep[] {
  return steps.map((step) =>
    step.p !== null && !canRestOn(domain, mapOf(step.p), step.q, step.r, tuning, bridges)
      ? { ...step, w: true }
      : step,
  );
}

/**
 * Mark every step BETWEEN a flight's two ends as mid-air.
 *
 * They are waypoints the straight line passes over, not places the craft touches down, and saying
 * so is what lets a pause leave it hovering: `pause_journey` hands back the rest of the route
 * starting at the step it stopped at, so the mark travels with it (founder, 2026-11-30 — a resumed
 * flight used to sink to the ground and climb back to the height it was already at).
 */
function tagAirborne(steps: readonly RouteStep[], startsInAir = false): RouteStep[] {
  return steps.map((step, i) =>
    i === steps.length - 1 || (i === 0 && !startsInAir) ? step : { ...step, a: true },
  );
}

/**
 * A flight as the route on offer — every step names its frame (space steps have p = null), and its
 * cost so far: the flight's cost times how far along the straight line the step lies (`at`), so a
 * waypoint is timed where the craft is drawn passing over it.
 */
function flightChoice(input: RouteOfferInput, route: CrossRoute): RouteChoice {
  const steps: RouteStep[] = withCosts(
    tagAirborne(
      tagNoRest(
        route.path.map((pos) =>
          pos.frame === 'planet' ? { p: pos.planetId, q: pos.q, r: pos.r } : { p: null, q: pos.q, r: pos.r },
        ),
        (planetId) => input.cross?.ctx.planets[planetId]?.map ?? null,
        input.domain,
        input.tuning,
      ),
      input.airborne,
    ),
    route.at.map((f) => route.cost * f),
  );
  return {
    cells: steps.map((s) => ({ q: s.q, r: s.r })),
    steps,
    cost: route.cost,
    intervals: route.cost / input.speed,
  };
}

/**
 * A flight to a planet — from another, or down from open space: the cross-frame router, time-aware
 * (`fly`). Buildings are solid on every planet; a click on one lands the flyer on the cheapest free
 * cell beside it, preferring one no other unit is parked on. The router finds one best path, so one
 * route is offered.
 */
function flightOffer(input: RouteOfferInput, origin: RouteCell, planet: Planet, map: PlanetMap): RouteOffer {
  const { q, r } = input;
  const pieces = input.pieces ?? [];
  const blocked = occupiedCells(input, origin);

  const beside = structureAt(pieces, planet.planet_id, q, r);
  const goals: Axial[] = beside
    ? axialNeighbors({ q, r }).filter(
        (n) =>
          map.tileAt(n.q, n.r) &&
          !blocked(planet.planet_id, n.q, n.r) &&
          canRestOn(input.domain, map, n.q, n.r, input.tuning) &&
          !endRefusal(input, planet.planet_id, n.q, n.r),
      )
    : [{ q, r }];
  if (beside && goals.length === 0) {
    return notice(`No cell next to that ${beside.type_key ?? beside.kind} that this unit can stop on.`);
  }
  if (!beside) {
    const refusal = restRefusal(input.domain, map, q, r, input.tuning);
    if (refusal) return notice(refusal);
    const taken = endRefusal(input, planet.planet_id, q, r);
    if (taken) return notice(taken);
  }
  const parked = new Set(
    pieces
      .filter((p) => p.kind === 'unit' && p.planet_id === planet.planet_id && p.q !== null && p.r !== null)
      .map((p) => `${p.q},${p.r}`),
  );

  let best: { goal: Axial; route: CrossRoute; score: number } | null = null;
  for (const goal of goals) {
    const route = fly(input, origin, planetPos(planet.planet_id, goal.q, goal.r, 0));
    if (!route) continue;
    const score = route.cost + (parked.has(`${goal.q},${goal.r}`) ? 1e6 : 0);
    if (!best || score < best.score) best = { goal, route, score };
  }
  if (!best) return notice('No flight path reaches that cell.');

  return {
    ok: true,
    origin,
    destination: { planetId: planet.planet_id, q: best.goal.q, r: best.goal.r },
    beside,
    choices: [flightChoice(input, best.route)],
  };
}

/**
 * Parking in OPEN SPACE, between the planets (founder, 2026-09-11): a flight that ends out there. One
 * craft per spot, like any cell — the arrival sweep gives each to one unit — so a taken spot is
 * refused up front rather than ending in a stop-short.
 */
function spaceOffer(input: RouteOfferInput, origin: RouteCell): RouteOffer {
  const { q, r } = input;
  const taken = endRefusal(input, null, q, r);
  if (taken) return notice(taken);
  const route = fly(input, origin, worldPos(q, r, 0));
  if (!route) return notice('No flight path reaches that spot.');
  return { ok: true, origin, destination: { planetId: null, q, r }, beside: null, choices: [flightChoice(input, route)] };
}

/**
 * Turn a chosen route into the RPC call. Split from {@link routeOffer} because choosing is a
 * separate act from being offered: the player sees the alternatives, then picks one.
 */
export function routeShipmentArgs(
  shipmentId: number,
  origin: RouteCell,
  destination: RouteCell,
  chosen: RouteChoice,
  destinationNation: string | null = null,
): RouteShipmentArgs {
  return {
    p_shipment_id: shipmentId,
    p_origin_planet_id: origin.planetId,
    p_origin_q: origin.q,
    p_origin_r: origin.r,
    p_dest_planet_id: destination.planetId,
    p_dest_q: destination.q,
    p_dest_r: destination.r,
    // Every step names its frame: a flight's own steps (space steps have p = null); a one-planet
    // route's steps are all on the destination planet. Every step carries its cost so far `c`; a
    // choice that came without steps is priced as evenly spaced cells, which is how the server and
    // the board read a route without costs anyway.
    p_route: chosen.steps ?? chosen.cells.map((c, j) => ({ p: destination.planetId, q: c.q, r: c.r, c: j })),
    p_destination_nation: destinationNation,
    p_intervals: chosen.intervals,
  };
}
