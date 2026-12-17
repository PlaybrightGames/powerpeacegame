/**
 * journey.ts — where a moving piece is drawn, from the journey the server stored.
 *
 * `route_unit` / `route_shipment` store the path the player chose and the stretch of the INTERVAL
 * COUNTER it runs over: `departed_interval` to `arrives_interval`. The board interpolates between the
 * two, so a truck is seen driving the road instead of sitting at the warehouse and teleporting on
 * arrival.
 *
 * Progress is GAME-time based (founder, 2026-11-29): the fraction of the journey's intervals
 * elapsed, spent along the route by the cost each step was priced at when the route was planned
 * (`c`, stored on every step — see {@link routeSpacing}). Journeys used to run on the wall clock,
 * which meant they kept arriving through a pause and silently became a different number of
 * intervals whenever the host changed the pace. Measured on the counter, a pause freezes them
 * because the counter stops, and an interval is an interval however many minutes it is worth.
 *
 * WHERE A PIECE IS DRAWN IS WHERE IT IS HIT (founder, 2026-12-15, Q4: "where it's drawn at that
 * moment"). So the placement maths here has a twin on the server — `journey_drawn_at` and friends
 * in the B1 geometry migration (`MILITARY_GEOMETRY.md` §2) — and {@link journeyDrawnAt} is the
 * function the two are held to by `src/lib/boardGeometry.parity.test.ts`. Change one, change both.
 *
 * Pure: no React, no three.js. The caller passes the current game time (`gameTime()`).
 */
import type { Axial, PlanePoint } from '../lib/hex';
import type { BoardFrames, DrawnCell } from '../lib/boardFrames';
import { locateOnPath } from '../lib/travel';
import { arcPeak, arcPoint, arcTangent, groundDistance, noseAttitude, noseRotation } from '../lib/missileArc';

export interface Journey {
  /** The route's cells on this planet, start first. */
  cells: Axial[];
  /**
   * How far along the route each cell lies, by the cost it was priced at — `routeSpacing` of the
   * stored steps: 0 for the first, strictly rising. What the unit is moved along by.
   */
  spacing: number[];
  /** Interval-counter position the journey began at. */
  departedInterval: number;
  /** Interval-counter position it completes at. */
  arrivesInterval: number;
  /** It set off ALREADY IN THE AIR — a paused flight carrying on, so it must not climb again. */
  fromAir?: boolean;
  /** It ends in the air rather than on the ground, so it must not come down at the end. */
  toAir?: boolean;
  /**
   * The exact point each step stands for, in the planet's own plane, where it has one (a unit
   * resumed or re-routed from a pause sets off from the very point it was held at); null = the
   * cell's centre. Absent when no step has one.
   */
  points?: (PlanePoint | null)[];
  /** The share of its cruise it sets off at ({@link liftFrom}): 0 on the ground, 1 in the air. */
  fromLift?: number;
  /** It cruises at a FLIGHT's height — carrying on a flight held over this planet (`fl`). */
  flightCruise?: boolean;
}

/** One step of a stored route: a cell, plus the two facts only the client could know about it. */
export interface FlightStep {
  /** The planet this cell belongs to, or null out in the between-planets space. */
  p: string | null;
  q: number;
  r: number;
  /**
   * A step this traveller may CROSS but never come to rest on — water, for anything that flies.
   *
   * Only the client knows terrain, so the route carries the fact with it and `advance_journeys`
   * walks past these when a blocked unit stops short. Absent on every step the unit may stand on,
   * which is all of them for a truck or a boat: neither can enter the ground it must not rest on
   * in the first place.
   */
  w?: boolean;
  /**
   * A MID-AIR waypoint: a cell the flight passes over, not a place it touches down.
   *
   * Every step of a flight between its two ends carries this, which is what lets a PAUSE keep the
   * craft in the air. `pause_journey` holds a unit at one of its own route's steps and hands back
   * the rest of the route, so the held route begins with the step it stopped at — and if that step
   * is marked, the craft is hovering there rather than parked on the ground (founder, 2026-11-30:
   * "it should not descend, it should be able to go directly from its elevated spot").
   */
  a?: boolean;
  /**
   * The route's cost so far at this step, in cells, as priced when the route was planned: 0 on the
   * first step, strictly rising, the route's whole cost on the last (`MILITARY_GEOMETRY.md` §3).
   *
   * The per-step timing the founder's Q4 needs (2026-12-15: a moving piece is hit where it is
   * drawn): step j is reached at `departed + (arrives − departed) · (c[j] − c[0]) / (c[N] − c[0])`.
   * Before it, the board re-priced a moving route from the live map every frame, so a host repaint
   * mid-journey moved a unit — and the server, which cannot price terrain, could not know where any
   * unit was. A paused route keeps its absolute `c`; readers rebase on its first step.
   */
  c?: number;
  /**
   * The EXACT POINT this step stands for, in its own frame: the planet's local hex plane (as
   * {@link BoardFrames.hexXZ}), or open space's world plane. Only the server writes it —
   * `pause_journey` holds a unit at the very point it is drawn at, inside the cell `q`, `r` names
   * (20261216210000; founder, 2026-12-16: "they should stay exactly where paused"), and a re-route
   * from there keeps it. A step without one is at its cell's centre.
   */
  x?: number;
  z?: number;
  /** Held part-way up its climb (or down its descent): the share of its cruise it is at, 0–1. Absent = 1. */
  h?: number;
  /** Held from a flight between planets: it hovers at a FLIGHT's cruise, not a one-planet trip's. */
  fl?: boolean;
}

