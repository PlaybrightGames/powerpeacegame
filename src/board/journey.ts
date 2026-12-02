/**
 * journey.ts — where a moving piece is drawn, from the journey the server stored.
 *
 * `route_unit` / `route_shipment` store the path the player chose and the stretch of the INTERVAL
 * COUNTER it runs over: `departed_interval` to `arrives_interval` (the duration is computed by the
 * client from terrain cost, because the database cannot route). The board interpolates between the
 * two, so a truck is seen driving the road instead of sitting at the warehouse and teleporting on
 * arrival.
 *
 * Progress is GAME-time based (founder, 2026-11-29): the fraction of the journey's intervals
 * elapsed, spent along the route by terrain cost. Journeys used to run on the wall clock, which
 * meant they kept arriving through a pause and silently became a different number of intervals
 * whenever the host changed the pace. Measured on the counter, a pause freezes them because the
 * counter stops, and an interval is an interval however many minutes it is worth.
 *
 * Pure: no React, no three.js. The caller passes the current game time (`gameTime()`).
 */
import type { Axial } from '../lib/hex';

export interface Journey {
  /** The route's cells on this planet, start first. */
  cells: Axial[];
  /** Interval-counter position the journey began at. */
  departedInterval: number;
  /** Interval-counter position it completes at. */
  arrivesInterval: number;
  /** It set off ALREADY IN THE AIR — a paused flight carrying on, so it must not climb again. */
  fromAir?: boolean;
  /** It ends in the air rather than on the ground, so it must not come down at the end. */
  toAir?: boolean;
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

/** A row's journey on `planetId`, or null when there is nothing drawable to animate. */
export function journeyOf(row: JourneyRow, planetId: string): Journey | null {
  const route = row.route;
  if (!Array.isArray(route) || route.length < 2) return null;
  const departedInterval = intervalOf(row.departed_interval);
  const arrivesInterval = intervalOf(row.arrives_interval);
  if (departedInterval === null || arrivesInterval === null) return null;
  // Single-planet only: a route that leaves this planet belongs to the cross-frame router, which is
  // not wired up — skipped rather than flattened onto one tile and drawn wrong.
  if (route.some((s) => !s || s.p !== planetId || !Number.isInteger(s.q) || !Number.isInteger(s.r))) {
    return null;
  }
  return {
    cells: route.map((s) => ({ q: s.q, r: s.r })),
    departedInterval,
    arrivesInterval,
    fromAir: startsAirborne(route),
    toAir: endsAirborne(route),
  };
}

/**
 * The cell a unit is DRAWN on right now — what a click on it has to match. A moving truck is drawn
 * part-way along its road, not on its committed cell. `cumulative` is the route's cost-to-reach per
 * cell (`pathCumulativeCosts`), the spacing the renderer moves it by; without it the cells are
 * treated as evenly spaced.
 */
export function drawnCell(
  journey: Journey,
  committed: Axial,
  nowInterval: number,
  cumulative?: readonly number[] | null,
): Axial {
  const at = drawnIndex(journey, committed, nowInterval, cumulative);
  if (at !== null) return journey.cells[at];
  const place = journeyPlacement(journey, committed, nowInterval);
  return place.moving ? journey.cells[0] : place.cell;
}

/**
 * The INDEX along the route the unit has reached — what `drawnCell` names, and what a pause has to
 * tell the server (`pause_journey` reads the cell out of the route it already holds, so the client
 * sends how far along, never a position of its own). Null when the unit is not moving.
 */
export function drawnIndex(
  journey: Journey,
  committed: Axial,
  nowInterval: number,
  cumulative?: readonly number[] | null,
): number | null {
  const place = journeyPlacement(journey, committed, nowInterval);
  if (!place.moving) return null;
  const last = journey.cells.length - 1;
  const costs = cumulative && cumulative.length === journey.cells.length ? cumulative : journey.cells.map((_, i) => i);
  const target = costs[last] * place.progress;
  let best = 0;
  for (let i = 1; i <= last; i += 1) {
    if (Math.abs(costs[i] - target) < Math.abs(costs[best] - target)) best = i;
  }
  return best;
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
}

/** The lift profile a route's own steps call for: no climb if it starts up, no descent if it ends up. */
export const liftEnds = (steps: readonly FlightStep[]): LiftEnds => ({
  climb: !startsAirborne(steps),
  descend: !endsAirborne(steps),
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
  const climbs = ends.climb !== false;
  const descends = ends.descend !== false;
  if (r === 0) {
    if (climbs && t <= 0) return 0;
    if (descends && t >= 1) return 0;
    return altitude;
  }
  if (climbs && t < r) return altitude * (t / r);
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
