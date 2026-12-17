import { describe, it, expect } from 'vitest';
import {
  crossJourneyOf,
  cruiseLift,
  drawnCell,
  drawnIndex,
  endsAirborne,
  flightPath,
  flightPosition,
  flightProgress,
  flightStepReached,
  heldRoute,
  journeyOf,
  journeyPlacement,
  leavesPlanet,
  startsAirborne,
  SWEEP_GRACE_INTERVALS,
  type CrossJourney,
  type FlightStep,
  type Journey,
  type PointAt,
} from './journey';
import { boardPieces, type BoardPieceRow } from './livePieces';
import type { Planet } from '../types';

const route = [
  { p: 'p0', q: 0, r: 0 },
  { p: 'p0', q: 1, r: 0 },
  { p: 'p0', q: 2, r: 0 },
];

describe('journeyOf', () => {
  it('reads a stored route and its clock', () => {
    const j = journeyOf({ route, departed_interval: 10, arrives_interval: 16 }, 'p0');
    expect(j).toEqual({
      cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }],
      // No stored step costs: evenly spaced, as the server reads such a route too.
      spacing: [0, 1, 2],
      departedInterval: 10,
      arrivesInterval: 16,
      // A trip that sets off from the ground and lands on it: both ramps drawn.
      fromAir: false,
      toAir: false,
      // ...from the ground: none of its cruise yet (no exact points, no flight cruise).
      fromLift: 0,
    });
  });

  it('reports a trip RESUMED in mid-air, so the drawn flight does not climb again', () => {
    const held = [{ p: 'p0', q: 1, r: 0, a: true }, { p: 'p0', q: 2, r: 0 }];
    const j = journeyOf({ route: held, departed_interval: 10, arrives_interval: 11 }, 'p0')!;
    expect(j.fromAir).toBe(true);
    expect(j.toAir).toBe(false);
  });

  it('is null for anything it cannot animate honestly', () => {
    const ok = { route, departed_interval: 10, arrives_interval: 11 };
    expect(journeyOf({ ...ok, route: null }, 'p0')).toBeNull();
    expect(journeyOf({ ...ok, route: [route[0]] }, 'p0')).toBeNull();
    expect(journeyOf({ ...ok, arrives_interval: null }, 'p0')).toBeNull();
    expect(journeyOf({ ...ok, departed_interval: 'yesterday-ish' }, 'p0')).toBeNull();
    expect(journeyOf(ok, 'p1'), 'a route on another planet').toBeNull();
    expect(journeyOf({ ...ok, route: [route[0], { p: null, q: 5, r: 5 }] }, 'p0'), 'cross-planet').toBeNull();
  });
});

describe('journeyPlacement', () => {
  const j: Journey = { cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }], spacing: [0, 1, 2], departedInterval: 10, arrivesInterval: 20 };
  const start = { q: 0, r: 0 };

  it('moves along the route by the fraction of the trip elapsed', () => {
    expect(journeyPlacement(j, start, 10)).toEqual({ moving: true, progress: 0 });
    expect(journeyPlacement(j, start, 15)).toEqual({ moving: true, progress: 0.5 });
    expect(journeyPlacement(j, start, 9.5)).toEqual({ moving: true, progress: 0 });
  });

  it('holds at the END between arrival and the sweep committing it — no jump back to the warehouse', () => {
    expect(journeyPlacement(j, start, 20.3)).toEqual({ moving: false, cell: { q: 2, r: 0 } });
  });

  it('draws a unit stopped short where the server put it', () => {
    expect(journeyPlacement(j, { q: 1, r: 0 }, 20.3)).toEqual({ moving: false, cell: { q: 1, r: 0 } });
  });

  it('trusts the committed cell once the sweep has had its chance — a fully blocked unit stays put', () => {
    expect(journeyPlacement(j, start, 20 + SWEEP_GRACE_INTERVALS + 0.01)).toEqual({ moving: false, cell: start });
  });
});

