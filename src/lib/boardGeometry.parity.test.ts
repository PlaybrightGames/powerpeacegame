/**
 * boardGeometry.parity.test.ts — PARITY between the board's geometry and the server's copy of it
 * (migration 20261215210000_board_geometry, `MILITARY_GEOMETRY.md` §4).
 *
 * Why there are two copies: the founder ruled (2026-12-15, Q4) that a piece is hit "where it's
 * drawn at that moment". The board draws it (TypeScript); the server decides the hit (SQL). If the
 * two ever disagree about where a piece is, a player watches a missile land on a unit that the
 * server then says was somewhere else. This suite runs the same inputs through both and fails on
 * any difference: cells exactly, world positions and distances to 1e-9.
 *
 *   TS original                                     SQL                             group
 *   constants                                       board_cell_size … board_cell_span  G1
 *   Math.round / axialToWorld / worldToAxial        board_js_round / _hex_xz / _xz_hex G2
 *   spinAngleAt                                     board_spin_angle                G3
 *   planetCenter / boardFrames.cellXZ / isSpaceCell board_slot_center / _cell_xz /
 *                                                   _position_xz / _is_space_cell   G4
 *   boardFrames.xzCell / cellUnder                  board_xz_cell / board_cell_under G5
 *   flightCost / rangeCells / routeSpacing          board_flight_cells / _cells_apart /
 *                                                   journey_route_cost              G6
 *   journeyDrawnAt / routeSpacing / journeyKind     journey_drawn_at / _spacing / _kind G7–G9
 *   missilePlan / missileXZAt                       missile_plan / missile_xz_at    G10
 *   (none — an oracle on the client's flight path)  missile_intercept_solve         G11
 *   routeOffer's step costs `c` (C3)                journey_check_route accepts them C3
 *   directFlight's waypoints (C4)                   route_shape_refusal accepts them C4
 *   journeyStepsReached (where a re-route may start) journey_steps_reached          G12
 *   journeyDrawnAt with exact points / cruiseLift   journey_drawn_at (x/z steps) /
 *                                                   board_lift_fraction             G15
 *
 * It needs a local Postgres with the B1 functions (`supabase start` + migrations). It shells out to
 * `psql` (no new dependency) and SKIPS cleanly when they are not there, so the normal unit suite is
 * unaffected. Override the database with PARITY_DB_URL. Every round trip runs inside
 * `begin … rollback`: the planets it sets up (and the spin directions it tries) never persist.
 *
 * Random sweeps use a fixed-seed PRNG, so they cannot flake.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { boardFrames, type BoardFrames, type DrawnCell, type FramePlanet } from './boardFrames';
import { axialDistance, axialLine, axialToWorld, hexesInRange, worldToAxial, type PlanePoint } from './hex';
import { DEFAULT_GEOMETRY, planetCenter } from './boardGeometry';
import { DEFAULT_HEX_CELL_SIZE, hexRadiusCells, planetLayout } from './planetPresets';
import { INTERVALS_PER_CYCLE, spinAngleAt, type SpinDirection } from './rotation';
import { buildTravelGrid } from './travelGrid';
import { directFlight, flightCost, stepPosition, type RouteContext, type RoutePlanet } from './crossFrame';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { DEFAULT_TUNING } from './tuning';
import type { TerrainType } from './terrain';
import { missilePlan, rangeCells } from './combat';
import { unitLevel } from './attackLevels';
import {
  flightPosition,
  journeyDrawnAt,
  journeyKind,
  journeyStepsReached,
  cruiseLift,
  liftFrom,
  missileFlight,
  routeSpacing,
  SWEEP_GRACE_INTERVALS,
  type FlightStep,
  type MissileFlightFields,
} from '../board/journey';
import { routeOffer, type RouteOfferInput } from '../board/shipmentRouting';
import type { Planet } from '../types';

const DB_URL = process.env.PARITY_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

/**
 * Run SQL. `extra_float_digits = 3` first, always: without it a session may print a float8 to 15
 * significant digits, and the comparison would be against a rounded copy of the server's answer
 * rather than the answer itself (2.59807621135332 for a span that is 2.598076211353316).
 */
