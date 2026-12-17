/**
 * pieceReport.ts — what the board says about a piece you click: its name, and what it is doing.
 *
 * The founder's ask: click a piece to identify it and see what it holds — the same facts the
 * Economy tab reports — and, for a truck, whether it is SHIPPING, MOVING, IDLE WITH CARGO, or IDLE
 * AND EMPTY. Everything is decided here; `PieceInspector` only lays it out.
 *
 * Cell coordinates are never shown (founder: hidden in all cases). A place is named by what is
 * there — "next to Tier III Factory #1", "open ground" — and a piece by its planet's real name.
 *
 * What can be shown depends on whose piece it is. Your own pieces come from your own rows (their
 * RLS lets you read them): name as the dashboard numbers it, health, workers, output, stores. A
 * rival's piece shows ONLY its name, nation and planet — not what it holds, whether it is working,
 * or, for a truck, whether it is loaded, idle or on its way (founder, 2026-09-11).
 *
 * Pure: no React, no three.js, no I/O. `nowInterval` (game time) is injected so the time-based
 * statuses are testable — and so a paused game reports exactly what it reported when it stopped.
 */
import type { BoardPieceRow, WorldShipmentRow } from './livePieces';
import type { Facility, FacilityType, HostingCompat, Planet, Settlement, Unit, UnitType } from '../types';
import { storedResources, type Stock } from '../lib/inventory';
import { facilityMaxHealth, refinesLabel } from '../lib/pieceStats';
import { isRiderType, ridersOn, unitState } from '../lib/militaryState';
import type { LoadoutRider } from '../lib/loadouts';
import { cargoPieces, unitName } from './militaryBoard';
import { crossJourneyOf, heldRoute, journeyOf, journeyPlacement } from './journey';
import { arrivalIntervalLabel } from '../lib/gameClock';
import { groupSizeOf, groupSuffix, pooledMaxHealth, readyLabel } from '../lib/unitGroups';
import { adjacentStructure, cargoOf } from './shipmentRouting';

/** How a status reads at a glance. The card colours it, but always says it in words too. */
export type ReportTone = 'active' | 'moving' | 'idle' | 'waiting' | 'inactive' | 'neutral';

export interface ReportFact {
  label: string;
  value: string;
}

export interface PieceReport {
  title: string;
  /** Owner and planet: "Yours · Planet Magister". Never a cell. */
  subtitle: string;
  /** What it is doing — null for a rival's piece, which shows only its name, nation and planet. */
  status: { label: string; tone: ReportTone } | null;
  facts: ReportFact[];
  /** "Storage" for a structure, "Aboard" for a loaded carrier; null when there is nothing to list. */
  stockLabel: string | null;
  stock: Stock[];
  note: string | null;
}

export interface ReportInput {
  piece: BoardPieceRow;
  nationId: string | null;
  /** The viewer's OWN rows — the only place private detail comes from. */
  own: { units: readonly Unit[]; facilities: readonly Facility[]; settlements: readonly Settlement[] };
  facilityTypes: readonly FacilityType[];
  unitTypes: readonly UnitType[];
  worldShipments: readonly WorldShipmentRow[];
  /** Everything on the board — to name a destination by the building beside it. */
  pieces: readonly BoardPieceRow[];
  planets: readonly Planet[];
  resourceNames: readonly string[];
  /** The game's current time as a fractional interval (`gameTime()`). */
  nowInterval: number;
  /**
   * `hosting_compat` — which unit types are riders (missiles, ICBMs, radars). Optional: without it
   * no piece is treated as one, and the card reads as it did before the military rules.
   */
  hostingCompat?: readonly HostingCompat[];
  /** The interval now running, for "arrives interval N"; null before game state arrives. */
}


/**
 * A place in words, never coordinates: "next to Tier III Factory #1" when a building stands beside
 * the cell (your own numbered the way the dashboard numbers it), otherwise "open ground".
 */
function placeName(input: ReportInput, planetId: string | null, q: number, r: number): string {
  const near = adjacentStructure(input.pieces, planetId, { q, r });
  if (!near) return 'open ground';
  const ownRow =
    near.nation === input.nationId
      ? (near.kind === 'facility' ? input.own.facilities : input.own.settlements).find((x) => x.global_id === near.id)
      : undefined;
  return `next to ${near.type_key ?? near.kind}${ownRow ? ` #${ownRow.type_id}` : ''}`;
}