/** The exact point a step carries, or null for one at its cell's centre. */
export function stepPoint(step: FlightStep | null | undefined): PlanePoint | null {
  if (!step || typeof step.x !== 'number' || typeof step.z !== 'number') return null;
  if (!Number.isFinite(step.x) || !Number.isFinite(step.z)) return null;
  return { x: step.x, z: step.z };
}

/** Where a step sits in its own frame — its exact point, or its cell's centre (`journey_step_local_xz`). */
export function stepLocalXZ(step: FlightStep, hexXZ: (q: number, r: number) => PlanePoint): PlanePoint {
  return stepPoint(step) ?? hexXZ(step.q, step.r);
}

/**
 * Where a step sits in the WORLD at game time `t` (`journey_step_world_xz`): a planet's point turns
 * with its planet; open space's never moves.
 */
export function stepWorldXZ(
  step: FlightStep,
  t: number,
  frames: Pick<BoardFrames, 'hexXZ' | 'planetToWorld' | 'cellXZ'>,
): PlanePoint {
  const p = stepPoint(step);
  if (!p) return frames.cellXZ(step.p ?? null, step.q, step.r, t);
  return step.p == null ? p : frames.planetToWorld(step.p, p, t);
}

/**
 * The share of its cruise a route STARTS at (`journey_lift_from`): 0 on the ground, 1 mid-air
 * (`a`, or out in open space), or its `h` when it was held part-way up.
 */
export function liftFrom(steps: readonly FlightStep[]): number {
  const s = steps[0];
  if (!s || !(s.a === true || s.p === null)) return 0;
  return typeof s.h === 'number' && Number.isFinite(s.h) ? Math.min(1, Math.max(0, s.h)) : 1;
}

interface JourneyRow {
  route?: readonly FlightStep[] | null;
  departed_interval?: number | string | null;
  arrives_interval?: number | string | null;
}