function psql(sql: string): string {
  return execFileSync('psql', [DB_URL, '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: `set extra_float_digits = 3;\n${sql}`,
    encoding: 'utf8',
    timeout: 120000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

// Is a local DB with the B1 functions reachable? If not, skip the whole suite.
let ready = false;
try {
  const out = psql(
    "select 'ok:' || count(*) from pg_proc where proname in ('board_cell_xz','journey_drawn_at','missile_intercept_solve');",
  );
  ready = out.includes('ok:3');
} catch {
  ready = false;
}

// ── Harness ──────────────────────────────────────────────────────────────────────────────────

/** mulberry32: a tiny seeded PRNG, so a sweep is the same sweep every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLANET_IDS = ['p0', 'p1', 'p2', 'p3'] as const;
type PlanetId = (typeof PLANET_IDS)[number];
type Dirs = Partial<Record<PlanetId, SpinDirection>>;

const lit = (s: string | null | undefined): string => (s == null ? 'null' : `'${s.replace(/'/g, "''")}'`);
const f8 = (n: number): string => `(${String(n)})::float8`;
const num = (n: number | null | undefined): string => (n == null ? 'null::numeric' : `(${String(n)})::numeric`);
const int = (n: number | null | undefined): string => (n == null ? 'null::integer' : `(${String(n)})::integer`);
const jsonb = (v: unknown): string => `${lit(JSON.stringify(v))}::jsonb`;

/** What one scenario's round trip answered: rows by key, and the TS frames for the same planets. */
interface Answer {
  rows: Map<string, string[]>;
  frames: BoardFrames;
  planets: FramePlanet[];
}

/**
 * Run `body` (statements each printing `key|v1|v2|…`) with the four planets set up as `dirs` says,
 * inside a transaction that is rolled back. The planets are READ BACK and the TS side is built from
 * what was read, so a dev database with other rows still compares like with like.
 */
function scenario(dirs: Dirs, body: string): Answer {
  const setup = [
    `insert into public.planets (planet_id, slot, name, is_frontier) values ${PLANET_IDS.map(
      (id, slot) => `(${lit(id)}, ${slot}, 'PARITY', false)`,
    ).join(', ')} on conflict do nothing;`,
    ...PLANET_IDS.map(
      (id) => `update public.planets set spin_direction = ${lit(dirs[id] ?? 'counterclockwise')} where planet_id = ${lit(id)};`,
    ),
    `select 'planet', planet_id, slot, spin_direction from public.planets order by slot;`,
  ].join('\n');
  const out = psql(`begin;\n${setup}\n${body}\nrollback;\n`);
  const rows = new Map<string, string[]>();
  const planets: FramePlanet[] = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const [key, ...rest] = line.split('|');
    if (key === 'planet') planets.push({ planet_id: rest[0], slot: Number(rest[1]), spin_direction: rest[2] });
    else rows.set(key, rest);
  }
  return { rows, frames: boardFrames(planets), planets };
}

/** A row the server answered, or a failure naming the key it lacks. */
function row(a: Answer, key: string): string[] {
  const r = a.rows.get(key);
  if (!r) throw new Error(`the server printed no row "${key}"`);
  return r;
}

const n = (s: string | undefined): number => Number(s);
const nOrNull = (s: string | undefined): number | null => (s === undefined || s === '' ? null : Number(s));
const sOrNull = (s: string | undefined): string | null => (s === undefined || s === '' ? null : s);

function close(got: number, want: number, tol = 1e-9, what = ''): void {
  if (!(Math.abs(got - want) <= tol)) {
    throw new Error(`${what}: server ${got} vs board ${want} (|Δ| ${Math.abs(got - want)} > ${tol})`);
  }
}

/** TS frames for the IMMUTABLE functions, which take a slot and a direction rather than a planet. */
function framesAll(dir: SpinDirection): BoardFrames {
  return boardFrames(PLANET_IDS.map((planet_id, slot) => ({ planet_id, slot, spin_direction: dir })));
}
const BY_DIR: Record<SpinDirection, BoardFrames> = {
  counterclockwise: framesAll('counterclockwise'),
  clockwise: framesAll('clockwise'),
};
const RING = hexRadiusCells();
const PLANET_CELLS = hexesInRange(RING);
const SPAN = DEFAULT_HEX_CELL_SIZE * Math.sqrt(3);

/** A random cell of a planet's disc. */
const planetCell = (rand: () => number) => PLANET_CELLS[Math.floor(rand() * PLANET_CELLS.length)];
/** A random cell of open space. */
function spaceCell(rand: () => number, frames: BoardFrames): { q: number; r: number } {
  for (;;) {
    const q = Math.floor(rand() * 67) - 33;
    const r = Math.floor(rand() * 91) - 45;
    if (frames.isSpaceCell(q, r)) return { q, r };
  }
}
/** A random board cell: on a random planet, or (sometimes) in open space. */
function boardCell(rand: () => number, frames: BoardFrames, spaceShare = 0.25): DrawnCell {
  if (rand() < spaceShare) return { planetId: null, ...spaceCell(rand, frames) };
  const c = planetCell(rand);
  return { planetId: PLANET_IDS[Math.floor(rand() * 4)], q: c.q, r: c.r };
}

/** crossFrame's context for the planets of an answer, every planet turned as it is at `t`. */
function routeContext(a: Answer, t: number): RouteContext {
  const planets: Record<string, RoutePlanet> = {};
  const layout = planetLayout();
  const disc: PlanetMap = loadPlanetMap({
    planetId: 'disc',
    tiles: PLANET_CELLS.map(({ q, r }) => ({ q, r, height: 0, layer: 0, type: 'plain' as TerrainType })),
  });
  for (const p of a.planets) planets[p.planet_id] = { map: disc, slot: p.slot, angle: a.frames.angleAt(p.planet_id, t)! };
  return {
    planets,
    planetLayout: layout,
    travelGrid: buildTravelGrid(DEFAULT_GEOMETRY, { orientation: 'flat', size: DEFAULT_HEX_CELL_SIZE, origin: { x: 0, z: 0 } }),
    geometry: DEFAULT_GEOMETRY,
  };
}

const MIXED: Dirs = { p0: 'clockwise', p1: 'counterclockwise', p2: 'clockwise', p3: 'counterclockwise' };

// ── The suite ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!ready)('board geometry: the board and the server agree (MILITARY_GEOMETRY.md §4)', () => {
  it('G1 — the constants', () => {
    const a = scenario(
      {},
      `select 'k', board_cell_size(), board_box_size(), board_planet_radius(), board_planet_ring(),
              board_intervals_per_cycle(), board_sweep_grace(), board_cell_span();`,
    );
    const [size, box, radius, ring, perCycle, grace, span] = row(a, 'k').map(Number);
    expect(size).toBe(DEFAULT_HEX_CELL_SIZE);
    expect(box).toBe(DEFAULT_GEOMETRY.boxSize);
    expect(radius).toBe(DEFAULT_GEOMETRY.planetRadius);
    expect(ring).toBe(hexRadiusCells());
    expect(perCycle).toBe(INTERVALS_PER_CYCLE);
    expect(grace).toBe(SWEEP_GRACE_INTERVALS);
    expect(span).toBe(planetLayout().size * Math.sqrt(3));
    expect(span).toBe(a.frames.cellSpan);
  });

  it('G2 — rounding, and hex ⇄ XZ', () => {
    const rand = mulberry32(2);
    const rounds = [2.5, -2.5, 0.49999999999999994, -0.5, 0.5, 1.5, -1.5, 0, 3.7, -3.7, 4503599627370495.5, -7.5];
    for (let i = 0; i < 200; i += 1) rounds.push((rand() - 0.5) * 200);
    for (let i = 0; i < 50; i += 1) rounds.push(Math.floor((rand() - 0.5) * 200) + 0.5);
    const hexes = Array.from({ length: 300 }, () => ({ q: Math.floor(rand() * 81) - 40, r: Math.floor(rand() * 101) - 50 }));
    const points = Array.from({ length: 600 }, () => ({ x: (rand() - 0.5) * 160, z: (rand() - 0.5) * 160 }));
    // The G2 anchors, including points ON cell edges, where only the operation order decides.
    points.push(
      { x: 0, z: -37.5 }, { x: 2.3, z: 1.2 }, { x: -10.1, z: 4.4 }, { x: 74.9, z: -74.9 }, { x: 10, z: 20 },
      { x: -37.5, z: -37.5 }, { x: 1.2, z: 0.3 }, { x: 0.75, z: 0.65 }, { x: -38.25, z: -22.083647797 },
    );
    const a = scenario(
      {},
      [
        ...rounds.map((v, i) => `select 'round:${i}', board_js_round(${f8(v)});`),
        `select 'hex:' || i, h.x, h.z from (values ${hexes.map((h, i) => `(${i}, ${h.q}, ${h.r})`).join(', ')}) v(i, q, r), lateral board_hex_xz(v.q, v.r) h;`,
        `select 'xz:' || i, c.q, c.r from (values ${points.map((p, i) => `(${i}, ${f8(p.x)}, ${f8(p.z)})`).join(', ')}) v(i, x, z), lateral board_xz_hex(v.x, v.z) c;`,
      ].join('\n'),
    );
    rounds.forEach((v, i) => expect(n(row(a, `round:${i}`)[0]) + 0, `round ${v}`).toBe(Math.round(v) + 0));
    const layout = { ...a.frames.layout, origin: { x: 0, z: 0 } };
    hexes.forEach((h, i) => {
      const [x, z] = row(a, `hex:${i}`).map(Number);
      const want = axialToWorld(h, layout);
      close(x, want.x, 1e-9, `hex ${h.q},${h.r} x`);
      close(z, want.z, 1e-9, `hex ${h.q},${h.r} z`);
    });
    points.forEach((p, i) => {
      const [q, r] = row(a, `xz:${i}`).map(Number);
      expect({ q, r }, `xz ${p.x},${p.z}`).toEqual(worldToAxial(p, layout));
    });
  });

  it('G3 — the spin angle', () => {
    const rand = mulberry32(3);
    const cases: { dir: SpinDirection | null; t: number }[] = [
      { dir: 'counterclockwise', t: 2.5 }, { dir: 'clockwise', t: 2.5 }, { dir: 'clockwise', t: 7.3 },
      { dir: 'counterclockwise', t: 10 }, { dir: 'counterclockwise', t: 3692.25 }, { dir: 'clockwise', t: 12.75 },
      { dir: null, t: 2.5 },
    ];
    for (let i = 0; i < 300; i += 1) cases.push({ dir: rand() < 0.5 ? 'clockwise' : 'counterclockwise', t: rand() * 4000 });
    const a = scenario({}, cases.map((c, i) => `select 'a:${i}', board_spin_angle(${lit(c.dir)}, ${f8(c.t)});`).join('\n'));
    cases.forEach((c, i) => {
      const got = n(row(a, `a:${i}`)[0]);
      const want = spinAngleAt(c.t, c.dir ?? 'counterclockwise');
      close(got, want, 1e-12 * Math.max(1, Math.abs(want)), `angle ${c.dir} ${c.t}`);
    });
  });

  it('G4 — cell → world, the open-space grid, and the round trip back (1000 random cells)', () => {
    const rand = mulberry32(4);
    const cells = Array.from({ length: 1000 }, () => {
      const c = planetCell(rand);
      return { slot: Math.floor(rand() * 4), dir: (rand() < 0.5 ? 'clockwise' : 'counterclockwise') as SpinDirection, ...c, t: rand() * 4000 };
    });
    const spaces = Array.from({ length: 200 }, () => ({ ...spaceCell(rand, BY_DIR.counterclockwise) }));
    const positions = Array.from({ length: 300 }, () => ({ ...boardCell(rand, BY_DIR.counterclockwise, 0.3), t: rand() * 4000 }));
    const a = scenario(
      MIXED,
      [
        `select 'center:' || s, c.x, c.z from generate_series(0, 3) s, lateral board_slot_center(s) c;`,
        `select 'cell:' || i, w.x, w.z, b.q, b.r
           from (values ${cells.map((c, i) => `(${i}, ${c.slot}, ${lit(c.dir)}, ${c.q}, ${c.r}, ${f8(c.t)})`).join(', ')}) v(i, slot, dir, q, r, t),
                lateral board_cell_xz(v.slot, v.dir, v.q, v.r, v.t) w,
                lateral board_xz_cell(v.slot, v.dir, w.x, w.z, v.t) b;`,
        `select 'space:' || i, w.x, w.z from (values ${spaces.map((c, i) => `(${i}, ${c.q}, ${c.r})`).join(', ')}) v(i, q, r),
                lateral board_cell_xz(null, null, v.q, v.r, 0) w;`,
        `select 'pos:' || i, w.x, w.z from (values ${positions
          .map((c, i) => `(${i}, ${lit(c.planetId)}, ${c.q}, ${c.r}, ${f8(c.t)})`)
          .join(', ')}) v(i, p, q, r, t), lateral board_position_xz(v.p, v.q, v.r, v.t) w;`,
        `select 'spacecells', count(*), coalesce(string_agg(q || ',' || r, ';' order by q, r), '')
           from generate_series(-55, 55) q, generate_series(-70, 70) r where board_is_space_cell(q, r);`,
        `select 'planetcells', count(*) from generate_series(-20, 20) q, generate_series(-20, 20) r where board_is_planet_cell(q, r);`,
      ].join('\n'),
    );
    for (let s = 0; s < 4; s += 1) {
      const [x, z] = row(a, `center:${s}`).map(Number);
      expect({ x, z }).toEqual(planetCenter(s, DEFAULT_GEOMETRY));
    }
    cells.forEach((c, i) => {
      const [x, z, q, r] = row(a, `cell:${i}`).map(Number);
      const want = BY_DIR[c.dir].cellXZ(PLANET_IDS[c.slot], c.q, c.r, c.t);
      close(x, want.x, 1e-9, `cell ${i} x`);
      close(z, want.z, 1e-9, `cell ${i} z`);
      expect({ q, r }, `cell ${i} round trip`).toEqual({ q: c.q, r: c.r });
      expect(BY_DIR[c.dir].xzCell(PLANET_IDS[c.slot], { x, z }, c.t)).toEqual({ q: c.q, r: c.r });
    });
    spaces.forEach((c, i) => {
      const [x, z] = row(a, `space:${i}`).map(Number);
      const want = a.frames.cellXZ(null, c.q, c.r, 0);
      close(x, want.x, 1e-9, `space ${i} x`);
      close(z, want.z, 1e-9, `space ${i} z`);
    });
    positions.forEach((c, i) => {
      const [x, z] = row(a, `pos:${i}`).map(Number);
      const want = a.frames.cellXZ(c.planetId, c.q, c.r, c.t);
      close(x, want.x, 1e-9, `position ${i} x`);
      close(z, want.z, 1e-9, `position ${i} z`);
    });
    const [count, list] = row(a, 'spacecells');
    const mine: string[] = [];
    for (let q = -55; q <= 55; q += 1) for (let r = -70; r <= 70; r += 1) if (a.frames.isSpaceCell(q, r)) mine.push(`${q},${r}`);
    expect(Number(count)).toBe(4413);
    expect(list.split(';')).toEqual(mine);
    expect(Number(row(a, 'planetcells')[0])).toBe(PLANET_CELLS.length);
  });

  it('G5 — the cell under a point (3000 random points, every frame, both directions)', () => {
    const rand = mulberry32(5);
    const points = Array.from({ length: 3000 }, () => ({ x: (rand() - 0.5) * 160, z: (rand() - 0.5) * 160, t: rand() * 4000 }));
    points.push(
      { x: -30, z: -40, t: 2.5 }, { x: -37.5, z: -12.6, t: 2.5 }, { x: -37.5, z: -12.4, t: 2.5 }, { x: -11, z: -37.5, t: 2.5 },
      { x: 0, z: 0, t: 2.5 }, { x: 74, z: 74, t: 2.5 }, { x: 80, z: 0, t: 2.5 },
    );
    const a = scenario(
      MIXED,
      `select 'u:' || i, c.planet_id, c.q, c.r
         from (values ${points.map((p, i) => `(${i}, ${f8(p.x)}, ${f8(p.z)}, ${f8(p.t)})`).join(', ')}) v(i, x, z, t),
              lateral board_cell_under(v.x, v.z, v.t) c;`,
    );
    let planets = 0;
    let space = 0;
    let none = 0;
    points.forEach((p, i) => {
      const [pid, q, r] = row(a, `u:${i}`);
      const got = q === '' ? null : { planetId: sOrNull(pid), q: Number(q), r: Number(r) };
      const want = a.frames.cellUnder(p, p.t);
      expect(got, `point ${p.x},${p.z} at ${p.t}`).toEqual(want);
      if (!want) none += 1;
      else if (want.planetId) planets += 1;
      else space += 1;
    });
    // The sweep really did land in every kind of place.
    expect(planets).toBeGreaterThan(300);
    expect(space).toBeGreaterThan(300);
    expect(none).toBeGreaterThan(30);
  });

  it('G6 — distances in cells, and what a journey costs', () => {
    const rand = mulberry32(6);
    const pairs = Array.from({ length: 500 }, () => ({
      a: boardCell(rand, BY_DIR.counterclockwise, 0.3),
      b: boardCell(rand, BY_DIR.counterclockwise, 0.3),
      t: rand() * 4000,
    }));
    // A few fixed pairs: the same cell (raw 0, flight 1) and neighbours.
    pairs.push(
      { a: { planetId: 'p0', q: 4, r: -2 }, b: { planetId: 'p0', q: 4, r: -2 }, t: 1.7 },
      { a: { planetId: 'p0', q: 4, r: -2 }, b: { planetId: 'p0', q: 5, r: -2 }, t: 1.7 },
      { a: { planetId: null, q: 0, r: 0 }, b: { planetId: null, q: 1, r: 0 }, t: 0 },
    );
    const localRoutes = Array.from({ length: 60 }, (_, k) => randomLocalRoute(rand, k % 3 === 0));
    const flights = Array.from({ length: 60 }, () => randomFlight(rand, BY_DIR.counterclockwise));
    const a = scenario(
      MIXED,
      [
        `select 'pair:' || i, board_flight_cells(pa.x, pa.z, pb.x, pb.z), board_cells_apart(v.ap, v.aq, v.ar, v.bp, v.bq, v.br, v.t)
           from (values ${pairs
             .map((p, i) => `(${i}, ${lit(p.a.planetId)}, ${p.a.q}, ${p.a.r}, ${lit(p.b.planetId)}, ${p.b.q}, ${p.b.r}, ${f8(p.t)})`)
             .join(', ')}) v(i, ap, aq, ar, bp, bq, br, t),
                lateral board_position_xz(v.ap, v.aq, v.ar, v.t) pa,
                lateral board_position_xz(v.bp, v.bq, v.br, v.t) pb;`,
        ...localRoutes.map((r, i) => `select 'local:${i}', journey_route_cost(${jsonb(r.steps)}, ${lit(r.planet)}, 0);`),
        ...flights.map((f, i) => `select 'flight:${i}', journey_route_cost(${jsonb(f.steps)}, ${lit(f.committed.planetId)}, ${f8(f.t)});`),
      ].join('\n'),
    );
    pairs.forEach((p, i) => {
      const [flight, apart] = row(a, `pair:${i}`).map(Number);
      const ctx = routeContext(a, p.t);
      const from = stepPosition({ p: p.a.planetId, q: p.a.q, r: p.a.r });
      const to = stepPosition({ p: p.b.planetId, q: p.b.q, r: p.b.r });
      close(flight, flightCost(from, to, ctx), 1e-9, `flight cells ${i}`);
      close(apart, rangeCells(a.frames.cellXZ(p.a.planetId, p.a.q, p.a.r, p.t), a.frames.cellXZ(p.b.planetId, p.b.q, p.b.r, p.t)), 1e-9, `cells apart ${i}`);
    });
    localRoutes.forEach((r, i) => close(n(row(a, `local:${i}`)[0]), routeSpacing(r.steps).at(-1)!, 1e-9, `local route cost ${i}`));
    flights.forEach((f, i) => {
      const ctx = routeContext(a, f.t);
      const want = flightCost(stepPosition(f.steps[0]), stepPosition(f.steps[f.steps.length - 1]), ctx);
      close(n(row(a, `flight:${i}`)[0]), want, 1e-9, `flight route cost ${i}`);
    });
  });

  it('G7–G9 — where a unit is drawn, at any moment of any journey (the anchors, 300 local, 200 flights)', () => {
    const rand = mulberry32(7);
    const cases: DrawCase[] = [...ANCHOR_DRAWS];
    for (let i = 0; i < 300; i += 1) {
      const r = randomLocalRoute(rand, i % 4 === 0);
      const dep = Math.round(rand() * 4000 * 4) / 4;
      const arr = dep + 0.1 + rand() * 4;
      const committed: DrawnCell = rand() < 0.85
        ? { planetId: r.planet, q: r.steps[0].q, r: r.steps[0].r }
        : { planetId: r.planet, q: r.steps[Math.floor(rand() * r.steps.length)].q, r: r.steps[Math.floor(rand() * r.steps.length)].r };
      for (let k = 0; k < 2; k += 1) {
        cases.push({ route: r.steps, dep, arr, committed, t: dep - 0.2 + rand() * (arr - dep + 1.4) });
      }
    }
    for (let i = 0; i < 100; i += 1) {
      const f = randomFlight(rand, BY_DIR.counterclockwise);
      cases.push({ route: f.steps, dep: f.dep, arr: f.arr, committed: f.committed, t: f.t });
      cases.push({ route: f.steps, dep: f.dep, arr: f.arr, committed: f.committed, t: f.arr + rand() * 1.5 });
    }
    // Held and standing units, and malformed routes: drawn on the committed cell.
    cases.push(
      { route: [{ p: 'p0', q: 1, r: 0 }, { p: 'p0', q: 2, r: 0 }], dep: null, arr: null, committed: { planetId: 'p0', q: 1, r: 0 }, t: 5 },
      { route: null, dep: null, arr: null, committed: { planetId: 'p2', q: 3, r: 5 }, t: 3692.25 },
      { route: null, dep: null, arr: null, committed: { planetId: null, q: 10, r: -5 }, t: 9 },
      { route: [{ p: 'p0', q: 1.5, r: 0 }, { p: 'p0', q: 2, r: 0 }], dep: 1, arr: 2, committed: { planetId: 'p0', q: 1, r: 0 }, t: 1.5 },
      { route: [{ p: 'p0', q: 1, r: 0 }], dep: 1, arr: 2, committed: { planetId: 'p0', q: 1, r: 0 }, t: 1.5 },
      { route: [{ p: 'p0', q: 1, r: 0 }, { p: 'p0', q: 2, r: 0 }], dep: 1, arr: null, committed: { planetId: 'p0', q: 1, r: 0 }, t: 1.5 },
    );
    const a = scenario(
      {},
      [
        `select 'd:' || i, (d).kind, (d).moving, (d).progress, (d).route_index, (d).x, (d).z, (d).cell_planet_id, (d).cell_q, (d).cell_r
           from (values ${cases
             .map((c, i) => `(${i}, ${lit(c.committed.planetId)}, ${c.committed.q}, ${c.committed.r}, ${c.route ? jsonb(c.route) : 'null::jsonb'}, ${num(c.dep)}, ${num(c.arr)}, ${f8(c.t)})`)
             .join(',\n')}) v(i, p, q, r, route, dep, arr, t),
                lateral (select journey_drawn_at(v.p, v.q, v.r, v.route, v.dep, v.arr, v.t) as d) s;`,
        `select 'k:' || i, journey_kind(v.route, v.p, v.dep, v.arr), coalesce(array_to_string(journey_spacing(v.route), ','), '')
           from (values ${cases
             .map((c, i) => `(${i}, ${lit(c.committed.planetId)}, ${c.route ? jsonb(c.route) : 'null::jsonb'}, ${num(c.dep)}, ${num(c.arr)})`)
             .join(',\n')}) v(i, p, route, dep, arr);`,
      ].join('\n'),
    );
    const kinds = new Map<string, number>();
    cases.forEach((c, i) => {
      const r = row(a, `d:${i}`);
      const jsRow = { route: c.route, departed_interval: c.dep, arrives_interval: c.arr };
      const want = journeyDrawnAt(jsRow, c.committed, c.t, a.frames);
      const what = `case ${i} (${c.label ?? want.kind} t=${c.t})`;
      expect(r[0], `${what} kind`).toBe(want.kind);
      expect(r[1] === 't', `${what} moving`).toBe(want.moving);
      const progress = nOrNull(r[2]);
      if (want.progress === null) expect(progress, `${what} progress`).toBeNull();
      else close(progress!, want.progress, 1e-9, `${what} progress`);
      expect(nOrNull(r[3]), `${what} route index`).toBe(want.routeIndex);
      close(n(r[4]), want.x, 1e-9, `${what} x`);
      close(n(r[5]), want.z, 1e-9, `${what} z`);
      const cell = r[7] === '' ? null : { planetId: sOrNull(r[6]), q: Number(r[7]), r: Number(r[8]) };
      expect(cell, `${what} cell`).toEqual(want.cell);
      kinds.set(want.kind, (kinds.get(want.kind) ?? 0) + 1);

      const [kind, spacing] = row(a, `k:${i}`);
      expect(kind, `${what} journey_kind`).toBe(journeyKind(jsRow, c.committed.planetId));
      if (Array.isArray(c.route) && c.route.length > 0 && kind !== 'none') {
        expect(spacing.split(',').map(Number), `${what} spacing`).toEqual(routeSpacing(c.route));
      }
    });
    expect(kinds.get('local')).toBeGreaterThan(500);
    expect(kinds.get('flight')).toBeGreaterThan(150);
    expect(kinds.get('held')).toBeGreaterThan(0);
    expect(kinds.get('none')).toBeGreaterThan(0);
  });

  it('G10 — a missile’s plan and its flight', () => {
    const rand = mulberry32(10);
    const shots = Array.from({ length: 200 }, () => {
      const from = boardCell(rand, BY_DIR.counterclockwise, 0.3);
      const target = boardCell(rand, BY_DIR.counterclockwise, 0.3);
      const dir: SpinDirection = rand() < 0.5 ? 'clockwise' : 'counterclockwise';
      return { from, target, dir, t: rand() * 4000, speed: [6, 10, 4][Math.floor(rand() * 3)] };
    });
    shots.push({ from: { planetId: 'p0', q: 8, r: 0 }, target: { planetId: 'p1', q: -8, r: 0 }, dir: 'counterclockwise', t: 3692, speed: 6 });
    shots.push({ from: { planetId: 'p0', q: 8, r: 0 }, target: { planetId: null, q: 0, r: -19 }, dir: 'counterclockwise', t: 3692, speed: 6 });
    const launch = (s: (typeof shots)[number]) => BY_DIR.counterclockwise.cellXZ(s.from.planetId, s.from.q, s.from.r, s.t);
    const slotOf = (p: string | null) => (p === null ? null : PLANET_IDS.indexOf(p as PlanetId));
    const samples = shots.map((_, i) => ({ f: [0, 0.25, 0.5, 0.75, 1, -0.1, 1.3][i % 7] }));
    const a = scenario(
      {},
      `select 'm:' || i, m.range_cells, m.cost_cells, m.impact_interval, x.x, x.z
         from (values ${shots
           .map((s, i) => {
             const A = launch(s);
             return `(${i}, ${f8(A.x)}, ${f8(A.z)}, ${int(slotOf(s.target.planetId))}, ${lit(s.target.planetId === null ? null : s.dir)}, ${s.target.q}, ${s.target.r}, ${f8(s.t)}, ${f8(s.speed)}, ${f8(samples[i].f)})`;
           })
           .join(',\n')}) v(i, fx, fz, slot, dir, q, r, t, speed, f),
              lateral missile_plan(v.fx, v.fz, v.slot, v.dir, v.q, v.r, v.t, v.speed) m,
              lateral missile_xz_at(v.fx, v.fz, v.t, m.impact_interval, v.slot, v.dir, v.q, v.r,
                                    v.t + v.f * (m.impact_interval - v.t)) x;`,
    );
    shots.forEach((s, i) => {
      const [range, cost, impact, x, z] = row(a, `m:${i}`).map(Number);
      const frames = BY_DIR[s.dir];
      const A = launch(s);
      const plan = missilePlan(A, frames.cellXZ(s.target.planetId, s.target.q, s.target.r, s.t), s.t, s.speed)!;
      close(range, plan.rangeCells, 1e-9, `shot ${i} range`);
      close(cost, plan.costCells, 1e-9, `shot ${i} cost`);
      close(impact, plan.impactInterval, 1e-9 * Math.max(1, impact), `shot ${i} impact`);
      // The flight at the sample time, drawn as the board draws it (the fixed launch point).
      const strike: MissileFlightFields = {
        kind: 'strike', from_x: A.x, from_z: A.z, launched_interval: s.t, impact_interval: impact,
        planet_id: s.target.planetId, q: s.target.q, r: s.target.r,
      };
      const at = s.t + samples[i].f * (impact - s.t);
      const p = missilePosition(strike, at, frames);
      close(x, p.x, 1e-9, `shot ${i} x`);
      close(z, p.z, 1e-9, `shot ${i} z`);
    });
    // The anchors, so a change that moved BOTH sides the same way is still caught.
    const tv7 = row(a, `m:${shots.length - 2}`).map(Number);
    close(tv7[0], 28.673409914, 1e-8, 'TV7c range');
    close(tv7[2], 3696.778901652, 1e-8, 'TV7c impact');
    const space = row(a, `m:${shots.length - 1}`).map(Number);
    close(space[0], 14.429976662, 1e-8, 'space target range');
    close(space[2], 3694.40499611, 1e-8, 'space target impact');
  });

  it('G11 — interception: the golden cases, held to the board’s own drawing of the missile', () => {
    const cases = INTERCEPTS.map((c) => ({ ...c, H: c.H() }));
    const a = scenario(
      {},
      `select 'i:' || i, s.ok, s.reason, s.meet_t, s.meet_x, s.meet_z, s.start_cells, s.missile_cells, s.interceptor_cells
         from (values ${cases
           .map((c, i) => `(${i}, ${f8(c.from.x)}, ${f8(c.from.z)}, ${f8(c.tL)}, ${f8(c.tI)}, ${int(c.slot)}, ${lit(c.dir)}, ${c.q}, ${c.r}, ${f8(c.H.x)}, ${f8(c.H.z)}, ${f8(c.t0)}, ${f8(c.s)}, ${f8(c.R)})`)
           .join(',\n')}) v(i, fx, fz, tl, ti, slot, dir, q, r, hx, hz, t0, s, rr),
              lateral missile_intercept_solve(v.fx, v.fz, v.tl, v.ti, v.slot, v.dir, v.q, v.r, v.hx, v.hz, v.t0, v.s, v.rr) s;`,
    );
    cases.forEach((c, i) => {
      const r = row(a, `i:${i}`);
      const got = {
        ok: r[0] === 't', reason: sOrNull(r[1]), meetT: nOrNull(r[2]), meetX: nOrNull(r[3]), meetZ: nOrNull(r[4]),
        start: nOrNull(r[5]), N: nOrNull(r[6]), M: nOrNull(r[7]),
      };
      const what = c.name;
      expect(got.ok, `${what} ok`).toBe(c.want.ok);
      expect(got.reason, `${what} reason`).toBe(c.want.reason ?? null);
      // 1. The golden values.
      if (c.want.meetT !== undefined) close(got.meetT!, c.want.meetT, 1e-8, `${what} t*`);
      if (c.want.meetX !== undefined) close(got.meetX!, c.want.meetX, 1e-8, `${what} meet x`);
      if (c.want.meetZ !== undefined) close(got.meetZ!, c.want.meetZ, 1e-8, `${what} meet z`);
      if (c.want.start !== undefined) close(got.start!, c.want.start, 1e-8, `${what} start`);
      if (c.want.N !== undefined) close(got.N!, c.want.N, 1e-8, `${what} N`);
      if (c.want.M !== undefined) close(got.M!, c.want.M, 1e-8, `${what} M`);

      // 2. The oracle: the missile as the BOARD draws it, and the interceptor flying straight at s_i.
      const frames = c.dir === 'clockwise' ? BY_DIR.clockwise : BY_DIR.counterclockwise;
      const strike: MissileFlightFields = {
        kind: 'strike', from_x: c.from.x, from_z: c.from.z, launched_interval: c.tL, impact_interval: c.tI,
        planet_id: c.slot === null ? null : PLANET_IDS[c.slot], q: c.q, r: c.r,
      };
      const h = (t: number) => {
        const p = missilePosition(strike, t, frames);
        return Math.hypot(p.x - c.H.x, p.z - c.H.z) / SPAN - c.s * (t - c.t0);
      };
      if (got.ok) {
        const tStar = got.meetT!;
        expect(Math.abs(h(tStar)), `${what} |h(t*)|`).toBeLessThanOrEqual(1e-6);
        expect(tStar, `${what} t* ≤ tI`).toBeLessThanOrEqual(c.tI);
        if (tStar > c.t0) {
          for (let k = 1; k <= 256; k += 1) {
            const tk = k === 256 ? c.tI : c.t0 + ((c.tI - c.t0) * k) / 256;
            if (tk >= tStar - 1e-9) break;
            expect(h(tk), `${what} h > 0 before t* (sample ${k})`).toBeGreaterThan(0);
          }
        }
        // The meeting point is where the board draws the missile at t*.
        const meet = missilePosition(strike, tStar, frames);
        close(got.meetX!, meet.x, 1e-9, `${what} meet x vs board`);
        close(got.meetZ!, meet.z, 1e-9, `${what} meet z vs board`);
        // 3. Closed form vs scan: the open-space branch must find what a scan of the same h finds.
        if (c.slot === null && tStar > c.t0) close(scanSolve(h, c.t0, c.tI)!, tStar, 1e-6, `${what} closed form vs scan`);
      } else if (got.reason === 'too_slow') {
        expect(h(c.tI), `${what} h(tI) > 0`).toBeGreaterThan(0);
        expect(got.M!, `${what} M > N`).toBeGreaterThan(got.N!);
        if (c.slot === null) expect(scanSolve(h, c.t0, c.tI), `${what} the scan finds no meeting either`).toBeNull();
      }
    });
  });

  it('C3 — every route the board builds passes the server’s route check', () => {
    const mixed: PlanetMap = loadPlanetMap({
      planetId: 'p0',
      tiles: PLANET_CELLS.map(({ q, r }) => ({
        q, r, height: 0, layer: Math.abs(q) % 3 === 0 ? 1 : 0, type: ((q + r) % 4 === 0 ? 'forest' : q % 5 === 0 ? 'hill' : 'plain') as TerrainType,
      })),
    });
    const planets = PLANET_IDS.map((planet_id, slot) => ({ planet_id, slot })) as unknown as Planet[];
    const base = {
      nationId: 'A', planets, tuning: DEFAULT_TUNING, speed: 6, intervalMs: 60000,
      shipment: { shipmentId: 1, phase: 'held' } as unknown as RouteOfferInput['shipment'],
    };
    const layout = planetLayout();
    const travelGrid = buildTravelGrid(DEFAULT_GEOMETRY, { orientation: 'flat', size: DEFAULT_HEX_CELL_SIZE, origin: { x: 0, z: 0 } });
    const cross = {
      canLeavePlanet: true,
      ctx: {
        planets: Object.fromEntries(PLANET_IDS.map((id, slot) => [id, { map: mixed, slot, angle: 0.3 * slot }])),
        planetLayout: layout,
        travelGrid,
        geometry: DEFAULT_GEOMETRY,
      },
    };
    const built: { steps: FlightStep[]; planet: string | null; domain: string }[] = [];
    const goals = [{ q: 6, r: -2 }, { q: -4, r: 7 }, { q: 9, r: 0 }, { q: 0, r: -9 }];
    for (const goal of goals) {
      for (const domain of ['surface', 'air'] as const) {
        const offer = routeOffer({
          ...base, slot: 0, map: mixed, domain, origin: { planetId: 'p0', q: -5, r: 1 }, q: goal.q, r: goal.r, count: 3,
        } as RouteOfferInput);
        if (offer.ok) for (const c of offer.choices) built.push({ steps: c.steps!, planet: 'p0', domain });
      }
      const flight = routeOffer({
        ...base, slot: 3, map: mixed, domain: 'air', origin: { planetId: 'p0', q: -5, r: 1 }, q: goal.q, r: goal.r, cross,
      } as RouteOfferInput);
      if (flight.ok) for (const c of flight.choices) built.push({ steps: c.steps!, planet: 'p0', domain: 'air' });
    }
    expect(built.length).toBeGreaterThan(goals.length * 3);
    const a = scenario({}, built.map((b, i) => `select 'c:${i}', coalesce(journey_check_route(${jsonb(b.steps)}, ${lit(b.planet)}, ${lit(b.domain)}), 'ok');`).join('\n'));
    built.forEach((b, i) => expect(row(a, `c:${i}`)[0], `route ${i} (${b.domain})`).toBe('ok'));
  });

  // Review 2026-12-15, F2: the server now checks a flight's MIDDLE waypoints lie along its straight
  // line, in order (route_shape_refusal). Every flight the board draws must pass, at the moment it
  // is drawn — the planets turn, so the same cells make a different line an interval later.
  it('C4 — every flight the board draws passes the server’s straight-line check (200 random flights)', () => {
    const rand = mulberry32(44);
    const setup = scenario(MIXED, '');
    const flights: { steps: FlightStep[]; planet: string | null; t: number }[] = [];
    while (flights.length < 200) {
      const t = 3600 + rand() * 40;
      const from = boardCell(rand, setup.frames, 0.25);
      const to = boardCell(rand, setup.frames, 0.25);
      if (from.planetId === to.planetId && (from.planetId !== null || (from.q === to.q && from.r === to.r))) continue;
      const route = directFlight(stepPosition({ p: from.planetId, q: from.q, r: from.r }), stepPosition({ p: to.planetId, q: to.q, r: to.r }), routeContext(setup, t));
      if (!route) continue;
      const steps = route.path.map((pos) => (pos.frame === 'planet' ? { p: pos.planetId, q: pos.q, r: pos.r } : { p: null, q: pos.q, r: pos.r }));
      flights.push({ steps, planet: from.planetId, t });
    }
    expect(flights.filter((f) => f.steps.length > 2).length).toBeGreaterThan(150);
    const a = scenario(MIXED, flights.map((f, i) => `select 'c:${i}', coalesce(route_shape_refusal(${jsonb(f.steps)}, ${lit(f.planet)}, ${f8(f.t)}), 'ok');`).join('\n'));
    flights.forEach((f, i) => expect(row(a, `c:${i}`)[0], `flight ${i} at t=${f.t}`).toBe('ok'));
    // And the check bites: the same waypoints out of order are refused.
    const longest = flights.reduce((x, y) => (y.steps.length > x.steps.length ? y : x));
    const swapped = [longest.steps[0], ...longest.steps.slice(1, -1).reverse(), longest.steps[longest.steps.length - 1]];
    const b = scenario(MIXED, `select 'x', coalesce(route_shape_refusal(${jsonb(swapped)}, ${lit(longest.planet)}, ${f8(longest.t)}), 'ok');`);
    expect(row(b, 'x')[0]).toMatch(/follow each other/);
  });

  // Review 2026-12-15, F1/F11: a re-route or a pause may begin only from a step the unit has really
  // reached. The board offers the steps `journeyStepsReached` returns; the server accepts the ones
  // `journey_steps_reached` returns. They must be the same list, or the board offers a start the
  // server refuses (or hides one it would take).
  it('G12 — the steps a moving unit has reached (300 local, 200 random flights, 300 drawn flights)', () => {
    const rand = mulberry32(12);
    const cases: DrawCase[] = [];
    for (let i = 0; i < 150; i += 1) {
      const r = randomLocalRoute(rand, i % 4 === 0);
      const dep = Math.round(rand() * 4000 * 4) / 4;
      const arr = dep + 0.1 + rand() * 4;
      const committed: DrawnCell = { planetId: r.planet, q: r.steps[0].q, r: r.steps[0].r };
      for (let k = 0; k < 2; k += 1) cases.push({ route: r.steps, dep, arr, committed, t: dep + rand() * (arr - dep) });
    }
    for (let i = 0; i < 100; i += 1) {
      const f = randomFlight(rand, BY_DIR.counterclockwise);
      for (let k = 0; k < 2; k += 1) cases.push({ route: f.steps, dep: f.dep, arr: f.arr, committed: f.committed, t: f.dep + rand() * (f.arr - f.dep) });
    }
    // Flights as the board draws them — a waypoint every cell or so — so the 4-cell window bites.
    const setup = scenario(MIXED, '');
    for (let i = 0; i < 100; ) {
      const dep = 3600 + Math.round(rand() * 40 * 8) / 8;
      const from = boardCell(rand, setup.frames, 0.25);
      const to = boardCell(rand, setup.frames, 0.25);
      if (from.planetId === to.planetId && (from.planetId !== null || (from.q === to.q && from.r === to.r))) continue;
      const route = directFlight(stepPosition({ p: from.planetId, q: from.q, r: from.r }), stepPosition({ p: to.planetId, q: to.q, r: to.r }), routeContext(setup, dep));
      if (!route || route.path.length < 6) continue;
      const steps: FlightStep[] = route.path.map((pos, j) => ({
        ...(pos.frame === 'planet' ? { p: pos.planetId, q: pos.q, r: pos.r } : { p: null, q: pos.q, r: pos.r }),
        c: route.cost * route.at[j],
      }));
      const arr = dep + route.cost / 6;
      for (let k = 0; k < 3; k += 1) cases.push({ route: steps, dep, arr, committed: from, t: dep + rand() * (arr - dep) });
      i += 1;
    }
    const a = scenario(
      MIXED,
      `select 'r:' || i, coalesce(array_to_string(journey_steps_reached(v.p, v.q, v.r, v.route, v.dep, v.arr, v.t), ','), 'null')
         from (values ${cases
           .map((c, i) => `(${i}, ${lit(c.committed.planetId)}, ${c.committed.q}, ${c.committed.r}, ${jsonb(c.route)}, ${num(c.dep)}, ${num(c.arr)}, ${f8(c.t)})`)
           .join(',\n')}) v(i, p, q, r, route, dep, arr, t);`,
    );
    const sizes = new Map<string, number>();
    cases.forEach((c, i) => {
      const want = journeyStepsReached({ route: c.route, departed_interval: c.dep, arrives_interval: c.arr }, c.committed, c.t, a.frames);
      const got = row(a, `r:${i}`)[0];
      expect(got === 'null' ? null : got.split(',').map(Number), `case ${i} t=${c.t}`).toEqual(want);
      const kind = journeyKind({ route: c.route, departed_interval: c.dep, arrives_interval: c.arr }, c.committed.planetId);
      sizes.set(`${kind}:${want?.length ?? 0}`, (sizes.get(`${kind}:${want?.length ?? 0}`) ?? 0) + 1);
    });
    // Both shapes of answer are exercised: the start alone, and a pair (local); one or more (flight).
    expect(sizes.get('local:1')).toBeGreaterThan(0);
    expect(sizes.get('local:2')).toBeGreaterThan(0);
    expect([...sizes.keys()].some((k) => k.startsWith('flight:') && Number(k.slice(7)) > 2)).toBe(true);
  });
});

