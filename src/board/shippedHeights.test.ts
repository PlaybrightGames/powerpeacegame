/**
 * The CI guard on planet heights (founder, 2026-12-16: "we have to auto save these. as soon as new
 * planet art is given, this should be a step in processing it. dont rely on host.").
 *
 * Every map the board ships — each slot's baked art and each procedural slot — must have a heights
 * migration whose fingerprint matches what the board computes from that art NOW. Change the art
 * (or the generator) without re-running `tools/bake-heights.ts` and this fails, naming the command.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BAKED_SLOTS } from './bakedPlanets';
import {
  BAKE_HEIGHTS_COMMAND,
  heightsMigrationName,
  heightsMigrationSql,
  latestHeightMigration,
  nextMigrationStamp,
  parseHeightMigrations,
  shippedHeightMaps,
  staleHeightMaps,
  staleHeightsMessage,
  type ShippedMap,
} from './shippedHeights';
import { decodeHeights, heightsFingerprint } from '../lib/planetHeights';

const ROOT = join(__dirname, '..', '..');
const MAPS = join(ROOT, 'public', 'packs', 'base', 'maps');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');

// `supabase/` is gitignored (the public repo is game-only), so GitHub's CI checkout has no
// migrations folder. The guard runs wherever the migrations live, which is where art is processed
// and where `supabase db push` runs; it skips on a checkout without them instead of crashing.
const HAS_MIGRATIONS = existsSync(MIGRATIONS);

const readField = (key: string): unknown => JSON.parse(readFileSync(join(MAPS, `${key}.field.json`), 'utf8'));

describe.skipIf(!HAS_MIGRATIONS)('shipped planet heights (the CI guard)', () => {
  // Read only when the folder exists: a skipped describe still runs its body to collect tests.
  const maps = HAS_MIGRATIONS ? shippedHeightMaps(readField) : [];
  const migrations = parseHeightMigrations(
    (HAS_MIGRATIONS ? readdirSync(MIGRATIONS) : [])
      .filter((f) => f.includes('_planet_heights_'))
      .map((name) => ({ name, text: readFileSync(join(MIGRATIONS, name), 'utf8') })),
  );

  it('every board slot’s map has a heights migration matching the art as the board computes it now', () => {
    const stale = staleHeightMaps(maps, migrations);
    expect(stale, stale.length ? staleHeightsMessage(stale) : '').toEqual([]);
  });

  it('every baked field in the maps folder is on a board slot (art with no planet cannot get heights)', () => {
    const fields = readdirSync(MAPS)
      .filter((f) => f.endsWith('.field.json'))
      .map((f) => f.replace(/\.field\.json$/, ''));
    const assigned = new Set(Object.values(BAKED_SLOTS));
    const orphans = fields.filter((k) => !assigned.has(k));
    expect(
      orphans,
      `These baked planets are not on any board slot, so the heights step skips them: ${orphans.join(', ')}. ` +
        `Add each to BAKED_SLOTS (src/board/bakedPlanets.ts), then run ${BAKE_HEIGHTS_COMMAND}.`,
    ).toEqual([]);
  });

  it('a migration’s stored cells really carry its fingerprint', () => {
    for (const m of maps) {
      const mig = latestHeightMigration(migrations, m.slot, m.mapKey);
      if (!mig) continue; // reported by the first test
      const text = readFileSync(join(MIGRATIONS, mig.file), 'utf8');
      const cells = /'([-0-9,;]+)'\);/.exec(text)?.[1] ?? '';
      expect(heightsFingerprint(decodeHeights(cells)), mig.file).toBe(mig.fingerprint);
    }
  });
});

describe('shippedHeights helpers', () => {
  const map: ShippedMap = {
    slot: 1,
    mapKey: 'magister_test',
    source: 'art',
    cells: [{ q: 0, r: 0, layer: 2, water: false }],
    fingerprint: '1:abcdef01',
    encoded: '0,0,2,0',
  };

  it('reads the calls back out of the SQL it writes', () => {
    const sql = heightsMigrationSql(map, new Date('2026-12-16T00:00:00Z'));
    expect(parseHeightMigrations([{ name: 'x.sql', text: sql }])).toEqual([
      { file: 'x.sql', slot: 1, mapKey: 'magister_test', fingerprint: '1:abcdef01' },
    ]);
    expect(sql).toContain(BAKE_HEIGHTS_COMMAND);
  });

  it('the newest migration for a map wins, in file order', () => {
    const migs = parseHeightMigrations([
      { name: '2_b.sql', text: "select public.store_planet_heights(1, 'k', 'new', '0,0,0,0');" },
      { name: '1_a.sql', text: "select public.store_planet_heights(1, 'k', 'old', '0,0,0,0');" },
    ]);
    expect(latestHeightMigration(migs, 1, 'k')?.fingerprint).toBe('new');
    expect(latestHeightMigration(migs, 2, 'k')).toBeNull();
    expect(staleHeightMaps([{ ...map, slot: 1, mapKey: 'k', fingerprint: 'new' }], migs)).toEqual([]);
    expect(staleHeightMaps([{ ...map, slot: 1, mapKey: 'k', fingerprint: 'newer' }], migs)).toHaveLength(1);
  });

  it('names files safely and always after the newest migration', () => {
    expect(heightsMigrationName('20261217000000', 'acra-v2.final')).toBe('20261217000000_planet_heights_acra_v2_final.sql');
    expect(nextMigrationStamp(['20261216105000_x.sql'], new Date('2026-12-17T01:02:03Z'))).toBe('20261217010203');
    expect(nextMigrationStamp(['20301231235959_x.sql'], new Date('2026-12-17T01:02:03Z'))).toBe('20310101000000');
  });

  it('the failure message gives the exact command', () => {
    expect(staleHeightsMessage([map])).toContain('npx vite-node tools/bake-heights.ts');
  });
});