/** Postgres `numeric` arrives as a string over the wire; anything else unusable becomes null. */
function intervalOf(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * How far past `arrives_interval` the arrival sweep (`advance_journeys`) is allowed to be before a
 * unit still sitting at its start is taken to have been BLOCKED rather than merely uncommitted.
 * One whole interval: the sweep runs far more often than that, so anything still at the start by
 * then was stopped by something, not by a late tick.
 */
export const SWEEP_GRACE_INTERVALS = 1;

/**
 * A route's SPACING: how far along it each step lies, by the cost stored on the steps (`c`), rebased
 * so the first step is 0. Even spacing (0, 1, 2, …) when any step lacks a numeric `c` or the costs do
 * not strictly rise — a route stored before steps carried costs (`MILITARY_GEOMETRY.md` E9).
 *
 * Mirrors the server's `journey_spacing` exactly, which is the point: both sides move a unit along
 * its route by the same numbers, so where the board draws it is where the server finds it. The
 * board used to re-price the route from the live map instead, which a host repaint could change
 * mid-journey.
 */
export function routeSpacing(steps: readonly { c?: unknown }[]): number[] {
  const raw: number[] = [];
  for (let j = 0; j < steps.length; j += 1) {
    const c = steps[j]?.c;
    if (typeof c !== 'number' || !Number.isFinite(c) || (j > 0 && c <= raw[j - 1])) return steps.map((_, i) => i);
    raw.push(c);
  }
  return raw.map((c) => c - raw[0]);
}

/** A row's journey on `planetId`, or null when there is nothing drawable to animate. */
export function journeyOf(row: JourneyRow, planetId: string): Journey | null {
  const route = row.route;
  if (!Array.isArray(route) || route.length < 2) return null;
  const departedInterval = intervalOf(row.departed_interval);
  const arrivesInterval = intervalOf(row.arrives_interval);
  if (departedInterval === null || arrivesInterval === null) return null;
  // Single-planet only: a route that leaves this planet is a FLIGHT (`crossJourneyOf`), drawn in
  // world space — skipped here rather than flattened onto one tile and drawn wrong.
  if (route.some((s) => !s || s.p !== planetId || !Number.isInteger(s.q) || !Number.isInteger(s.r))) {
    return null;
  }
  const points = route.map((s) => stepPoint(s));
  return {
    cells: route.map((s) => ({ q: s.q, r: s.r })),
    spacing: routeSpacing(route),
    departedInterval,
    arrivesInterval,
    fromAir: startsAirborne(route),
    toAir: endsAirborne(route),
    ...(points.some((p) => p !== null) ? { points } : {}),
    fromLift: liftFrom(route),
    ...(route[0]?.fl === true ? { flightCruise: true } : {}),
  };
}

/**
 * The cell a unit is DRAWN on right now — what a click on it has to match. A moving truck is drawn
 * part-way along its road, not on its committed cell: the step whose spacing is nearest how far it
 * has got ({@link localDrawnAt}).
 */
export function drawnCell(journey: Journey, committed: Axial, nowInterval: number): Axial {
  return localDrawnAt(journey, committed, nowInterval).cell;
}

/**
 * The INDEX along the route the unit has reached — what `drawnCell` names, and what a pause has to
 * tell the server (`pause_journey` reads the cell out of the route it already holds, so the client
 * sends how far along, never a position of its own). Null when the unit is not moving.
 */
export function drawnIndex(journey: Journey, committed: Axial, nowInterval: number): number | null {
  return localDrawnAt(journey, committed, nowInterval).routeIndex;
}

/** Where a journey ON ONE PLANET is drawn, in that planet's own (spinning) frame. */
export interface LocalDrawn {
  moving: boolean;
  /** Fraction of the trip's intervals elapsed, 0 to 1 (1 once it is not moving). */
  progress: number;
  /**
   * The step it is drawn at — the one whose spacing is nearest how far it has got, ties to the
   * LOWER step. What a click, a pause and a hit all name. Null when it is not moving.
   */
  routeIndex: number | null;
  /**
   * Where between two steps it is, while moving: `fraction` of the way (by spacing) from step
   * `index` to step `index + 1`. A renderer draws it there; null when it is not moving.
   */
  segment: { index: number; fraction: number } | null;
  /** The cell it is drawn on. */
  cell: Axial;
}

/**
 * Where a unit on a journey across ONE planet is drawn at `nowInterval` — the placement maths the
 * board's moving pieces are drawn with, and the local half of {@link journeyDrawnAt}.
 *
 * Moving, it is `progress` of the way along the route BY SPACING (the cost each step was priced at,
 * {@link routeSpacing}), so a truck crawls up a ridge and hurries across a plain exactly as it was
 * priced. It is never "drawn at the start" for want of a spacing: a route without stored costs is
 * evenly spaced, on the server too. Not moving, it is on {@link restingCell}.
 */
export function localDrawnAt(journey: Journey, committed: Axial, nowInterval: number): LocalDrawn {
  const place = journeyPlacement(journey, committed, nowInterval);
  if (!place.moving) return { moving: false, progress: 1, routeIndex: null, segment: null, cell: place.cell };
  const spacing = journey.spacing.length === journey.cells.length ? journey.spacing : journey.cells.map((_, i) => i);
  const last = journey.cells.length - 1;
  const target = spacing[last] * place.progress;
  let best = 0;
  for (let i = 1; i <= last; i += 1) {
    if (Math.abs(spacing[i] - target) < Math.abs(spacing[best] - target)) best = i;
  }
  const at = locateOnPath(spacing, target);
  return {
    moving: true,
    progress: place.progress,
    routeIndex: best,
    segment: { index: at.index, fraction: at.fraction },
    cell: journey.cells[best],
  };
}

export type JourneyPlacement =
  | { moving: true; progress: number }
  | { moving: false; cell: Axial };

/**
 * Where to draw a unit on a journey at `nowInterval` (game time): part-way along the route, or
 * parked on a cell.
 *
 * Past `arrives_interval` the sweep commits the move, but until it runs the row still says the unit is
 * at the START. So a unit still committed to the route's first cell is drawn at the END — where it
 * is about to be committed — for one sweep's grace. A unit whose committed cell has moved on was
 * committed short of the end (something was in the way) and is drawn where the server put it; so is
 * one still at the start long after the grace, which the sweep found completely blocked.
 */
export function journeyPlacement(journey: Journey, committed: Axial, nowInterval: number): JourneyPlacement {
  const span = journey.arrivesInterval - journey.departedInterval;
  if (span > 0 && nowInterval < journey.arrivesInterval) {
    return { moving: true, progress: Math.min(1, Math.max(0, (nowInterval - journey.departedInterval) / span)) };
  }
  const start = journey.cells[0];
  const stillAtStart = committed.q === start.q && committed.r === start.r;
  const sweepPending = nowInterval - journey.arrivesInterval < SWEEP_GRACE_INTERVALS;
  return {
    moving: false,
    cell: stillAtStart && sweepPending ? journey.cells[journey.cells.length - 1] : committed,
  };
}

/**
 * Where a timed route that is no longer moving is drawn — ONE rule for a trip across a planet and
 * a flight between planets (`MILITARY_GEOMETRY.md` C1(b)):
 *
 *   - its LAST step, while the row is still committed to the FIRST step (frame included) and the
 *     arrival sweep has had less than {@link SWEEP_GRACE_INTERVALS} to commit it;
 *   - otherwise the cell the row is committed to — where the sweep stopped it short, or where a
 *     fully blocked unit still stands once the grace is gone.
 *
 * Flights used to keep drawing their destination for a whole interval even after the sweep had
 * stopped them short somewhere else, and counted `now − arrives = 1` the other way from local trips.
 */
export function restingCell(
  steps: readonly FlightStep[],
  committed: DrawnCell,
  arrivesInterval: number,
  nowInterval: number,
): DrawnCell {
  const first = steps[0];
  const last = steps[steps.length - 1];
  const stillAtStart =
    !!first && (first.p ?? null) === committed.planetId && first.q === committed.q && first.r === committed.r;
  if (stillAtStart && last && nowInterval - arrivesInterval < SWEEP_GRACE_INTERVALS) {
    return { planetId: last.p ?? null, q: last.q, r: last.r };
  }
  return committed;
}

/** How a unit row is drawn: standing (`none`), holding a paused route (`held`), or on a journey. */
export type JourneyKind = 'none' | 'held' | 'local' | 'flight';

/**
 * Which way a row's journey is drawn — the server's `journey_kind`:
 *   - `local`: a timed route whose every step is on the row's planet, drawn on that planet;
 *   - `flight`: a timed route that leaves it (or starts out in open space), drawn in world space;
 *   - `held`: a route with no clock — paused (`pause_journey`), drawn standing on its first step;
 *   - `none`: anything else, drawn standing on its committed cell.
 */
export function journeyKind(row: JourneyRow, planetId: string | null): JourneyKind {
  if (planetId !== null && journeyOf(row, planetId)) return 'local';
  if (crossJourneyOf(row, planetId)) return 'flight';
  if (heldRoute(row)) return 'held';
  return 'none';
}

/** Where a unit row is drawn at a moment — and therefore where it is hit (Q4). */
export interface JourneyDrawn {
  kind: JourneyKind;
  moving: boolean;
  /** Fraction of the trip elapsed; 1 once a timed route has stopped moving; null with no timed route. */
  progress: number | null;
  /** The route step it is drawn at, for a trip across one planet while moving; null otherwise. */
  routeIndex: number | null;
  /** World XZ it is drawn at. */
  x: number;
  z: number;
  /** The cell it is drawn on — null only for a flight passing over no cell at all. */
  cell: DrawnCell | null;
}

/**
 * Where a unit row is drawn at game time `t`, in WORLD terms — the one function the server's
 * `journey_drawn_at` is held to (`boardGeometry.parity.test.ts`), and what combat measures by.
 *
 * Built from the same pieces the board draws with, so it cannot disagree with the screen:
 *   - a trip across one planet: {@link localDrawnAt}, then turned into the world with the planet;
 *   - a flight: the straight line of {@link flightPosition} between its first step AS IT STOOD AT
 *     DEPARTURE and its last AS IT STANDS NOW, and the cell under that point;
 *   - stopped: {@link restingCell}; held or standing: the committed cell.
 */
export function journeyDrawnAt(
  row: JourneyRow,
  committed: DrawnCell,
  t: number,
  frames: Pick<BoardFrames, 'hexXZ' | 'planetToWorld' | 'cellXZ' | 'cellUnder'>,
): JourneyDrawn {
  const kind = journeyKind(row, committed.planetId);
  const place = (cell: DrawnCell, progress: number | null): JourneyDrawn => {
    const at = frames.cellXZ(cell.planetId, cell.q, cell.r, t);
    return { kind, moving: false, progress, routeIndex: null, x: at.x, z: at.z, cell };
  };

  if (kind === 'local' && committed.planetId !== null) {
    const journey = journeyOf(row, committed.planetId) as Journey;
    const drawn = localDrawnAt(journey, committed, t);
    if (!drawn.moving || !drawn.segment) {
      return place(restingCell(row.route as FlightStep[], committed, journey.arrivesInterval, t), 1);
    }
    const last = journey.cells.length - 1;
    const a = journey.cells[drawn.segment.index];
    const b = journey.cells[Math.min(drawn.segment.index + 1, last)];
    // A step at an exact point (a unit set off from where it was paused) is placed there.
    const steps = row.route as FlightStep[];
    const pa = stepLocalXZ({ ...steps[drawn.segment.index], q: a.q, r: a.r }, frames.hexXZ);
    const pb = stepLocalXZ({ ...steps[Math.min(drawn.segment.index + 1, last)], q: b.q, r: b.r }, frames.hexXZ);
    const local: PlanePoint = {
      x: pa.x + (pb.x - pa.x) * drawn.segment.fraction,
      z: pa.z + (pb.z - pa.z) * drawn.segment.fraction,
    };
    const w = frames.planetToWorld(committed.planetId, local, t);
    return {
      kind,
      moving: true,
      progress: drawn.progress,
      routeIndex: drawn.routeIndex,
      x: w.x,
      z: w.z,
      cell: { planetId: committed.planetId, q: journey.cells[drawn.routeIndex ?? 0].q, r: journey.cells[drawn.routeIndex ?? 0].r },
    };
  }

  if (kind === 'flight') {
    const flight = crossJourneyOf(row, committed.planetId) as CrossJourney;
    const span = flight.arrivesInterval - flight.departedInterval;
    if (!(span > 0 && t < flight.arrivesInterval)) {
      return place(restingCell(flight.steps, committed, flight.arrivesInterval, t), 1);
    }
    const progress = flightProgress(flight, t);
    const first = flight.steps[0];
    const { from, to } = flightEnds(flight, t, (step, at) => {
      const p = stepWorldXZ(step, at, frames);
      return [p.x, 0, p.z];
    });
    const x = from[0] + (to[0] - from[0]) * progress;
    const z = from[2] + (to[2] - from[2]) * progress;
    const cell = progress <= 0 ? { planetId: first.p ?? null, q: first.q, r: first.r } : frames.cellUnder({ x, z }, t);
    return { kind, moving: true, progress, routeIndex: null, x, z, cell };
  }

  // HELD at the exact point it was paused at (20261216210000): drawn there, on its cell.
  const point = kind === 'held' ? heldPoint(row, committed) : null;
  if (point) {
    const w = committed.planetId === null ? point : frames.planetToWorld(committed.planetId, point, t);
    return { kind, moving: false, progress: null, routeIndex: null, x: w.x, z: w.z, cell: committed };
  }
  return place(committed, null);
}

/**
 * The exact point a HELD unit is drawn at, in its own frame — its held route's first step's point,
 * when that step is the cell it stands on (`journey_drawn_at`). Null for anything else, which is
 * drawn at its cell's centre.
 */
export function heldPoint(row: JourneyRow, committed: DrawnCell): PlanePoint | null {
  const held = heldRoute(row);
  const first = held?.[0];
  if (!first || (first.p ?? null) !== committed.planetId || first.q !== committed.q || first.r !== committed.r) return null;
  return stepPoint(first);
}

/** How near where a flight is drawn a step must be to count as reached — the server's 4 cells (B2). */
export const FLIGHT_STEP_WINDOW_CELLS = 4;

/**
 * The steps of its route a MOVING unit has really reached at game time `t` — the only steps a
 * re-route may start from and a pause may stop at. The server's `journey_steps_reached`, which
 * refuses any other (review 2026-12-15: the step AFTER the drawn one used to count, and since a
 * re-route sets off again at once, re-routing over and over walked a unit forward for free; a pause
 * on any step at all was a teleport):
 *
 *   - across one planet: the last step it has PASSED by spacing (cost so far at or below how far it
 *     has got) and the one before it — the second only so a board whose clock is a moment behind the
 *     server's is not refused. `[0]` while it has passed none;
 *   - a flight: every step but the destination that it could ALREADY have flown to — no farther, in
 *     a straight line, from where it set off (its first step as that stood at departure) than the
 *     craft is now — within {@link FLIGHT_STEP_WINDOW_CELLS} of where it is drawn. `[0]` when none
 *     qualifies: going back to where it left.
 *
 * Null when the unit is not moving. Ascending.
 */
export function journeyStepsReached(
  row: JourneyRow,
  committed: DrawnCell,
  t: number,
  frames: Pick<BoardFrames, 'hexXZ' | 'planetToWorld' | 'cellXZ' | 'cellUnder' | 'cellSpan'>,
): number[] | null {
  const drawn = journeyDrawnAt(row, committed, t, frames);
  if (!drawn.moving) return null;
  const route = row.route as readonly FlightStep[];
  const last = route.length - 1;

  if (drawn.kind === 'local') {
    const spacing = routeSpacing(route);
    const target = spacing[last] * (drawn.progress ?? 0);
    let floor = 0;
    while (floor < last && spacing[floor + 1] <= target) floor += 1;
    return floor > 0 ? [floor - 1, floor] : [0];
  }

  const departed = intervalOf(row.departed_interval) ?? t;
  const a = stepWorldXZ(route[0], departed, frames);
  const cells = (p: PlanePoint, q: PlanePoint) => Math.sqrt((q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z)) / frames.cellSpan;
  const here = { x: drawn.x, z: drawn.z };
  const reach = cells(a, here);
  const out: number[] = [];
  for (let k = 0; k < last; k += 1) {
    const w = frames.cellXZ(route[k].p ?? null, route[k].q, route[k].r, t);
    if (cells(a, w) <= reach + 1e-9 && cells(here, w) <= FLIGHT_STEP_WINDOW_CELLS) out.push(k);
  }
  return out.length > 0 ? out : [0];
}

/**
 * The step of `allowed` nearest `preferred` (ties to the lower) — how the board picks, among the
 * steps a unit has really reached ({@link journeyStepsReached}), the one nearest where it is drawn.
 */
export function nearestAllowedStep(allowed: readonly number[], preferred: number): number {
  let best = allowed[0] ?? 0;
  for (const k of allowed) {
    if (Math.abs(k - preferred) < Math.abs(best - preferred) || (Math.abs(k - preferred) === Math.abs(best - preferred) && k < best)) best = k;
  }
  return best;
}

/**
 * A journey that LEAVES its planet — a flight. Steps carry their frame: `p` is the planet a step is
 * on, or null out in the between-planets space. Only air units with `can_leave_planet` make these.
 */
export interface CrossJourney {
  steps: FlightStep[];
  departedInterval: number;
  arrivesInterval: number;
}

/**
 * A row's flight — a route with any step off its own planet — or null. `planetId` is where the row
 * stands: null when it is parked in open space, where any route at all is a flight.
 */
export function crossJourneyOf(row: JourneyRow, planetId: string | null): CrossJourney | null {
  const route = row.route;
  if (!Array.isArray(route) || route.length < 2) return null;
  const departedInterval = intervalOf(row.departed_interval);
  const arrivesInterval = intervalOf(row.arrives_interval);
  if (departedInterval === null || arrivesInterval === null) return null;
  if (route.some((s) => !s || !Number.isInteger(s.q) || !Number.isInteger(s.r))) return null;
  if (planetId !== null && !route.some((s) => s.p !== planetId)) return null; // stays on its planet: an ordinary journey
  return { steps: route.map((s) => ({ ...s })), departedInterval, arrivesInterval };
}

/** True when a craft standing on this step is in the AIR, not on the ground. */
const inAir = (step: FlightStep) => step.p === null || step.a === true;

/** A flight that SETS OFF airborne — a paused one carrying on. It must not climb away again. */
export function startsAirborne(steps: readonly FlightStep[]): boolean {
  return steps.length > 0 && inAir(steps[0]);
}

/** A flight that ENDS airborne — parked in open space, or held mid-air. It must not come down. */
export function endsAirborne(steps: readonly FlightStep[]): boolean {
  return steps.length > 0 && inAir(steps[steps.length - 1]);
}

/** How far through its trip a flight is at `nowInterval` (game time), 0 to 1. */
export function flightProgress(journey: CrossJourney, nowInterval: number): number {
  const span = journey.arrivesInterval - journey.departedInterval;
  if (!(span > 0)) return 1;
  return Math.min(1, Math.max(0, (nowInterval - journey.departedInterval) / span));
}

/**
 * The two ends of a flight in the world: where it left from, and where it is going.
 *
 * `from` is its first cell AS IT STOOD AT DEPARTURE — the spot the craft actually lifted off, which
 * its planet has since turned away from. `to` is its last cell AS IT STANDS NOW, so the craft is
 * always aimed at the cell the player clicked however far that planet has turned (plotting it at the
 * angle the planet will have ON ARRIVAL is where the flight is really headed, and it drew the
 * destination a third of a turn from the cursor — founder, 2026-11-29).
 *
 * A flight is a STRAIGHT LINE between these two, and nothing in between touches it: the route's
 * middle steps are waypoints for pausing at, not corners to fly round.
 */
export function flightEnds(
  journey: CrossJourney,
  nowInterval: number,
  pointAt: PointAt,
): { from: WorldPoint; to: WorldPoint } {
  const steps = journey.steps;
  return {
    from: pointAt(steps[0], journey.departedInterval),
    to: pointAt(steps[steps.length - 1], nowInterval),
  };
}

/**
 * The step of its own route a flight has reached — the cell nearest the craft, and so the one a
 * PAUSE holds it at (`pause_journey` is told how far along, never a position of the client's own).
 *
 * Measured, not counted: a flight's waypoints are the cells its straight line passes over, and the
 * two end legs can be longer than the rest where the line crosses a planet's disc, so the nearest
 * cell is a question about distance and not about step numbers. Never the destination itself —
 * stopping there is arriving, not pausing.
 */
export function flightStepReached(journey: CrossJourney, nowInterval: number, pointAt: PointAt): number {
  const here = flightPosition(journey, nowInterval, pointAt, 0).position;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i + 1 < journey.steps.length; i += 1) {
    const p = pointAt(journey.steps[i], nowInterval);
    const d = Math.hypot(p[0] - here[0], p[1] - here[1], p[2] - here[2]);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return best;
}

/**
 * True when a route LEAVES the planet it starts on — a flight across the between-planets space,
 * rather than a trip from one cell of a planet to another.
 *
 * The distinction decides how a route is DRAWN, and getting it wrong is very visible: a flight is
 * drawn in world space (where each planet will have turned to when the craft reaches it), while a
 * local trip is drawn inside its planet's own spinning group, so it stays put on the ground. The
 * board once inferred "is a flight" from a route merely HAVING steps, which was true of flights
 * alone until one-planet routes started carrying steps too — and local routes were then drawn
 * sweeping round the sky with the planet (founder, 2026-11-29). Ask this instead.
 */
export function leavesPlanet<T extends { p: string | null }>(steps: readonly T[]): boolean {
  return steps.length > 0 && steps.some((step) => step.p !== steps[0].p);
}

/** A world-space point, [x, y, z]. */
export type WorldPoint = [number, number, number];

/** Where a route step sits in the world at a given game time (its planet turns with the clock). */
export type PointAt = (step: FlightStep, gameTimeValue: number) => WorldPoint;

/**
 * Where a flight is DRAWN at `nowInterval`: straight along the line between its two ends, lifted
 * onto its cruise.
 *
 * A flyer goes direct (founder, 2026-11-30), so this is a plain interpolation — no steps to walk, no
 * legs to measure, no handoffs to meet. Because the far end is read at `nowInterval`, the craft
 * tracks the destination cell as its planet turns and touches down exactly on it. `heading` is the
 * yaw to face along the flight, or null when the two ends coincide.
 */
export function flightPosition(
  journey: CrossJourney,
  nowInterval: number,
  pointAt: PointAt,
  altitude: number,
): { position: WorldPoint; heading: number | null; arrived: boolean } {
  const t = flightProgress(journey, nowInterval);
  const { from, to } = flightEnds(journey, nowInterval, pointAt);
  const lift = cruiseLift(t, altitude, FLIGHT_RAMP, liftEnds(journey.steps));
  return {
    position: [
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t + lift,
      from[2] + (to[2] - from[2]) * t,
    ],
    heading: to[0] !== from[0] || to[2] !== from[2] ? Math.atan2(to[0] - from[0], to[2] - from[2]) : null,
    arrived: t >= 1,
  };
}

/**
 * A journey the player PAUSED: `pause_journey` keeps the rest of the route and clears the clock, so
 * a route with no departure and no arrival is one being held, this cell first. Null for anything
 * else — a unit standing still has no route at all.
 */
export function heldRoute(row: JourneyRow): FlightStep[] | null {
  const route = row.route;
  if (!Array.isArray(route) || route.length < 2) return null;
  if (row.departed_interval !== null && row.departed_interval !== undefined) return null; // still running
  if (row.arrives_interval !== null && row.arrives_interval !== undefined) return null;
  if (route.some((s) => !s || !Number.isInteger(s.q) || !Number.isInteger(s.r))) return null;
  return route.map((s) => ({ ...s }));
}

/** The share of a trip spent climbing away, and the share spent coming back down. */
const FLIGHT_RAMP = 0.15;

/** Which ends of a flight touch the ground, and so need a climb or a descent drawn. */
export interface LiftEnds {
  climb?: boolean;
  descend?: boolean;
  /**
   * The share of the altitude it sets off at, 0–1 — a flyer held part-way up its climb carries on
   * climbing from there (20261216210000). Overrides `climb` when given; 1 means no climb at all.
   */
  from?: number;
}

/** The lift profile a route's own steps call for: no climb if it starts up, no descent if it ends up. */
export const liftEnds = (steps: readonly FlightStep[]): LiftEnds => ({
  climb: !startsAirborne(steps),
  descend: !endsAirborne(steps),
  from: liftFrom(steps),
});

/**
 * How high a flying unit rides above the ground at `progress` through its trip: it climbs away
 * over the first `ramp` of the way, CRUISES, and comes back down over the last `ramp`.
 *
 * A trapezoid, not an arc. The founder's call (2026-11-29): "the trapezoid type flight [is] better,
 * since i think that travel cost is more accurate/fair than a parabola" — a craft that spends the
 * middle of its trip at a steady altitude is paying an honest price for the distance, where a
 * parabola is only briefly at its height and is really a picture of a jump.
 *
 * `ends` turns off a ramp the trip does not need. A flight RESUMED after a pause is already in the
 * air, and drawing its climb again made it sink to the ground and haul itself back up to the height
 * it was already at (founder, 2026-11-30); one that ends in the air — parked in open space, or held
 * — must likewise not settle at the end.
 *
 * Measured from the ground BELOW, so a flight over a mountain rises with it and never clips
 * through. Clearing BUILDINGS is the altitude's job, not this shape's — see `AIR_CRUISE_ALTITUDE`.
 */
export function cruiseLift(progress: number, altitude: number, ramp = FLIGHT_RAMP, ends: LiftEnds = {}): number {
  const t = Math.min(1, Math.max(0, progress));
  const r = Math.min(0.5, Math.max(0, ramp));
  // Where the climb starts: `from` (held part-way up), else the ground or — not climbing — the top.
  const start = typeof ends.from === 'number' ? Math.min(1, Math.max(0, ends.from)) : ends.climb === false ? 1 : 0;
  const climbs = start < 1;
  const descends = ends.descend !== false;
  if (r === 0) {
    if (climbs && t <= 0) return altitude * start;
    if (descends && t >= 1) return 0;
    return altitude;
  }
  if (climbs && t < r) return altitude * (start + (1 - start) * (t / r));
  if (descends && t > 1 - r) return altitude * ((1 - t) / r);
  return altitude;
}

/**
 * The path a flight is flying, as world points — the line to draw for it.
 *
 * A straight line between its two ends, sampled so the climb and descent show. Not an
 * approximation: every sample is the very expression that places the craft, so the craft is always
 * ON its own line and the two cannot drift apart. The line's far end is the destination cell as it
 * stands NOW — the cell under the player's cursor — which is the whole point of drawing it.
 *
 * Only ever the road AHEAD: a flight part-way along draws from where the craft has got to, and one
 * whose arrival has passed (the sweep can be a minute behind) draws nothing at all. A route being
 * OFFERED or HELD is timed from now, so all of it is ahead.
 */
export function flightPath(
  journey: CrossJourney,
  nowInterval: number,
  pointAt: PointAt,
  altitude: number,
  samples: number,
): WorldPoint[] {
  const t0 = flightProgress(journey, nowInterval);
  if (t0 >= 1) return [];
  const { from, to } = flightEnds(journey, nowInterval, pointAt);
  const ends = liftEnds(journey.steps);
  const n = Math.max(1, Math.floor(samples));
  const out: WorldPoint[] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = t0 + (1 - t0) * (i / n);
    out.push([
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t + cruiseLift(t, altitude, FLIGHT_RAMP, ends),
      from[2] + (to[2] - from[2]) * t,
    ]);
  }
  return out;
}