// ── G13: line of sight's hex line (20261216105000_line_of_sight, R3-5) ─────────────────────────
// `board_hex_line` must walk the very cells `axialLine` walks — the cells line of sight checks for a
// building or high ground — or a player is told "Blocked" by a cell the server never looks at. The
// tie-breaking (cube lerp, the 1e-6 / 2e-6 nudge, JS rounding) is exactly where two copies drift, so
// the sweep includes every line along a cell boundary on the planet ring.
let losReady = false;
try {
  losReady = psql("select 'ok:' || count(*) from pg_proc where proname = 'board_hex_line';").includes('ok:1');
} catch {
  losReady = false;
}

describe.skipIf(!losReady)('line of sight: board_hex_line is axialLine (G13)', () => {
  it('G13 — every line from the centre and from a ring cell, plus 1500 random pairs', () => {
    const ring = hexesInRange(RING);
    const rnd = mulberry32(0x105);
    const pairs: [{ q: number; r: number }, { q: number; r: number }][] = [];
    for (const b of ring) pairs.push([{ q: 0, r: 0 }, b]);
    for (const b of ring) pairs.push([{ q: -RING, r: 5 }, b]);
    for (let i = 0; i < 1500; i++) {
      pairs.push([ring[Math.floor(rnd() * ring.length)], ring[Math.floor(rnd() * ring.length)]]);
    }
    const out = psql(
      `select v.i || '|' || string_agg(l.q || ',' || l.r, ';' order by l.i)
         from (values ${pairs.map(([a, b], i) => `(${i}, ${a.q}, ${a.r}, ${b.q}, ${b.r})`).join(', ')}) v(i, aq, ar, bq, br),
              lateral public.board_hex_line(v.aq, v.ar, v.bq, v.br) l
        group by v.i order by v.i;`,
    );
    const got = new Map(out.split('\n').filter(Boolean).map((line) => line.split('|') as [string, string]));
    pairs.forEach(([a, b], i) => {
      const want = axialLine(a, b).map((c) => `${c.q},${c.r}`).join(';');
      expect(got.get(String(i)), `line ${a.q},${a.r} -> ${b.q},${b.r}`).toBe(want);
    });
  });
});