describe('drawnCell — where to click a moving truck', () => {
  const j: Journey = { cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }], spacing: [0, 1, 2], departedInterval: 10, arrivesInterval: 20 };
  const start = { q: 0, r: 0 };

  it('follows the truck along its road, not its committed cell', () => {
    expect(drawnCell(j, start, 10)).toEqual({ q: 0, r: 0 });
    expect(drawnCell(j, start, 15)).toEqual({ q: 1, r: 0 });
  });

  it('spaces the road by the cost each step was priced at, as the renderer does', () => {
    // A cheap first step and a very expensive second one: halfway through the TRIP the truck is
    // still near the middle cell (cost 1), nowhere near the end (cost 10).
    expect(drawnCell({ ...j, spacing: [0, 1, 10] }, start, 15)).toEqual({ q: 1, r: 0 });
  });

  it('is the parked cell once it has arrived', () => {
    expect(drawnCell(j, start, 20.1)).toEqual({ q: 2, r: 0 });
  });
});

describe('boardPieces carries a carrier’s journey', () => {
  const planets = [{ planet_id: 'p0', slot: 0 }] as unknown as Planet[];
  const row = (over: Partial<BoardPieceRow>): BoardPieceRow => ({
    kind: 'unit', id: 13, nation: 'A', type_key: 'Truck', planet_id: 'p0', q: 0, r: 0, layer: 0, ...over,
  });

  it('attaches the journey to a moving truck, so the board can draw it driving', () => {
    const [piece] = boardPieces([row({ route, departed_interval: 10, arrives_interval: 11 })], planets);
    expect(piece.journey?.cells).toHaveLength(3);
  });

  it('leaves a standing piece exactly as before — no journey key at all', () => {
    const [piece] = boardPieces([row({})], planets);
    expect('journey' in piece).toBe(false);
    const [depot] = boardPieces([row({ kind: 'facility', route, departed_interval: 10, arrives_interval: 11 })], planets);
    expect('journey' in depot).toBe(false);
  });
});

describe('flights between planets', () => {
  const flightRoute = [
    { p: 'p0', q: 0, r: 0 }, { p: 'p0', q: 1, r: 0 },
    { p: null, q: 20, r: 0 }, { p: null, q: 21, r: 0 },
    { p: 'p1', q: 0, r: 0 },
  ];

  it('recognises a route that leaves the planet — and only such a route', () => {
    const f = crossJourneyOf({ route: flightRoute, departed_interval: 10, arrives_interval: 20 }, 'p0');
    expect(f?.steps).toHaveLength(5);
    expect(crossJourneyOf({ route, departed_interval: 10, arrives_interval: 11 }, 'p0')).toBeNull();
  });

  it('from open space any route is a flight — even one that never touches a planet', () => {
    const drift = [{ p: null, q: 20, r: 0 }, { p: null, q: 21, r: 0 }];
    expect(crossJourneyOf({ route: drift, departed_interval: 10, arrives_interval: 11 }, null)?.steps).toHaveLength(2);
  });

  it('keeps each step\'s flags — the water mark, and the mid-air mark a pause needs', () => {
    const marked = [
      { p: 'p0', q: 0, r: 0 },
      { p: null, q: 20, r: 0, a: true },
      { p: 'p1', q: 0, r: 0, w: true },
    ];
    const f = crossJourneyOf({ route: marked, departed_interval: 10, arrives_interval: 20 }, 'p0')!;
    expect(f.steps[1].a).toBe(true);
    expect(f.steps[2].w).toBe(true);
  });

  it('runs on the interval counter, straight from 0 to 1 — a flight has no legs to divide', () => {
    const f = crossJourneyOf({ route: flightRoute, departed_interval: 10, arrives_interval: 20 }, 'p0')!;
    expect(flightProgress(f, 10)).toBe(0);
    expect(flightProgress(f, 12.5)).toBeCloseTo(0.25);
    expect(flightProgress(f, 20)).toBe(1);
    expect(flightProgress(f, 99)).toBe(1); // clamped, never past the end
    expect(flightProgress({ ...f, arrivesInterval: 10 }, 10)).toBe(1); // no span: it is over
  });
});