/**
 * Where a route ENDS, in words: a place on a planet, the planet itself when the trip crosses to
 * another one, or the space between them. Never a cell.
 */
function destinationName(input: ReportInput, end: { p: string | null; q: number; r: number }): string {
  if (end.p === null) return 'open space';
  if (end.p === input.piece.planet_id) return placeName(input, end.p, end.q, end.r);
  return input.planets.find((p) => p.planet_id === end.p)?.name ?? 'another planet';
}

/** "Cruise Missile × 2, Defense Radar" — what a host carries, by type. */
function ridersLabel(riders: readonly LoadoutRider[]): string {
  return riders.map((r) => (r.count > 1 ? `${r.type} × ${r.count}` : r.type)).join(', ');
}

export function pieceReport(input: ReportInput): PieceReport {
  const { piece, nationId, planets } = input;
  const mine = piece.nation !== null && piece.nation === nationId;
  const planet = planets.find((p) => p.planet_id === piece.planet_id);
  // A piece with no planet on the board is a unit parked in open space — the only such row it shows.
  const where = piece.planet_id === null ? 'Between planets' : planet?.name ?? 'off the board';
  const subtitle = `${mine ? 'Yours' : `Nation ${piece.nation ?? '?'}`} · ${where}`;

  if (piece.kind === 'unit') return unitReport(input, mine, subtitle);
  if (piece.kind === 'facility') return facilityReport(input, mine, subtitle);
  return settlementReport(input, mine, subtitle);
}

function facilityReport(input: ReportInput, mine: boolean, subtitle: string): PieceReport {
  const { piece } = input;
  const typeName = piece.type_key ?? 'Facility';
  const row = mine ? input.own.facilities.find((f) => f.global_id === piece.id) : undefined;
  if (!row) {
    return {
      title: typeName, subtitle,
      status: null,
      facts: [], stockLabel: null, stock: [], note: null,
    };
  }

  const type = input.facilityTypes.find((t) => t.facility_type === row.facility_type);
  const workers = Number(row.workers_assigned) || 0;
  const needsWorkers = !!type?.needs_workers;
  const facts: ReportFact[] = [
    { label: 'Health', value: `${Number(row.health) || 0} / ${facilityMaxHealth(row.facility_type, input.facilityTypes)}` },
  ];
  // A radar on a Military Base, missiles on a Launcher — what the combination art shows, in words.
  const riders = ridersOn(input.own.units, { kind: 'facility', id: row.global_id });
  if (riders.length > 0) facts.push({ label: 'Attached', value: ridersLabel(riders) });
  if (needsWorkers) facts.push({ label: 'Workers', value: String(workers) });
  const upkeep = Number(type?.oc_interval) || 0;
  if (upkeep > 0) {
    // Charged only while the facility runs (interval_update bills active facilities), so say so.
    facts.push({ label: 'Operating cost', value: `${upkeep.toLocaleString()} per interval${row.is_active ? '' : ' (paused while off)'}` });
  }
  const perInterval = Number(type?.output_amount_interval) || 0;
  if (type?.output_type && perInterval > 0) {
    const amount = type.is_variable_output ? perInterval * workers : perInterval;
    facts.push({ label: 'Output', value: `+${amount.toLocaleString()} ${type.output_type} per interval` });
  } else {
    const refines = refinesLabel(row.facility_type);
    if (refines) facts.push({ label: 'Output', value: refines });
  }

  return {
    title: row.custom_name || `${row.facility_type} #${row.type_id}`,
    subtitle,
    status: row.is_active
      ? { label: 'Active', tone: 'active' }
      : { label: needsWorkers && workers === 0 ? 'Inactive — needs workers' : 'Inactive', tone: 'inactive' },
    facts,
    // A building that stores nothing (the Launcher) has no Storage section at all (founder, 2026-12-17).
    stockLabel: type?.holds_resources === false ? null : 'Storage',
    stock: type?.holds_resources === false ? [] : storedResources(row as unknown as Record<string, unknown>, input.resourceNames),
    note: null,
  };
}