// ── G14: a unit's level (20261216106000_attack_levels, R3-6) ───────────────────────────────────
// `board_unit_level` decides what an attack at the ground or the air hits; `unitLevel` decides what
// the board offers, highlights and says. Every combination of the four inputs must agree.
let levelsReady = false;
try {
  levelsReady = psql("select 'ok:' || count(*) from pg_proc where proname = 'board_unit_level';").includes('ok:1');
} catch {
  levelsReady = false;
}

describe.skipIf(!levelsReady)('levels: board_unit_level is unitLevel (G14)', () => {
  it('G14 — every domain × open space × moving × held route', () => {
    const domains: (string | null)[] = ['air', 'surface', 'water', null];
    const routes: ({ p?: string | null; a?: boolean }[] | null)[] = [
      null,
      [{ p: 'p1', a: true }, { p: 'p1' }],
      [{ p: 'p1' }, { p: 'p1' }],
      [{ p: null }, { p: 'p1' }],
      [{ p: 'p1', a: true }],
      [{ p: 'p1', a: false }, { p: 'p1' }],
    ];
    const cases: { domain: string | null; inOpenSpace: boolean; moving: boolean; heldRoute: (typeof routes)[number] }[] = [];
    for (const domain of domains)
      for (const inOpenSpace of [false, true])
        for (const moving of [false, true]) for (const heldRoute of routes) cases.push({ domain, inOpenSpace, moving, heldRoute });
    const lit = (v: string | null) => (v === null ? 'null' : `'${v}'`);
    const out = psql(
      `select v.i || '|' || public.board_unit_level(v.d, v.s, v.m, v.r)
         from (values ${cases
           .map(
             (c, i) =>
               `(${i}, ${lit(c.domain)}::text, ${c.inOpenSpace}, ${c.moving}, ${c.heldRoute === null ? 'null' : `'${JSON.stringify(c.heldRoute)}'`}::jsonb)`,
           )
           .join(', ')}) v(i, d, s, m, r)
        order by v.i;`,
    );
    const got = new Map(out.split('\n').filter(Boolean).map((line) => line.split('|') as [string, string]));
    cases.forEach((c, i) => expect(got.get(String(i)), JSON.stringify(c)).toBe(unitLevel(c)));
  });
});