/**
 * The fields of a `missile_strikes` row a missile in the air is drawn from (migration B3). A
 * STRIKE flies at its target cell; an INTERCEPT flies at the fixed point where it meets the strike
 * it was fired at. Postgres `numeric` arrives as a string over the wire.
 */
export interface MissileFlightFields {
  kind: 'strike' | 'intercept' | string;
  /** Where it was launched from: its host's drawn spot at the moment of launch, fixed for good. */
  from_x: number;
  from_z: number;
  launched_interval: number | string;
  /** A strike: when it lands. */
  impact_interval?: number | string | null;
  /** An intercept: when it meets the strike, and where. */
  meet_interval?: number | string | null;
  meet_x?: number | null;
  meet_z?: number | null;
  /** A strike's target cell; `planet_id` null = a cell of open space. */
  planet_id?: string | null;
  q?: number | null;
  r?: number | null;
  /** A strike's level (R3-7): an AIR strike ends at sky height, not on the ground tile. */
  level?: 'ground' | 'air' | null;
}

/**
 * How far above its target cell a strike's arc ENDS (R3-7): `airY` — the sky height the flyers
 * share — for a strike at the air above a planet cell; 0 for the ground, an intercept, and open
 * space (where flyers are drawn on the plane itself).
 */
export function strikeEndLift(row: Pick<MissileFlightFields, 'kind' | 'level' | 'planet_id'>, airY: number): number {
  return row.kind === 'strike' && row.level === 'air' && row.planet_id != null ? airY : 0;
}