function settlementReport(input: ReportInput, mine: boolean, subtitle: string): PieceReport {
  const { piece } = input;
  const typeName = piece.type_key ?? 'Settlement';
  const row = mine ? input.own.settlements.find((s) => s.global_id === piece.id) : undefined;
  if (!row) {
    return {
      title: typeName, subtitle,
      status: null,
      facts: [], stockLabel: null, stock: [], note: null,
    };
  }
  return {
    title: (typeof row.name === 'string' && row.name) || `${row.settlement_type} #${row.type_id}`,
    subtitle,
    status: { label: row.settlement_type, tone: 'neutral' },
    facts: [{ label: 'Health', value: String(Number(row.health) || 0) }],
    stockLabel: 'Storage',
    stock: storedResources(row as unknown as Record<string, unknown>, input.resourceNames),
    note: null,
  };
}

function unitReport(input: ReportInput, mine: boolean, subtitle: string): PieceReport {
  const { piece, nowInterval } = input;
  const typeName = piece.type_key ?? 'Unit';
  const row = mine ? input.own.units.find((u) => u.global_id === piece.id) : undefined;
  const type = input.unitTypes.find((t) => t.unit_type === piece.type_key);
  // A group of Troops or Space Fighters says how many it is — "Troops #3 ×4" — and a rival's group
  // too: the board draws its "×4" for everyone (R2-7, founder 2026-12-16).
  const size = row ? groupSizeOf(row) : groupSizeOf(piece);
  const title = row ? unitName(row) : `${typeName}${groupSuffix(size)}`;

  // A rival's unit: its name, nation and planet (the subtitle) — nothing about what it is doing
  // or carrying. For a truck that means no loaded / idle / on-its-way (founder, 2026-09-11).
  if (!mine) return { title, subtitle, status: null, facts: [], stockLabel: null, stock: [], note: null };

  const facts: ReportFact[] = [];
  if (row) {
    // Full health is the TYPE's (units carry no max of their own); a group's is pooled — size × the
    // type's (R2-7). The row's own copy is only a fallback for a type that is not loaded.
    const full = pooledMaxHealth(size, type?.max_health ?? row.max_health);
    facts.push({ label: 'Health', value: `${Number(row.health) || 0} / ${full}` });
    // Billed by TYPE (process_treasury_debt joins unit_types), once per member of a group — units
    // carry no cost of their own.
    const upkeep = Number(type?.oc_interval) || 0;
    if (upkeep > 0) {
      const each = size > 1 ? ` (${size} × ${upkeep.toLocaleString()})` : '';
      facts.push({
        label: 'Operating cost',
        value: `${(upkeep * size).toLocaleString()} per interval${each}${row.is_active ? '' : ' (paused while inactive)'}`,
      });
    }
    if ((Number(type?.num_attacks) || 0) > 0) {
      // A group counts its members still ready to attack this interval — "3 of 4 ready" (R3-2,
      // founder 2026-12-16: "Count ready members"); a single unit its attacks left, as before.
      const ready = readyLabel(size, row.attacks_remaining);
      facts.push({
        label: ready ? 'Ready to attack' : 'Attacks left',
        value: ready ?? `${Number(row.attacks_remaining) || 0} / ${Number(type?.num_attacks) || 0}`,
      });
    }
    if (row.worked_facility) {
      const site = input.own.facilities.find((f) => f.global_id === row.worked_facility);
      facts.push({ label: 'Works at', value: site ? site.custom_name || `${site.facility_type} #${site.type_id}` : `facility ${row.worked_facility}` });
    }
    const riders = ridersOn(input.own.units, { kind: 'unit', id: row.global_id });
    if (riders.length > 0) facts.push({ label: 'Attached', value: ridersLabel(riders) });
  }
  // Missiles, ICBMs and radars travelling as cargo (rule 3) — named, so each can be unloaded.
  const piecesAboard = row ? cargoPieces(row.global_id, input.own.units) : [];
  if (piecesAboard.length > 0) facts.push({ label: 'Pieces aboard', value: piecesAboard.map(unitName).join(', ') });

  // ── On its way: ANY unit of yours, carrier or not (founder, 2026-11-29) ───────────────────
  // Where it is going, when it gets there, and — when it is being held — that it is paused. A
  // carrier adds what it is carrying; everything else below is the same for a Tank as for a Truck.
  //
  // A shipment row exists only while cargo is aboard (complete_shipment deletes it once unloaded),
  // and a truck can hold more than one — a transfer hands it a shipment of its own.
  const carrier = !!type?.is_shipment_enabled;
  const cargo = carrier ? cargoOf(input.worldShipments.filter((w) => w.unit_id === piece.id)) : [];
  // Loaded with resources, pieces, or both. Only resources are listed as stock; pieces are a fact.
  const loaded = cargo.length > 0 || piecesAboard.length > 0;
  const base = { title, subtitle, facts, stockLabel: cargo.length > 0 ? 'Aboard' : null, stock: [...cargo] };

  // A FLIGHT — to another planet, or out into open space: named by where it is heading.
  const flight = crossJourneyOf(piece, piece.planet_id);
  if (flight && nowInterval < flight.arrivesInterval) {
    const where = destinationName(input, flight.steps[flight.steps.length - 1]);
    facts.push({ label: 'Destination', value: where });
    facts.push({ label: 'Arrives', value: arrivalIntervalLabel(flight.arrivesInterval) });
    return { ...base, status: { label: `${loaded ? 'Shipping' : 'Flying'} → ${where}`, tone: 'moving' }, note: null };
  }

  const journey = piece.planet_id ? journeyOf(piece, piece.planet_id) : null;
  if (journey && piece.q !== null && piece.r !== null) {
    const end = journey.cells[journey.cells.length - 1];
    const place = journeyPlacement(journey, { q: piece.q, r: piece.r }, nowInterval);
    const where = placeName(input, piece.planet_id, end.q, end.r);
    if (place.moving) {
      facts.push({ label: 'Destination', value: where });
      facts.push({ label: 'Arrives', value: arrivalIntervalLabel(journey.arrivesInterval) });
      const verb = carrier ? (loaded ? 'Shipping' : 'Moving (empty)') : 'Moving';
      return { ...base, status: { label: `${verb} → ${where}`, tone: 'moving' }, note: null };
    }
    if (place.cell.q !== end.q || place.cell.r !== end.r) {
      facts.push({ label: 'Destination', value: where });
      return {
        ...base,
        status: { label: 'Waiting — the way is blocked', tone: 'waiting' },
        note: 'It carries on by itself as soon as the cell is free.',
      };
    }
  }

  // PAUSED: `pause_journey` stopped it and kept the rest of the route (route, but no clock).
  const held = heldRoute(piece);
  if (held) {
    const where = destinationName(input, held[held.length - 1]);
    const left = held.length - 1;
    facts.push({ label: 'Destination', value: where });
    facts.push({ label: 'Journey left', value: `${left} step${left === 1 ? '' : 's'}` });
    return {
      ...base,
      status: { label: `Paused → ${where}`, tone: 'waiting' },
      note: 'Resume to carry on, or re-route it somewhere else.',
    };
  }

  if (carrier) {
    return {
      ...base,
      status: loaded ? { label: 'Idle — loaded', tone: 'idle' } : { label: 'Idle — empty', tone: 'idle' },
      note: cargo.length > 0
        ? 'Park it next to a building, a town or another carrier to deliver from this card.'
        : piecesAboard.length > 0
          ? 'Unload the pieces aboard from this card: put them down beside it, store them in a base next to it, or attach them to a host next to it.'
          : null,
    };
  }

  // A missile, ICBM or radar standing on its own has no ability (rule 3): say what it CAN do.
  if (row && unitState(row) === 'placed' && isRiderType(input.hostingCompat ?? [], row.unit_type)) {
    return {
      title, subtitle, facts,
      status: { label: 'Not attached — no use on its own', tone: 'waiting' },
      stockLabel: null, stock: [],
      note: `A ${row.unit_type} does nothing on its own. Attach it to a host in a touching cell, or load it onto a carrier next to it.`,
    };
  }

  // ── Everything else ───────────────────────────────────────────────────────────────────────
  return {
    title, subtitle, facts,
    status: row
      ? row.is_active ? { label: 'Active', tone: 'active' } : { label: 'Inactive', tone: 'inactive' }
      : null,
    stockLabel: null, stock: [],
    note: null,
  };
}