// ── G15: exact points and lift (20261216210000_pause_holds_position) ─────────────────────────
// A unit paused mid-journey is held at the very point it is drawn at (a route step's `x`, `z`), and
// a flyer at the share of its cruise it had climbed to (`h`). Where such a step is drawn — held,
// resumed on one planet, or flying on between planets — and the climb it carries on from must be
// the same on the board and the server, or a held piece is hit somewhere other than where it hovers.
let pointsReady = false;
try {
  pointsReady = psql(
    "select 'ok:' || count(*) from pg_proc where proname in ('journey_step_world_xz', 'board_lift_fraction', 'journey_lift_from');",
  ).includes('ok:3');
} catch {
  pointsReady = false;
}

describe.skipIf(!pointsReady)('exact points: journey_drawn_at with x/z steps is journeyDrawnAt (G15)', () => {
  it('G15 — held, resumed and flying on from a point (200 random), and the climb from h', () => {
    const rand = mulberry32(0x210);
    const cases: DrawCase[] = [];
    for (let i = 0; i < 100; i += 1) {
      const r = randomLocalRoute(rand, i % 5 === 0);
      if (r.steps.length < 2) continue;
      const s0 = r.steps[0];
      const s1 = r.steps[1];
      const a = BY_DIR.counterclockwise.hexXZ(s0.q, s0.r);
      const b = BY_DIR.counterclockwise.hexXZ(s1.q, s1.r);
      const f = rand() * 0.5;
      const held = [{ ...s0, x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, a: true }, ...r.steps.slice(1)];
      const committed: DrawnCell = { planetId: r.planet, q: s0.q, r: s0.r };
      const dep = Math.round(rand() * 4000 * 4) / 4;
      const arr = dep + 0.1 + rand() * 3;
      cases.push({ route: held, dep: null, arr: null, committed, t: dep, label: 'held at a point' });
      cases.push({ route: held, dep, arr, committed, t: dep + (arr - dep) * rand(), label: 'resumed from a point' });
      cases.push({ route: held, dep, arr, committed, t: dep, label: 'setting off from a point' });
    }
    for (let i = 0; i < 100; i += 1) {
      const fl = randomFlight(rand, BY_DIR.counterclockwise);
      const s0 = fl.steps[0];
      const c = BY_DIR.counterclockwise.hexXZ(s0.q, s0.r);
      const point = { x: c.x + (rand() - 0.5) * 1.2, z: c.z + (rand() - 0.5) * 1.2 };
      const route = [{ ...s0, ...point, a: true, fl: true }, ...fl.steps.slice(1)];
      cases.push({ route, dep: fl.dep, arr: fl.arr, committed: fl.committed, t: fl.t, label: 'flying on from a point' });
      cases.push({ route, dep: null, arr: null, committed: fl.committed, t: fl.t, label: 'held mid-flight' });
    }
    const lifts = Array.from({ length: 300 }, (_, i) => ({
      progress: i < 20 ? i / 19 : rand() * 1.2 - 0.1,
      from: [0, 1, rand(), 0.4][i % 4],
      descend: i % 3 !== 0,
    }));
    const a = scenario(
      {},
      [
        `select 'd:' || i, (d).kind, (d).moving, (d).x, (d).z, (d).cell_planet_id, (d).cell_q, (d).cell_r
           from (values ${cases
             .map((c, i) => `(${i}, ${lit(c.committed.planetId)}, ${c.committed.q}, ${c.committed.r}, ${jsonb(c.route)}, ${num(c.dep)}, ${num(c.arr)}, ${f8(c.t)})`)
             .join(',\n')}) v(i, p, q, r, route, dep, arr, t),
                lateral (select journey_drawn_at(v.p, v.q, v.r, v.route, v.dep, v.arr, v.t) as d) s;`,
        `select 'f:' || i, journey_lift_from(v.route) from (values ${cases
          .map((c, i) => `(${i}, ${jsonb(c.route)})`)
          .join(',\n')}) v(i, route);`,
        `select 'l:' || i, board_lift_fraction(v.t, v.f, v.d) from (values ${lifts
          .map((l, i) => `(${i}, ${f8(l.progress)}, ${f8(l.from)}, ${l.descend})`)
          .join(',\n')}) v(i, t, f, d);`,
      ].join('\n'),
    );
    cases.forEach((c, i) => {
      const r = row(a, `d:${i}`);
      const want = journeyDrawnAt({ route: c.route, departed_interval: c.dep, arrives_interval: c.arr }, c.committed, c.t, a.frames);
      const what = `case ${i} (${c.label} t=${c.t})`;
      expect(r[0], `${what} kind`).toBe(want.kind);
      close(n(r[2]), want.x, 1e-9, `${what} x`);
      close(n(r[3]), want.z, 1e-9, `${what} z`);
      const cell = r[5] === '' ? null : { planetId: sOrNull(r[4]), q: Number(r[5]), r: Number(r[6]) };
      expect(cell, `${what} cell`).toEqual(want.cell);
      close(n(row(a, `f:${i}`)[0]), liftFrom(c.route ?? []), 1e-12, `${what} lift from`);
    });
    lifts.forEach((l, i) => {
      close(n(row(a, `l:${i}`)[0]), cruiseLift(l.progress, 1, undefined, { from: l.from, descend: l.descend }), 1e-12, `lift ${i}`);
    });
  });
});