/** A missile in the air as a flight: the steps and clock `flightPosition` draws it with. */
export interface MissileFlight {
  journey: CrossJourney;
  /** Where each of its two steps is at a game time: the launch point never moves; see {@link missileFlight}. */
  pointAt: PointAt;
}

/**
 * A missile in the air as a {@link CrossJourney}, ready for {@link flightPosition} and
 * {@link flightPath} (`MILITARY_GEOMETRY.md` C5).
 *
 * The flight model the founder ruled on for every flyer (2026-11-29), with one difference: its
 * first end is not a cell but the FIXED point it was launched from — a host can keep moving after
 * it fires, and the missile does not follow it. So the returned `pointAt` answers that point for
 * the first step and defers to `basePointAt` (the board's own cell → world mapping) for the rest:
 *   - a STRIKE flies at its target cell AS IT TURNS, read live, and lands on it at `impact_interval`;
 *   - an INTERCEPT flies at the meeting point, which does not move, and reaches it at `meet_interval`.
 *
 * Never draw a missile through `journeyOf`/`MovingPiece`, even at a target on its own planet: the
 * local model would put it about two cells elsewhere and land it at a different time (TV19).
 *
 * `launchY` is the height the launch point is drawn at (the host's height, say); the meeting point
 * of an intercept is drawn at `meetY`; a strike's target is drawn `endY` above its cell (an air
 * strike: {@link strikeEndLift}). All are pictures only — no rule reads a height.
 * Null for a row that cannot be drawn: no clock, no target.
 */
