/**
 * facing.parity.test.ts — PARITY between the board's facing (`./facing.ts`) and the server's
 * (migration 20261216211000_face_target: `board_facing_deg`, `board_world_facing`).
 *
 * The server stores a unit's facing (where it stopped, what it fired at) and every board draws it;
 * the board also turns a travelling unit along its road. If the two disagreed, a Tank would visibly
 * swing round the moment it arrived, or point a degree off its target. Both must give the SAME
 * integer for the same direction.
 *
 * Pattern of `boardGeometry.parity.test.ts`: shells out to `psql`, SKIPS cleanly when the local
 * database (with this migration) is not there, everything inside `begin … rollback`. PARITY_DB_URL
 * overrides the database. Fixed-seed PRNG: no flakes.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { facingFromDirection, worldFacing } from './facing';
import { axialToWorld, hexesInRange } from './hex';
import { DEFAULT_HEX_CELL_SIZE, planetLayout } from './planetPresets';
import { spinAngleAt, type SpinDirection } from './rotation';

const DB_URL = process.env.PARITY_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

function psql(sql: string): string {
  return execFileSync('psql', [DB_URL, '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: `set extra_float_digits = 3;\n${sql}`,
    encoding: 'utf8',
    timeout: 120000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

let ready = false;
try {
  ready = psql("select 'ok:' || count(*) from pg_proc where proname in ('board_facing_deg','board_world_facing');").includes('ok:2');
} catch {
  ready = false;
}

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

const f8 = (n: number): string => `(${String(n)})::float8`;
/** SQL null prints as an empty field. */
const readFacing = (s: string): number | null => (s === '' ? null : Number(s));

describe.skipIf(!ready)('facing parity — board_facing_deg ≡ facingFromDirection', () => {
  it('random directions, the cardinals, and no direction give the same integer', () => {
    const rnd = mulberry32(211);
    const dirs: [number, number][] = [[0, 1], [-1, 0], [0, -1], [1, 0], [0, 0], [1e-12, 0], [0.001, 1]];
    for (let i = 0; i < 400; i++) dirs.push([(rnd() - 0.5) * 80, (rnd() - 0.5) * 80]);
    const sql = dirs.map(([dx, dz], i) => `select ${i}, public.board_facing_deg(${f8(dx)}, ${f8(dz)});`).join('\n');
    const rows = psql(sql).trim().split('\n');
    expect(rows).toHaveLength(dirs.length);
    for (const line of rows) {
      const [i, v] = line.split('|');
      const [dx, dz] = dirs[Number(i)];
      expect(readFacing(v), `direction (${dx}, ${dz})`).toBe(facingFromDirection(dx, dz));
    }
  });

  it('every step between neighbouring hex cells (what a unit arrives along) gives the same integer', () => {
    const layout = planetLayout(DEFAULT_HEX_CELL_SIZE);
    const cells = hexesInRange(2);
    const pairs: [number, number, number, number][] = [];
    for (const a of cells) for (const b of cells) if (a.q !== b.q || a.r !== b.r) pairs.push([a.q, a.r, b.q, b.r]);
    const sql = pairs
      .map(
        ([aq, ar, bq, br], i) =>
          `select ${i}, public.board_facing_deg(b.x - a.x, b.z - a.z) from public.board_hex_xz(${aq}, ${ar}) a, public.board_hex_xz(${bq}, ${br}) b;`,
      )
      .join('\n');
    const rows = psql(sql).trim().split('\n');
    expect(rows).toHaveLength(pairs.length);
    for (const line of rows) {
      const [i, v] = line.split('|');
      const [aq, ar, bq, br] = pairs[Number(i)];
      const a = axialToWorld({ q: aq, r: ar }, layout);
      const b = axialToWorld({ q: bq, r: br }, layout);
      expect(readFacing(v), `(${aq},${ar}) → (${bq},${br})`).toBe(facingFromDirection(b.x - a.x, b.z - a.z));
    }
  });
});

describe.skipIf(!ready)('facing parity — board_world_facing ≡ worldFacing(spinAngleAt)', () => {
  it('a world direction seen from a spinning planet (either way round) and from open space', () => {
    const rnd = mulberry32(42);
    const cases: { dir: SpinDirection | null; dx: number; dz: number; t: number }[] = [];
    for (let i = 0; i < 150; i++) {
      cases.push({
        dir: i % 3 === 0 ? null : i % 3 === 1 ? 'clockwise' : 'counterclockwise',
        dx: (rnd() - 0.5) * 120,
        dz: (rnd() - 0.5) * 120,
        t: Math.round(rnd() * 100000) / 100,
      });
    }
    const body = cases
      .map(({ dir, dx, dz, t }, i) => {
        if (dir === null) return `select ${i}, public.board_world_facing(null, ${f8(dx)}, ${f8(dz)}, ${f8(t)});`;
        return `update public.planets set spin_direction = '${dir}' where planet_id = 'p1';
select ${i}, public.board_world_facing('p1', ${f8(dx)}, ${f8(dz)}, ${f8(t)});`;
      })
      .join('\n');
    const out = psql(`begin;
insert into public.planets (planet_id, slot, name, is_frontier) values ('p1', 1, 'FACING PARITY', false) on conflict do nothing;
${body}
rollback;`);
    const rows = out.trim().split('\n').filter((l) => l.includes('|'));
    expect(rows).toHaveLength(cases.length);
    for (const line of rows) {
      const [i, v] = line.split('|');
      const c = cases[Number(i)];
      const angle = c.dir === null ? 0 : spinAngleAt(c.t, c.dir);
      expect(readFacing(v), JSON.stringify(c)).toBe(worldFacing(c.dx, c.dz, angle));
    }
  });
});