// ── Inputs ───────────────────────────────────────────────────────────────────────────────────

interface DrawCase {
  route: FlightStep[] | null;
  dep: number | null;
  arr: number | null;
  committed: DrawnCell;
  t: number;
  label?: string;
}

/** A random walk of neighbouring cells on one planet, with random whole step costs (or none). */
function randomLocalRoute(rand: () => number, withoutCosts: boolean): { planet: string; steps: FlightStep[] } {
  const planet = PLANET_IDS[Math.floor(rand() * 4)];
  const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  let { q, r } = planetCell(rand);
  let c = 0;
  const steps: FlightStep[] = [{ p: planet, q, r, ...(withoutCosts ? {} : { c }) }];
  const len = 2 + Math.floor(rand() * 9);
  while (steps.length < len) {
    const [dq, dr] = dirs[Math.floor(rand() * 6)];
    if (axialDistance({ q: q + dq, r: r + dr }, { q: 0, r: 0 }) > RING) continue;
    q += dq;
    r += dr;
    c += 1 + Math.floor(rand() * 4);
    steps.push({ p: planet, q, r, ...(withoutCosts ? {} : { c }) });
  }
  return { planet, steps };
}

/** A random flight: from a board cell to another frame, maybe through a waypoint, with its clock. */
function randomFlight(rand: () => number, frames: BoardFrames) {
  const from = boardCell(rand, frames, 0.25);
  let to = boardCell(rand, frames, 0.25);
  while (to.planetId === from.planetId && (from.planetId !== null || (to.q === from.q && to.r === from.r))) {
    to = boardCell(rand, frames, 0.4);
  }
  const steps: FlightStep[] = [{ p: from.planetId, q: from.q, r: from.r, c: 0 }];
  if (rand() < 0.5) steps.push({ p: null, ...spaceCell(rand, frames), a: true, c: 1 });
  steps.push({ p: to.planetId, q: to.q, r: to.r, c: steps.length });
  const dep = Math.round(rand() * 4000 * 8) / 8;
  const arr = dep + 0.2 + rand() * 4;
  const committed: DrawnCell = rand() < 0.85 ? from : boardCell(rand, frames, 0.5);
  return { steps, dep, arr, committed, t: dep - 0.2 + rand() * (arr - dep + 0.4) };
}

