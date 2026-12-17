/**
 * A paused piece stays EXACTLY where it is drawn (founder, 2026-12-16: a Bomber paused mid-flight
 * "took it all the way back to its starting position on the ground").
 *
 * The server (20261216210000, supabase/tests/pause_holds_position_test.sql) now holds a moving unit
 * at the very point it is drawn at: the held route's first step carries that point (`x`, `z` in its
 * own frame — the planet's local hex plane, or open space), on the cell the point lies in, with `a`
 * for a flyer off the ground, `h` for the share of its cruise it had climbed to, and `fl` for a
 * flight's (higher) cruise. These pin the board's half: a held unit is drawn at that point, at that
 * height, and a resumed one sets off from it — no snap to a cell's centre, no drop to the ground.
 */
import { describe, it, expect } from 'vitest';
import {
  cruiseLift,
  heldRoute,
  journeyDrawnAt,
  journeyKind,
  journeyOf,
  liftEnds,
  routeSpacing,
  type FlightStep,
} from './journey';
import { boardPieces, type BoardPieceRow } from './livePieces';
import { boardFrames, type DrawnCell } from '../lib/boardFrames';
import { unitLevel } from '../lib/attackLevels';
import { AIR_CRUISE_ALTITUDE, FLIGHT_ALTITUDE } from './pieceScale';
import type { Planet } from '../types';

const ids = ['p0', 'p1', 'p2', 'p3'];
const frames = boardFrames(ids.map((planet_id, slot) => ({ planet_id, slot, spin_direction: 'counterclockwise' })));
const planets = ids.map((planet_id, slot) => ({ planet_id, slot })) as unknown as Planet[];
const at = (planetId: string | null, q: number, r: number): DrawnCell => ({ planetId, q, r });

const unitRow = (over: Partial<BoardPieceRow>): BoardPieceRow => ({
  kind: 'unit',
  id: 45,
  nation: 'A',
  type_key: 'Bomber',
  planet_id: 'p1',
  q: -3,
  r: 1,
  layer: 0,
  ...over,
});

// The founder's Bomber's route, exactly as prod holds it.
const bomberRoute = [
  { c: 0, p: 'p1', q: -3, r: 1 },
  { a: true, c: 1, p: 'p1', q: -2, r: 1, w: true },
  { a: true, c: 2, p: 'p1', q: -1, r: 1, w: true },
  { a: true, c: 3, p: 'p1', q: 0, r: 0, w: true },
  { a: true, c: 4, p: 'p1', q: 1, r: 0, w: true },
  { c: 5, p: 'p1', q: 2, r: 0 },
] as FlightStep[];

// 0.75 of the way from (-3,1) to (-2,1), in Magister's own plane: where it is drawn 15% along.
const from = frames.hexXZ(-3, 1);
const to = frames.hexXZ(-2, 1);
const point = { x: from.x + (to.x - from.x) * 0.75, z: from.z + (to.z - from.z) * 0.75 };

// What pause_journey now leaves: held at the point, on (-2,1), mid-air, with 4.25 cells to go.
const heldBomber = unitRow({
  q: -2,
  r: 1,
  route: [
    { p: 'p1', q: -2, r: 1, x: point.x, z: point.z, c: 0.75, a: true },
    ...bomberRoute.slice(1),
  ] as FlightStep[],
  departed_interval: null,
  arrives_interval: null,
});

