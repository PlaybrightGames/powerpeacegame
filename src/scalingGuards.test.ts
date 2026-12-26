import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Guards for two scaling rules that are CONVENTIONS in the code and would otherwise fail silently.
 *
 * Neither of these can be expressed in the type system: one is "this component must also call a
 * hook", the other is "this string must list every member of a set that lives in the database".
 * Both fail by quietly doing less rather than by breaking, which is the worst way to fail — the
 * app keeps working, shows slightly stale or missing data, and nobody finds out until a player or
 * the host does. So they are asserted against the source instead.
 */

const SRC = join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    if (!/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name)) return [];
    return [full];
  });
}

/**
 * RULE 1 — a component that DISPLAYS the feed or the board must DECLARE it.
 *
 * The provider does not fetch `gameFeed`/`adminFeed` or `boardPieces`/`worldShipments`/
 * `missileStrikes`/`boardHits` unless a mounted component has registered demand via `useLiveFeed()` /
 * `useLiveBoard()`. A new component that reads them without declaring gets whatever was last held
 * — on a fresh load, nothing — and raises no error at all. See `feedDemand` in GameContext for why
 * the reads are gated.
 */
describe('demand-gated reads: displaying implies declaring', () => {
  const CONTRACTS = [
    { fields: ['gameFeed', 'adminFeed'], hook: 'useLiveFeed' },
    // Missiles in the air are board data (MILITARY_DESIGN.md §5.2 E0): read with the board, on
    // the board's demand, and re-read on its broadcast. So are the cells just hit (§8.1 R2-9).
    // So is the nuclear wasteland (20261226045038).
    { fields: ['boardPieces', 'worldShipments', 'missileStrikes', 'boardHits', 'wastelandCells'], hook: 'useLiveBoard' },
  ];

  it('every component reading the gated data also registers demand for it', () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(SRC)) {
      // GameContext defines all of this; it is the one file that names the fields without
      // consuming them.
      if (file.endsWith(`${'/'}GameContext.tsx`)) continue;
      // Components only. A `.ts` module cannot call a hook, and restricting to `.tsx` is what
      // keeps `livePieces.ts` — which exports a FUNCTION called `boardPieces` — out of this.
      if (!file.endsWith('.tsx')) continue;
      const src = readFileSync(file, 'utf8');
      // `useGameData(` rather than the bare word, so a file that merely mentions it in a comment
      // is not treated as a consumer.
      if (!src.includes('useGameData(')) continue;

      for (const { fields, hook } of CONTRACTS) {
        const reads = fields.some((f) => new RegExp(`\\b${f}\\b`).test(src));
        // The CALL, not the name: matching the bare name would be satisfied by the leftover
        // `import { useLiveFeed }` line, so deleting the call itself would slip through. That is
        // not hypothetical — this test was written that way first and a mutation proved it blind.
        if (reads && !src.includes(`${hook}()`)) {
          offenders.push(`${file.replace(SRC, 'src')} reads ${fields.join('/')} without ${hook}()`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('reads only the attacks on the nation, newest first and bounded', () => {
    // Every hit is a `combat_exchanges` row and a war keeps adding them; the full refetch re-runs on
    // every tick for every player. Its one reader (AttackNotices) shows the victim's own records, so
    // the read is victim-only and capped (review 2026-12-15, F8). Unbounded, it grew without limit.
    const CONTEXT = readFileSync(join(SRC, 'GameContext.tsx'), 'utf8');
    const reads = [...CONTEXT.matchAll(/from\('combat_exchanges'\)[^;]*?(?=,\n\s*notificationQuery)/g)].map((m) => m[0]);
    expect(reads.length, 'GameContext should read combat_exchanges once, in the full refetch').toBe(1);
    expect(reads[0]).toContain(".eq('victim_nation', id)");
    expect(reads[0]).toContain(".order('id', { ascending: false })");
    expect(reads[0]).toContain('.limit(ATTACK_RECORDS_READ)');
    expect(reads[0]).not.toContain('aggressor_nation');
    expect([...CONTEXT.matchAll(/from\('combat_exchanges'\)/g)].length).toBe(1);
  });

  it('reads missiles only while the board is shown, and only the ones in the air', () => {
    // The two halves of what keeps `missile_strikes` off the free tier's egress bill: nothing is
    // read until a board surface asks, and what is read is the handful flying now — never the
    // whole history of a war, which grows every interval it goes on.
    const CONTEXT = readFileSync(join(SRC, 'GameContext.tsx'), 'utf8');
    const reads = [...CONTEXT.matchAll(/from\('missile_strikes'\)[^\n;]*/g)].map((m) => m[0]);
    expect(reads.length, 'GameContext should read missile_strikes').toBeGreaterThan(0);
    for (const read of reads) expect(read).toContain(".eq('status', 'flying')");
    // The full refetch asks for them only under board demand, as it does the other board reads.
    expect(CONTEXT).toContain('wantBoard ? flyingStrikes() : null');
    // Every other call is the narrow board refetch, which only ever runs for a board surface.
    const calls = [...CONTEXT.matchAll(/flyingStrikes\(\)/g)].length;
    expect(calls).toBe(2);
    const fetchBoard = CONTEXT.slice(CONTEXT.indexOf('const fetchBoard = useCallback'));
    expect(fetchBoard.slice(0, fetchBoard.indexOf('}, []);'))).toContain('flyingStrikes()');
  });

  it('reads hit cells only while the board is shown, and only the last few seconds of them', () => {
    // The same two halves for `board_hits` (MILITARY_DESIGN.md §8.1 R2-9): nothing until a board
    // surface asks, and only a recent, capped window — a flash lasts seconds, while the table keeps
    // ten minutes of every hit of every nation.
    const CONTEXT = readFileSync(join(SRC, 'GameContext.tsx'), 'utf8');
    const reads = [...CONTEXT.matchAll(/from\('board_hits'\)[\s\S]*?;/g)].map((m) => m[0]);
    expect(reads.length, 'GameContext should read board_hits in one place').toBe(1);
    expect(reads[0]).toMatch(/\.gte\('created_at', /);
    expect(reads[0]).toContain(".order('created_at', { ascending: false })");
    expect(reads[0]).toMatch(/\.limit\(BOARD_HITS_READ\)/);
    expect(reads[0]).not.toContain("select('*')");
    expect(CONTEXT).toContain('wantBoard ? recentHits() : null');
    expect([...CONTEXT.matchAll(/recentHits\(\)/g)].length).toBe(2);
    const fetchBoard = CONTEXT.slice(CONTEXT.indexOf('const fetchBoard = useCallback'));
    expect(fetchBoard.slice(0, fetchBoard.indexOf('}, []);'))).toContain('recentHits()');
    // Bounded: a window of seconds, not minutes, and a cap of tens of rows.
    const windowMs = Number(CONTEXT.match(/const BOARD_HITS_WINDOW_MS = ([\d_]+);/)?.[1].replace(/_/g, ''));
    const cap = Number(CONTEXT.match(/const BOARD_HITS_READ = (\d+);/)?.[1]);
    expect(windowMs).toBeGreaterThan(0);
    expect(windowMs).toBeLessThanOrEqual(60_000);
    expect(cap).toBeGreaterThan(0);
    expect(cap).toBeLessThanOrEqual(100);
  });
});

/**
 * RULE 2 — the host's war log must cover every way a piece can die.
 *
 * The one `game_feed` realtime subscription left is admin-only and filtered to the destruction
 * events, so the host learns of an attack as it happens. The filter names those events as a
 * literal string. Add a new destruction event type to the database and forget this string, and
 * the host simply stops being told about that kind of attack — no error, no warning, and nothing
 * on screen to notice, because the feed still fills in on the next interval.
 *
 * WHY THE LIST IS DUPLICATED HERE. The event types are seeded by
 * `supabase/migrations/20261208160000_seed_event_types.sql`, which is the real source of truth —
 * but `/supabase/` is NOT in this repository (`.gitignore` excludes it; the schema is versioned
 * separately). Reading it directly made this suite pass locally and fail CI with ENOENT. So the
 * list is a committed constant, and the migration is cross-checked ONLY when it is present, i.e.
 * on a developer's machine. CI always runs the filter guard; a local run also catches drift
 * between the constant and the database.
 *
 * NOTE the limitation: the cross-check matches on the `_lost` suffix, so a destruction event
 * named by another convention (`city_razed`, say) would not be caught. Adding one means updating
 * the filter, this constant, and that notion of what counts.
 */
const DESTRUCTION_EVENTS = ['unit_lost', 'facility_lost', 'settlement_lost'];

const SEED_PATH = join(process.cwd(), 'supabase/migrations/20261208160000_seed_event_types.sql');
const SEED = existsSync(SEED_PATH) ? readFileSync(SEED_PATH, 'utf8') : null;

describe("the host's war log covers every destruction event", () => {
  const CONTEXT = readFileSync(join(SRC, 'GameContext.tsx'), 'utf8');

  it('names every destruction event in the admin subscription filter', () => {
    const filter = CONTEXT.match(/event_type=in\.\(([a-z_,]+)\)/)?.[1];
    expect(filter, 'the admin game_feed filter should still exist in GameContext').toBeDefined();

    const covered = (filter ?? '').split(',');
    for (const type of DESTRUCTION_EVENTS) expect(covered).toContain(type);
  });

  it('is still admin-only and INSERT-only', () => {
    // Admin-only because admin RLS on game_feed returns EVERY nation's rows: an unfiltered
    // subscription here would push all 1,078 rows of a cycle boundary down one socket.
    // INSERT-only because feed rows are never updated or deleted, and a DELETE would not be
    // delivered under replica identity DEFAULT anyway.
    const block = CONTEXT.slice(CONTEXT.indexOf("if (role === 'Admin')"));
    expect(block).toContain("event: 'INSERT'");
    expect(CONTEXT).toContain("if (role === 'Admin') {");
  });

  // Skipped in CI, where /supabase/ does not exist. Locally this is what stops the constant above
  // from drifting away from the database it is meant to mirror.
  it.skipIf(!SEED)('still matches the seed migration (local only)', () => {
    const inSeed = [...(SEED ?? '').matchAll(/\('([a-z_]+_lost)'/g)].map((m) => m[1]);
    expect(inSeed.sort()).toEqual([...DESTRUCTION_EVENTS].sort());
  });
});