/** Where the board draws a missile at `t` — `flightPosition` from the fixed launch point (C5). */
function missilePosition(strike: MissileFlightFields, t: number, frames: BoardFrames): PlanePoint {
  const flight = missileFlight(strike, (step, at) => {
    const p = frames.cellXZ(step.p ?? null, step.q, step.r, at);
    return [p.x, 0, p.z];
  })!;
  const [x, , z] = flightPosition(flight.journey, t, flight.pointAt, 0).position;
  return { x, z };
}

/** Where the server's `missile_xz_at` has a missile at `t` — read, exactly, from the server. */
function serverMissileXZ(m: typeof TV7C, t: number): PlanePoint {
  const out = psql(
    `select x, z from missile_xz_at(${f8(m.from.x)}, ${f8(m.from.z)}, ${f8(m.tL)}, ${f8(m.tI)}, ${int(m.slot)}, ${lit(m.dir)}, ${m.q}, ${m.r}, ${f8(t)});`,
  ).trim();
  const [x, z] = out.split('|').map(Number);
  // It is also where the board draws it (to 1e-9) — the point of the whole file.
  const board = missilePosition(
    { kind: 'strike', from_x: m.from.x, from_z: m.from.z, launched_interval: m.tL, impact_interval: m.tI, planet_id: PLANET_IDS[m.slot], q: m.q, r: m.r },
    t,
    BY_DIR[m.dir],
  );
  close(x, board.x, 1e-9, 'TV14 H x');
  close(z, board.z, 1e-9, 'TV14 H z');
  close(x, -5.499230281, 1e-8, 'TV14 H x anchor');
  close(z, -39.790629232, 1e-8, 'TV14 H z anchor');
  return { x, z };
}