export function missileFlight(
  row: MissileFlightFields,
  basePointAt: PointAt,
  launchY = 0,
  meetY = launchY,
  endY = 0,
): MissileFlight | null {
  const launched = intervalOf(row.launched_interval);
  if (launched === null || !Number.isFinite(row.from_x) || !Number.isFinite(row.from_z)) return null;
  // Step 0 is a marker, not a cell: `pointAt` recognises it by identity and answers the fixed point.
  const launch: FlightStep = { p: null, q: 0, r: 0, a: true };
  if (row.kind === 'intercept') {
    const meetAt = intervalOf(row.meet_interval);
    if (meetAt === null || typeof row.meet_x !== 'number' || typeof row.meet_z !== 'number') return null;
    const meetX = row.meet_x;
    const meetZ = row.meet_z;
    const meet: FlightStep = { p: null, q: 0, r: 0, a: true };
    return {
      journey: { steps: [launch, meet], departedInterval: launched, arrivesInterval: meetAt },
      pointAt: (step, at) =>
        step === launch ? [row.from_x, launchY, row.from_z] : step === meet ? [meetX, meetY, meetZ] : basePointAt(step, at),
    };
  }
  const impact = intervalOf(row.impact_interval);
  if (impact === null || !Number.isInteger(row.q) || !Number.isInteger(row.r)) return null;
  const target: FlightStep = { p: row.planet_id ?? null, q: row.q as number, r: row.r as number };
  return {
    journey: { steps: [launch, target], departedInterval: launched, arrivesInterval: impact },
    pointAt: (step, at) => {
      if (step === launch) return [row.from_x, launchY, row.from_z];
      const p = basePointAt(step, at);
      return endY === 0 ? p : [p[0], p[1] + endY, p[2]];
    },
  };
}

