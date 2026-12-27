/**
 * linking.parity.test.ts — PARITY between the two copies of the adjacency-link rule:
 *   - TS:  `canLink`/`cluster`/`clusterContaining` in ./linking.ts (client/UI).
 *   - SQL: `link_reachable` (authoritative server check).
 *
 * We keep both on purpose (client UX + server authority). This test guards against DRIFT: for a set
 * of scenarios it runs EVERY piece-pair through both implementations and asserts they agree. When the
 * rule changes (e.g. adding nation-to-nation linking), edit both — and this catches any divergence.
 *
 * It needs a local Postgres with the link objects (run `supabase start` + migrations). It shells out
 * to `psql` (no new dependency) and SKIPS cleanly if the DB/psql isn't reachable, so the normal unit
 * suite is unaffected. Override the DB with PARITY_DB_URL.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { cluster, clusterContaining, isFactoryType, facilityResources, type LinkPiece } from './linking';

const DB_URL = process.env.PARITY_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

function psql(sql: string): string {
  return execFileSync('psql', [DB_URL, '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: sql,
    encoding: 'utf8',
    timeout: 20000,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

// Is a local DB with link_reachable reachable? If not, skip the whole suite.
let dbUp = false;
try {
  const out = psql("select 'ok:' || count(*) from pg_proc where proname = 'link_reachable';");
  dbUp = out.includes('ok:1');
} catch {
  dbUp = false;
}

// ── Scenario model — one source of truth feeds both the TS pieces and the SQL seed ──
interface P {
  gid: number;
  kind: 'facility' | 'settlement';
  typeName: string;
  nation: string;
  q: number;
  r: number;
  output?: string | null;
  input?: string | null;
}

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;

function toLinkPiece(p: P): LinkPiece {
  return {
    id: `${p.kind}:${p.gid}`,
    category: p.kind,
    isFactory: p.kind === 'facility' && isFactoryType(p.typeName),
    typeName: p.typeName,
    nationId: p.nation,
    planetId: 'p0',
    q: p.q,
    r: p.r,
    resources: p.kind === 'facility' ? facilityResources(p.output, p.input) : undefined,
  };
}

/** Build the seed SQL for a scenario's pieces (nations, planet, types, rows) + active trade-links. */
function seedSql(pieces: P[], tradeLinks: [string, string][] = []): string {
  const nations = [...new Set(pieces.map((p) => p.nation))];
  const facTypes = [...new Map(pieces.filter((p) => p.kind === 'facility').map((p) => [p.typeName, p])).values()];
  const setTypes = [...new Set(pieces.filter((p) => p.kind === 'settlement').map((p) => p.typeName))];
  // Every resource these facility types produce or consume. `facility_types.output_type` and
  // `input_type` are FOREIGN KEYS into `resources(name)`, and a from-scratch database has an empty
  // `resources` table — the real ones are loaded from a data snapshot, not created by a migration.
  // Seeding them here keeps the test hermetic: it depends on the SCHEMA, never on whatever data
  // happens to be lying around. (This suite used to be skipped for want of a local database, which
  // is why the gap went unnoticed.)
  const resources = [
    ...new Set(
      pieces
        .filter((p) => p.kind === 'facility')
        .flatMap((p) => [p.output, p.input])
        .filter((r): r is string => Boolean(r)),
    ),
  ];
  let s = '';
  for (const r of resources) s += `insert into resources(name) values (${q(r)}) on conflict do nothing;\n`;
  for (const n of nations) s += `insert into nation(id) values (${q(n)}) on conflict do nothing;\n`;
  s += `insert into planets(planet_id, slot, name, is_frontier) values ('p0',0,'PARITY',false) on conflict do nothing;\n`;
  for (const t of facTypes) {
    s += `insert into facility_types(facility_type, output_type, input_type) values (${q(t.typeName)}, ${t.output ? q(t.output) : 'null'}, ${t.input ? q(t.input) : 'null'}) on conflict (facility_type) do update set output_type=excluded.output_type, input_type=excluded.input_type;\n`;
  }
  for (const t of setTypes) s += `insert into settlement_types(settlement_type, max_health) values (${q(t)}, 150) on conflict do nothing;\n`;
  for (const p of pieces) {
    if (p.kind === 'facility') {
      s += `insert into facilities(global_id, owner_nation, facility_type, planet_id, q, r, is_active) values (${p.gid}, ${q(p.nation)}, ${q(p.typeName)}, 'p0', ${p.q}, ${p.r}, true);\n`;
    } else {
      s += `insert into settlements(global_id, owner_nation, settlement_type, name, planet_id, q, r) values (${p.gid}, ${q(p.nation)}, ${q(p.typeName)}, 'PT', 'p0', ${p.q}, ${p.r});\n`;
    }
  }
  // Active trade_link contracts (enable cross-nation links).
  for (const [a, b] of tradeLinks) {
    s += `with c as (insert into contracts(proposer_nation, counter_nation, status) values (${q(a)}, ${q(b)}, 'active') returning id)\n`;
    s += `insert into contract_clauses(contract_id, family, kind, from_nation, to_nation) select id, 'grant', 'trade_link', ${q(a)}, ${q(b)} from c;\n`;
  }
  return s;
}