describe('pause holds a piece exactly where it is drawn', () => {
  it('the Bomber 15% along is drawn at the point the server now holds it at', () => {
    const moving = unitRow({ route: bomberRoute, departed_interval: 3691.875, arrives_interval: 3691.875 + 5 / 6 });
    const drawn = journeyDrawnAt(moving, at('p1', -3, 1), 3692, frames);
    const w = frames.planetToWorld('p1', point, 3692);
    expect(drawn.x).toBeCloseTo(w.x, 9);
    expect(drawn.z).toBeCloseTo(w.z, 9);
  });

  it('held, it is drawn at that exact point — not the centre of its cell — hovering at its cruise', () => {
    expect(journeyKind(heldBomber, 'p1')).toBe('held');
    const drawn = journeyDrawnAt(heldBomber, at('p1', -2, 1), 3692, frames);
    const w = frames.planetToWorld('p1', point, 3692);
    expect(drawn.x).toBeCloseTo(w.x, 9);
    expect(drawn.z).toBeCloseTo(w.z, 9);
    expect(drawn.cell).toEqual(at('p1', -2, 1));
    const [piece] = boardPieces([heldBomber], planets);
    expect(piece).toMatchObject({ planetId: 'p1', q: -2, r: 1, hover: AIR_CRUISE_ALTITUDE });
    expect(piece.point?.x).toBeCloseTo(point.x, 12);
    expect(piece.point?.z).toBeCloseTo(point.z, 12);
    expect(unitLevel({ domain: 'air', inOpenSpace: false, moving: false, heldRoute: heldRoute(heldBomber) })).toBe('air');
    expect(routeSpacing(heldRoute(heldBomber) ?? []).at(-1)).toBeCloseTo(4.25, 9);
  });

  it('resumed, it sets off from that point, already in the air', () => {
    const resumed = { ...heldBomber, departed_interval: 3692, arrives_interval: 3692 + 4.25 / 6 };
    const drawn = journeyDrawnAt(resumed, at('p1', -2, 1), 3692, frames);
    const w = frames.planetToWorld('p1', point, 3692);
    expect(drawn.x).toBeCloseTo(w.x, 9);
    expect(drawn.z).toBeCloseTo(w.z, 9);
    const journey = journeyOf(resumed, 'p1');
    expect(journey?.points?.[0]).toEqual(point);
    expect(journey?.fromLift).toBe(1);
  });

  it('a flyer paused while still climbing hovers part-way up, and climbs on from there', () => {
    const climbing = unitRow({
      q: -3,
      r: -3,
      route: [
        { p: 'p1', q: -3, r: -3, x: 0, z: 0, c: 0.18, a: true, h: 0.4 },
        { a: true, c: 1, p: 'p1', q: -2, r: -3 },
        { c: 3, p: 'p1', q: 0, r: -3 },
      ] as FlightStep[],
      departed_interval: null,
      arrives_interval: null,
    });
    const [piece] = boardPieces([climbing], planets);
    expect(piece.hover).toBeCloseTo(0.4 * AIR_CRUISE_ALTITUDE, 12);
    // Resumed: no drop and no jump — it starts at 0.4 of the cruise and climbs on.
    const ends = liftEnds(heldRoute(climbing) ?? []);
    expect(cruiseLift(0, 10, undefined, ends)).toBeCloseTo(4, 12);
    expect(cruiseLift(0.075, 10, undefined, ends)).toBeCloseTo(7, 12);
    expect(cruiseLift(0.5, 10, undefined, ends)).toBe(10);
  });

  it('a flight held over a planet keeps a flight cruise height (fl)', () => {
    const held = unitRow({
      type_key: 'Transport',
      planet_id: 'p1',
      q: -9,
      r: 2,
      route: [
        { p: 'p1', q: -9, r: 2, x: -20.1, z: 5.3, c: 18, a: true, fl: true },
        { c: 20, p: 'p1', q: 0, r: 0 },
      ] as FlightStep[],
      departed_interval: null,
      arrives_interval: null,
    });
    const [piece] = boardPieces([held], planets);
    expect(piece.hover).toBe(FLIGHT_ALTITUDE);
    expect(piece.point).toEqual({ x: -20.1, z: 5.3 });
  });

  it('a flight held in open space is drawn at its point there', () => {
    const held = unitRow({
      type_key: 'Transport',
      planet_id: null,
      q: 0,
      r: -14,
      route: [
        { p: null, q: 0, r: -14, x: 0.4, z: -37.2, c: 10, a: true, fl: true },
        { c: 20, p: 'p1', q: 0, r: -1 },
      ] as FlightStep[],
      departed_interval: null,
      arrives_interval: null,
    });
    const drawn = journeyDrawnAt(held, at(null, 0, -14), 3692, frames);
    expect(drawn.x).toBeCloseTo(0.4, 12);
    expect(drawn.z).toBeCloseTo(-37.2, 12);
    const [piece] = boardPieces([held], planets);
    expect(piece).toMatchObject({ planetId: null, q: 0, r: -14, hover: FLIGHT_ALTITUDE, point: { x: 0.4, z: -37.2 } });
  });

  it('what the old pause left (prod, 2026-12-16) is still drawn where it is: on its take-off cell', () => {
    const old = unitRow({ route: bomberRoute, departed_interval: null, arrives_interval: null });
    const [piece] = boardPieces([old], planets);
    expect(piece).toMatchObject({ q: -3, r: 1 });
    expect(piece.hover).toBeUndefined();
    expect(piece.point).toBeUndefined();
  });
});