describe('airborne ends — a paused flight is in the AIR, not on the ground', () => {
  const ground: FlightStep = { p: 'p0', q: 0, r: 0 };
  const midAir: FlightStep = { p: 'p0', q: 1, r: 0, a: true };
  const space: FlightStep = { p: null, q: 20, r: 0 };

  it('a trip that sets off from the ground climbs; one carrying on from a pause does not', () => {
    expect(startsAirborne([ground, midAir, ground])).toBe(false);
    // What pause_journey hands back: the rest of the route, starting at the step it stopped at.
    expect(startsAirborne([midAir, ground])).toBe(true);
  });

  it('open space is airborne without needing a mark — there is no ground out there', () => {
    expect(startsAirborne([space, ground])).toBe(true);
    expect(endsAirborne([ground, space])).toBe(true);
  });

  it('a trip that lands comes down', () => {
    expect(endsAirborne([midAir, ground])).toBe(false);
  });
});

describe('drawnIndex — how far along, which a pause has to name', () => {
  const j: Journey = {
    cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }, { q: 3, r: 0 }],
    spacing: [0, 1, 2, 3],
    departedInterval: 10,
    arrivesInterval: 19,
  };
  it('names the step reached, the same one drawnCell draws', () => {
    for (const at of [10.1, 13, 16, 18.9]) {
      const i = drawnIndex(j, { q: 0, r: 0 }, at)!;
      expect(j.cells[i]).toEqual(drawnCell(j, { q: 0, r: 0 }, at));
    }
    expect(drawnIndex(j, { q: 0, r: 0 }, 13)).toBe(1);
  });
  it('is null once the unit is no longer moving — there is nothing to pause', () => {
    expect(drawnIndex(j, { q: 0, r: 0 }, 19.01)).toBeNull();
  });
});

describe('heldRoute — a journey the player paused', () => {
  const route = [{ p: 'p0', q: 1, r: 0 }, { p: 'p0', q: 2, r: 0 }];
  it('is a route with no clock: pause_journey keeps the rest and stops the timing', () => {
    expect(heldRoute({ route, departed_interval: null, arrives_interval: null })).toEqual(route);
  });
  it('is not a running journey, nor a unit standing still', () => {
    expect(heldRoute({ route, departed_interval: 10, arrives_interval: 11 })).toBeNull();
    expect(heldRoute({ route, departed_interval: 10, arrives_interval: null })).toBeNull();
    expect(heldRoute({ route: null, departed_interval: null, arrives_interval: null })).toBeNull();
    expect(heldRoute({ route: [route[0]], departed_interval: null, arrives_interval: null })).toBeNull();
  });
});

describe('cruiseLift — climb, cruise, descend', () => {
  it('leaves off the climb or the descent when the trip does not touch the ground there', () => {
    expect(cruiseLift(0, 10, undefined, { climb: false })).toBe(10);
    expect(cruiseLift(0.05, 10, undefined, { climb: false })).toBe(10);
    expect(cruiseLift(1, 10, undefined, { climb: false })).toBe(0); // still lands
    expect(cruiseLift(1, 10, undefined, { descend: false })).toBe(10);
    expect(cruiseLift(0, 10, undefined, { descend: false })).toBe(0); // still climbs away
  });

  it('climbs away, holds its altitude, and comes back down', () => {
    expect(cruiseLift(0, 10)).toBe(0);
    expect(cruiseLift(1, 10)).toBe(0);
    expect(cruiseLift(0.075, 10)).toBeCloseTo(5); // halfway up the climb
    expect(cruiseLift(0.925, 10)).toBeCloseTo(5); // halfway down again
    // The founder's reason for preferring this to an arc: the middle of the trip is spent AT
    // altitude, so the distance is paid for honestly rather than peaked over.
    for (const t of [0.15, 0.3, 0.5, 0.7, 0.85]) expect(cruiseLift(t, 10)).toBeCloseTo(10);
  });

  it('never dips below the ground or above the cruise, whatever it is given', () => {
    for (let t = -0.5; t <= 1.5; t += 0.01) {
      const y = cruiseLift(t, 10);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(10);
    }
  });
});