/** The solver's planet-target method, run on the client's h: 256 samples, then 60 bisections. */
function scanSolve(h: (t: number) => number, t0: number, tI: number): number | null {
  let prev = t0;
  for (let k = 1; k <= 256; k += 1) {
    const tk = k === 256 ? tI : t0 + ((tI - t0) * k) / 256;
    if (h(tk) <= 0) {
      let lo = prev;
      let hi = tk;
      for (let i = 0; i < 60; i += 1) {
        const mid = (lo + hi) / 2;
        if (h(mid) <= 0) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    prev = tk;
  }
  return null;
}

const TRUCK: FlightStep[] = [0, 1, 2, 3, 4, 5].map((q, j) => ({ p: 'p0', q, r: 0, c: [0, 2, 4, 7, 8, 10][j] }));
const TRUCK_ARR = 100 + 10 / 6;
const PLANE: FlightStep[] = [[-3, 0], [-2, 0], [-1, 0], [-1, 1], [0, 1], [1, 1], [2, 1], [2, 2], [3, 2], [4, 2]].map(
  ([q, r], j, all) => ({ p: 'p0', q, r, ...(j > 0 && j < all.length - 1 ? { a: true } : {}) }),
);
const F1: FlightStep[] = [{ p: 'p0', q: 4, r: -2 }, { p: null, q: 0, r: 0, a: true }, { p: 'p1', q: -3, r: 5 }];
const F2: FlightStep[] = [{ p: null, q: -10, r: 3 }, { p: 'p3', q: -7, r: 2 }];
const F3: FlightStep[] = [{ p: 'p0', q: 6, r: 0 }, { p: 'p1', q: -6, r: 0 }];
const F3_DUR = 2.688132179396;

/** The §4.3 G7/G8 anchors, including the exact ties that pin the operation order. */
const ANCHOR_DRAWS: DrawCase[] = [
  ...[99, 100.25, 100.5, 100.6, 101.2, 101.5, TRUCK_ARR, TRUCK_ARR + 0.5, TRUCK_ARR + 0.99, TRUCK_ARR + 1, TRUCK_ARR + 1.0001].map((t) => ({
    route: TRUCK, dep: 100, arr: TRUCK_ARR, committed: { planetId: 'p0', q: 0, r: 0 }, t, label: 'truck',
  })),
  { route: TRUCK.map(({ p, q, r }) => ({ p, q, r })), dep: 100, arr: TRUCK_ARR, committed: { planetId: 'p0', q: 0, r: 0 }, t: 101.2, label: 'truck, no c' },
  { route: TRUCK, dep: 100, arr: TRUCK_ARR, committed: { planetId: 'p0', q: 3, r: 0 }, t: TRUCK_ARR + 0.2, label: 'truck stopped short' },
  { route: TRUCK, dep: 100, arr: 100, committed: { planetId: 'p0', q: 0, r: 0 }, t: 100, label: 'truck, no span' },
  { route: TRUCK.slice(2), dep: 200, arr: 201, committed: { planetId: 'p0', q: 2, r: 0 }, t: 200.5, label: 'truck resumed' },
  ...[50.1, 50.35, 50.5, 50.8].map((t) => ({ route: PLANE, dep: 50, arr: 50.9, committed: { planetId: 'p0', q: -3, r: 0 }, t, label: 'plane' })),
  ...[99, 100, 100.75, 101.5, 102.9, 103, 103.5, 104].map((t) => ({ route: F1, dep: 100, arr: 103, committed: { planetId: 'p0', q: 4, r: -2 }, t, label: 'F1' })),
  { route: F1, dep: 100, arr: 103, committed: { planetId: null, q: 0, r: 0 }, t: 103.2, label: 'F1 stopped short' },
  ...[15, 16, 17.25, 17.5].map((t) => ({ route: F2, dep: 15, arr: 17.5, committed: { planetId: null, q: -10, r: 3 }, t, label: 'F2' })),
  ...[0.1, 0.5, 0.85, 1].map((f) => ({ route: F3, dep: 3692, arr: 3692 + F3_DUR, committed: { planetId: 'p0', q: 6, r: 0 }, t: 3692 + f * F3_DUR, label: 'F3' })),
];

interface InterceptCase {
  name: string;
  from: PlanePoint;
  tL: number;
  tI: number;
  slot: number | null;
  dir: SpinDirection | null;
  q: number;
  r: number;
  H: () => PlanePoint;
  t0: number;
  s: number;
  R: number;
  want: { ok: boolean; reason?: string; meetT?: number; meetX?: number; meetZ?: number; start?: number; N?: number; M?: number };
}

const CCW = BY_DIR.counterclockwise;
const A_LAUNCH = CCW.cellXZ('p0', 8, 0, 3692);
/**
 * Re-taken from the server when the cell shrank to 1.125 (2026-12-24). Reaches stayed in cells, so
 * the same spots are farther in cells: where a case would have lost the branch its name pins, its
 * reach (R), the defender's cell or the interceptor's speed was changed instead — never its outcome.
 */
const TV7C = { from: A_LAUNCH, tL: 3692, tI: 3696.778901652, slot: 1, dir: 'counterclockwise' as SpinDirection, q: -8, r: 0, s: 6, R: 24 };
const TV9 = { from: A_LAUNCH, tL: 3692, tI: 3694.40499611, slot: null, dir: null, q: 0, r: -19, R: 24 };
const TV9_H = () => ({ x: 18, z: -37.02258601178475 });

/** The §4.3 G11 table. Times the table rounds are recomputed where the server needs the exact double. */
const INTERCEPTS: InterceptCase[] = [
  { ...TV7C, name: 'TV10 defender on the target planet', H: () => CCW.cellXZ('p1', -6, 3, 3693.5), t0: 3693.5, R: 30,
    want: { ok: true, meetT: 3695.164324222, meetX: 25.497985431, meetZ: -36.811938747, start: 25.690927551, N: 19.673409914, M: 9.985945333 } },
  { ...TV7C, name: 'TV11 tail chase', H: () => CCW.cellXZ('p0', 6, 0, 3693.5), t0: 3693.5,
    want: { ok: false, reason: 'too_slow', N: 19.673409914, M: 45.770551953, start: 17.710472406 } },
  { ...TV7C, name: 'TV12 out of range', H: () => CCW.cellXZ('p2', 0, 0, 3693.5), t0: 3693.5,
    want: { ok: false, reason: 'out_of_range', start: 42.930942744 } },
  { ...TV7C, name: 'TV13 host on the target cell', H: () => CCW.cellXZ('p1', -8, 0, 3693.5), t0: 3693.5, R: 30,
    want: { ok: true, meetT: 3695.194343271, M: 10.166059626 } },
  // H is where the SERVER has the missile at t0, to the last bit: one ulp off and the interceptor,
  // no faster than the missile it chases, would never close the gap (h > 0 throughout).
  { ...TV7C, name: 'TV14 coincident', H: () => serverMissileXZ(TV7C, 3693.5), t0: 3693.5,
    want: { ok: true, meetT: 3693.5, M: 0 } },
  { ...TV7C, name: 'TV15 already landed', H: () => ({ x: 0, z: 0 }), t0: 3696.788901652, want: { ok: false, reason: 'landed' } },
  { ...TV7C, name: 'TV16 interceptor on Zy', H: () => CCW.cellXZ('p3', -1, 10, 3694), t0: 3694, R: 40,
    want: { ok: false, reason: 'too_slow', N: 16.673409914, M: 35.793277362 } },
  { name: 'TV17 cross-planet', from: CCW.cellXZ('p3', -6, -4, 3692), tL: 3692, tI: 3697.544700064, slot: 1, dir: 'counterclockwise', q: -10, r: 7,
    H: () => CCW.cellXZ('p3', -1, -4, 3692.25), t0: 3692.25, s: 6, R: 24,
    want: { ok: true, meetT: 3692.7047877, meetX: 24.212008007, meetZ: 34.756676439, start: 3.483532426, M: 2.7287262 } },
  { ...TV7C, name: 'TV18 the endpoint-only test is wrong', H: () => CCW.cellXZ(null, -8, -20, 0), t0: 3692.25,
    want: { ok: true, meetT: 3692.672931214, M: 2.537587282 } },
  { ...TV7C, name: 'TV20 target planet clockwise', dir: 'clockwise', tI: 3697.716227337, H: () => ({ x: 45.435101, z: -26.578271 }), t0: 3693.5, R: 30,
    want: { ok: true, meetT: 3695.681937643, meetX: 20.755344591, meetZ: -33.032615645, start: 28.153442433, M: 13.09162586 } },
  { ...TV9, name: 'TV9 open space, s 10', H: TV9_H, t0: 3692, s: 10, want: { ok: true, meetT: 3693.461885776, M: 14.618857762 } },
  { ...TV9, name: 'TV9 open space, s 6 (a = 0)', H: TV9_H, t0: 3692, s: 6,
    want: { ok: true, meetT: 3693.958654654, meetX: -4.809642008, meetZ: -39.047017422, M: 11.751927927 } },
  { ...TV9, name: 'TV9 open space, s 3', H: TV9_H, t0: 3692, s: 3, want: { ok: false, reason: 'too_slow', N: 7.214988331, M: 9.237604307 } },
  { ...TV9, name: 'TV9 open space, s 2', H: TV9_H, t0: 3692, s: 2, want: { ok: false, reason: 'too_slow' } },
  { ...TV9, name: 'TV9 later click', H: TV9_H, t0: 3692.3, s: 6, want: { ok: true, meetT: 3694.112625584, M: 10.875753505 } },
];