/** For a scenario, return { key(i,j): sqlReachable } across all i<j pairs, in one psql round-trip. */
function sqlReachability(pieces: P[], tradeLinks: [string, string][] = []): Map<string, boolean> {
  let s = 'begin;\n' + seedSql(pieces, tradeLinks);
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      const a = pieces[i];
      const b = pieces[j];
      s += `select ${i} || ',' || ${j} || ',' || link_reachable(${q(a.kind)}, ${a.gid}, ${q(b.kind)}, ${b.gid});\n`;
    }
  }
  s += 'rollback;\n';
  const out = psql(s);
  const map = new Map<string, boolean>();
  for (const line of out.split('\n')) {
    // `bool || text` renders the boolean as the WORD true/false, not t/f.
    const m = line.match(/^(\d+),(\d+),(true|false)$/);
    if (m) map.set(`${m[1]}_${m[2]}`, m[3] === 'true');
  }
  return map;
}

// ── Scenarios (cover every branch of the rule) ──
const OW = (gid: number, q: number, r: number, nation = 'A'): P =>
  ({ gid, kind: 'facility', typeName: 'Oil Well', nation, q, r, output: 'Oil' });
const scenarios: { name: string; pieces: P[]; tradeLinks?: [string, string][] }[] = [
  { name: 'chain A-B-C (same type, transitive)', pieces: [OW(1, 0, 0), OW(2, 1, 0), OW(3, 2, 0)] },
  { name: 'different nation neighbour', pieces: [OW(1, 0, 0), OW(2, 1, 0, 'B')] },
  { name: 'non-adjacent', pieces: [OW(1, 0, 0), OW(2, 3, 0)] },
  {
    name: 'two settlements + a facility',
    pieces: [
      { gid: 1, kind: 'settlement', typeName: 'City', nation: 'A', q: 0, r: 0 },
      { gid: 2, kind: 'settlement', typeName: 'City', nation: 'A', q: 1, r: 0 },
      OW(3, 0, 1),
    ],
  },
  {
    name: 'factory hub links anything adjacent',
    pieces: [
      { gid: 1, kind: 'facility', typeName: 'Tier II Factory', nation: 'A', q: 0, r: 0, output: null, input: null },
      { gid: 2, kind: 'facility', typeName: 'Solar Power Plant', nation: 'A', q: 1, r: 0, output: 'Energy' },
      { gid: 3, kind: 'settlement', typeName: 'City', nation: 'A', q: 0, r: 1 },
    ],
  },
  {
    name: 'resource share vs mismatch',
    pieces: [
      OW(1, 0, 0), // Oil
      { gid: 2, kind: 'facility', typeName: 'Oil Refinery', nation: 'A', q: 1, r: 0, output: 'Fuel', input: 'Oil' },
      { gid: 3, kind: 'facility', typeName: 'Solar Power Plant', nation: 'A', q: 0, r: 1, output: 'Energy' },
    ],
  },
  {
    name: 'cross-nation link via active trade_link (A-well ↔ B-well ↔ B-well)',
    pieces: [OW(1, 0, 0, 'A'), OW(2, 1, 0, 'B'), OW(3, 2, 0, 'B')],
    tradeLinks: [['A', 'B']],
  },
  {
    name: 'cross-nation blocked without a trade_link',
    pieces: [OW(1, 0, 0, 'A'), OW(2, 1, 0, 'B'), OW(3, 2, 0, 'B')],
  },
];

(dbUp ? describe : describe.skip)('TS ↔ SQL link-rule parity', () => {
  for (const sc of scenarios) {
    it(sc.name, () => {
      const lp = sc.pieces.map(toLinkPiece);
      const tl = sc.tradeLinks ?? [];
      const opts = {
        tradeLink: (a: string, b: string) =>
          tl.some(([x, y]) => (x === a && y === b) || (x === b && y === a)),
      };
      const groups = cluster(lp, opts);
      const sqlMap = sqlReachability(sc.pieces, tl);
      for (let i = 0; i < lp.length; i++) {
        for (let j = i + 1; j < lp.length; j++) {
          const tsReachable = clusterContaining(lp[i], lp, opts).includes(lp[j]);
          const sqlReachable = sqlMap.get(`${i}_${j}`);
          expect(sqlReachable, `SQL missing result for pair ${i},${j}`).not.toBeUndefined();
          expect(sqlReachable, `pair (${sc.pieces[i].typeName}#${i} , ${sc.pieces[j].typeName}#${j})`).toBe(tsReachable);
        }
      }
      // sanity: the scenario actually formed the expected connectivity (not all-isolated by a seed bug)
      expect(groups.length).toBeGreaterThan(0);
    });
  }
});

if (!dbUp) {
  describe('TS ↔ SQL link-rule parity', () => {
    it.skip('skipped — no local DB with link_reachable (run supabase start + migrations)', () => {});
  });
}