describe('a flight is drawn as a straight line to the cell that was clicked', () => {
  // The route's middle step is a WAYPOINT — a cell the line passes over, there so a pause has
  // somewhere real to hold the craft. It must not bend the flight, which is what these check.
  const journey: CrossJourney = {
    steps: [{ p: 'A', q: 0, r: 0 }, { p: null, q: 5, r: 0, a: true }, { p: 'B', q: 0, r: 0 }],
    departedInterval: 10,
    arrivesInterval: 12,
  };
  /** A waypoint well OFF the line between the two ends — a detour, if anything followed it. */
  const detour: PointAt = (step) =>
    step.p === 'B' ? [10, 0, 0] : step.p === 'A' ? [0, 0, 0] : [5, 0, 40];

  it('runs from end to end, with nothing in between pulling it off course', () => {
    const path = flightPath(journey, 10, detour, 0, 4);
    expect(path).toHaveLength(5);
    expect(path[0]).toEqual([0, 0, 0]);
    expect(path[path.length - 1]).toEqual([10, 0, 0]);
    // Straight: every point is on the x axis, though the waypoint sits 40 units off it.
    for (const p of path) expect(p[2]).toBeCloseTo(0);
  });

  it('ends at the destination cell as it stands NOW, not where it will have turned to', () => {
    // The founder's report (2026-11-29): the drawn destination landed a third of the way round a
    // turning planet, because each step was plotted at the angle its planet would hold on arrival.
    const turning: PointAt = (step, at) => (step.p === 'B' ? [10, 0, at - 10] : [0, 0, 0]);
    const drawnAt11 = flightPath(journey, 11, turning, 0, 4);
    expect(drawnAt11[drawnAt11.length - 1]).toEqual(turning(journey.steps[2], 11));
  });

  it('puts the craft ON its own line, always', () => {
    const path = flightPath(journey, 10, detour, 3, 2);
    expect(path[1]).toEqual(flightPosition(journey, 11, detour, 3).position);
  });

  it('lifts the line onto the flight profile', () => {
    const flat = flightPath(journey, 10, detour, 0, 4);
    const lifted = flightPath(journey, 10, detour, 6, 4);
    expect(lifted[2][1]).toBeGreaterThan(flat[2][1]); // up at altitude in the middle
    expect(lifted[0][1]).toBeCloseTo(flat[0][1]);     // on the ground at both ends
    expect(lifted[4][1]).toBeCloseTo(flat[4][1]);
  });

  it('draws nothing for a journey with no span rather than dividing by zero', () => {
    expect(flightPath({ ...journey, arrivesInterval: 10 }, 10, detour, 5, 8)).toEqual([]);
  });

  it('draws only the road AHEAD, never the stretch already flown', () => {
    const whole = flightPath(journey, 10, detour, 0, 8);
    const ahead = flightPath(journey, 11, detour, 0, 8);
    expect(ahead[0][0]).toBeGreaterThan(whole[0][0]);
    expect(ahead[ahead.length - 1]).toEqual(whole[whole.length - 1]);
  });

  it('draws nothing once the journey is over, however late the sweep is', () => {
    expect(flightPath(journey, 12, detour, 0, 8)).toEqual([]);
    expect(flightPath(journey, 99, detour, 0, 8)).toEqual([]);
  });

  it('a flight RESUMED in mid-air does not sink to the ground first', () => {
    // Founder, 2026-11-30: "when a flight is paused midway then resumes, the flyer descends first
    // before ascending again to the place it already was."
    const held: CrossJourney = {
      steps: [{ p: null, q: 5, r: 0 }, { p: 'B', q: 0, r: 0 }],
      departedInterval: 10,
      arrivesInterval: 12,
    };
    const flat: PointAt = (step) => (step.p === null ? [5, 0, 0] : [10, 0, 0]);
    expect(flightPosition(held, 10, flat, 6).position[1]).toBeCloseTo(6); // already up there
    expect(flightPosition(held, 11, flat, 6).position[1]).toBeCloseTo(6);
    expect(flightPosition(held, 12, flat, 6).position[1]).toBeCloseTo(0); // and it still lands
  });

  it('a flight that ENDS in the air — parking in open space — does not settle at the end', () => {
    const park: CrossJourney = {
      steps: [{ p: 'A', q: 0, r: 0 }, { p: null, q: 5, r: 0 }],
      departedInterval: 10,
      arrivesInterval: 12,
    };
    const flat: PointAt = (step) => (step.p === null ? [5, 0, 0] : [0, 0, 0]);
    expect(flightPosition(park, 10, flat, 6).position[1]).toBeCloseTo(0); // climbs away
    expect(flightPosition(park, 12, flat, 6).position[1]).toBeCloseTo(6); // and stays up
  });
});