/**
 * Where a missile in the air is at game time `t`, in world XZ — the server's `missile_xz_at` (for
 * a strike), and the meeting line for an intercept. What interception and the "incoming" panel
 * measure by; drawing goes through {@link missileFlight} so it adds the height.
 * Null for a row that cannot be drawn.
 */
export function missileXZAt(
  row: MissileFlightFields,
  t: number,
  frames: Pick<BoardFrames, 'cellXZ'>,
): PlanePoint | null {
  const flight = missileFlight(row, (step, at) => {
    const p = frames.cellXZ(step.p ?? null, step.q, step.r, at);
    return [p.x, 0, p.z];
  });
  if (!flight) return null;
  const f = flightProgress(flight.journey, t);
  const { from, to } = flightEnds(flight.journey, t, flight.pointAt);
  return { x: from[0] + (to[0] - from[0]) * f, z: from[2] + (to[2] - from[2]) * f };
}

/**
 * A missile in the air as it is DRAWN (founder, round 3 — R3-4): on a smooth parabola-like arc over
 * its straight ground track, nose along the arc's tangent — climbing on the way up, level at the
 * top, diving on the way down. The ground track is {@link flightEnds} exactly as
 * {@link flightPosition} draws it (the launch point fixed, the target read live as its planet
 * turns), so where it is in XZ is unchanged and still the server's (`missileXZAt`); the arc
 * (`src/lib/missileArc.ts`) only lifts it, and is 0 at both ends so it leaves the launch point and
 * lands on the target. `rotation` is the model's Euler angles, order 'YXZ', for art whose nose is +Y.
 */