describe('flightStepReached — where a pause holds the craft', () => {
  const journey: CrossJourney = {
    steps: [
      { p: 'A', q: 0, r: 0 },
      { p: null, q: 1, r: 0, a: true },
      { p: null, q: 2, r: 0, a: true },
      { p: 'B', q: 0, r: 0 },
    ],
    departedInterval: 10,
    arrivesInterval: 20,
  };
  // Waypoints evenly spaced along the line, so "nearest" has an obvious answer.
  const line: PointAt = (step) => [step.p === 'A' ? 0 : step.p === 'B' ? 30 : step.q * 10, 0, 0];

  it('names the waypoint the craft is nearest to — measured, not counted off', () => {
    expect(flightStepReached(journey, 10, line)).toBe(0);
    expect(flightStepReached(journey, 13.5, line)).toBe(1);
    expect(flightStepReached(journey, 17, line)).toBe(2);
  });

  it('never names the destination: stopping there is arriving, not pausing', () => {
    expect(flightStepReached(journey, 20, line)).toBe(2);
    expect(flightStepReached(journey, 99, line)).toBe(2);
  });

  it('holds the craft in the AIR, because the waypoint it names says so', () => {
    const at = flightStepReached(journey, 15, line);
    expect(journey.steps[at].a).toBe(true);
  });
});

describe('leavesPlanet — which routes are flights', () => {
  const onP0 = [{ p: 'p0', q: 0, r: 0 }, { p: 'p0', q: 1, r: 0 }, { p: 'p0', q: 2, r: 0 }];

  it('a trip from one cell of a planet to another is NOT a flight', () => {
    // The regression this guards: one-planet routes started carrying steps (to hold the water
    // marks), the board read "has steps" as "is a flight", and drew them in world space — so a
    // local route swept round the sky as the planet turned instead of staying on the ground.
    expect(leavesPlanet(onP0)).toBe(false);
  });

  it('a route that reaches space, or another planet, IS', () => {
    expect(leavesPlanet([...onP0, { p: null, q: 40, r: 0 }])).toBe(true);
    expect(leavesPlanet([{ p: 'p0', q: 0, r: 0 }, { p: null, q: 9, r: 0 }, { p: 'p1', q: 0, r: 0 }])).toBe(true);
    // ...and so is one that STARTS in space, which is how a parked craft flies home.
    expect(leavesPlanet([{ p: null, q: 9, r: 0 }, { p: 'p1', q: 0, r: 0 }])).toBe(true);
  });

  it('a route going nowhere is not a flight', () => {
    expect(leavesPlanet([])).toBe(false);
    expect(leavesPlanet([{ p: 'p0', q: 0, r: 0 }])).toBe(false);
    expect(leavesPlanet([{ p: null, q: 9, r: 0 }, { p: null, q: 10, r: 0 }])).toBe(false); // all in space
  });
});