export function missileArcAt(
  flight: MissileFlight,
  nowInterval: number,
): { position: WorldPoint; rotation: { x: number; y: number }; pitch: number; arrived: boolean } {
  const s = flightProgress(flight.journey, nowInterval);
  const { from, to } = flightEnds(flight.journey, nowInterval, flight.pointAt);
  const peak = arcPeak(groundDistance(from, to));
  const tangent = arcTangent(from, to, s, peak);
  return {
    position: arcPoint(from, to, s, peak),
    rotation: noseRotation(tangent),
    pitch: noseAttitude(tangent).pitch,
    arrived: s >= 1,
  };
}

/**
 * How high a STRIKE is drawn at game time `t` — where an interceptor fired at it must be drawn
 * meeting it (pass it as `missileFlight`'s `meetY`), so the two arcs touch in mid-air instead of
 * the interceptor arriving on the ground under it. Null for a row that is not a drawable strike.
 */
export function strikeDrawnHeightAt(
  row: MissileFlightFields,
  t: number,
  basePointAt: PointAt,
  endY = 0,
  /** The height the strike was drawn leaving from (`missileLaunchHeight` in missileLaunch.ts). */
  launchY = 0,
): number | null {
  if (row.kind !== 'strike') return null;
  const flight = missileFlight(row, basePointAt, launchY, launchY, endY);
  return flight ? missileArcAt(flight, t).position[1] : null;
}


/**
 * Whether the board draws a piece's ROUTE when it is clicked (founder, 2026-12-16: "when i'm in
 * nation B's board and i click on Nation A's piece, i can see the route it is going to take. that
 * shouldnt happen"). Only your own nation's. A rival's piece is still drawn MOVING — every route is
 * readable (D26) so the board shows where a flying Bomber is, and attacks land where it is drawn —
 * but where it is going is not drawn for you. Signed in without a nation: none.
 */
export function showsRouteTo(row: { nation: string | null }, viewerNation: string | null | undefined): boolean {
  return !!viewerNation && row.nation === viewerNation;
}
