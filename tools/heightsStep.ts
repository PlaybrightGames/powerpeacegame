/**
 * heightsStep.ts — the HEIGHTS step of planet art processing, as a function.
 *
 * Founder, 2026-12-16: "we have to auto save these. as soon as new planet art is given, this should
 * be a step in processing it. dont rely on host." … and, asked whether the art bake should run it
 * itself: "Yes, chain them".
 *
 * So `tools/bake-planet.ts` calls this at the end of every bake, and `tools/bake-heights.ts` is the
 * same step on its own (after a change to the procedural generator, or with `--check`).
 *
 * For every board slot it builds the planet exactly as the board does (the slot's baked art from
 * `BAKED_SLOTS`, else its procedural planet), takes each cell's ground layer and water flag, and
 * compares the fingerprint with the newest heights migration for that slot and map. Only maps that
 * changed get a new migration; `supabase db push` then ships them.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BAKED_SLOTS } from '../src/board/bakedPlanets';
import {
  BAKE_HEIGHTS_COMMAND,
  heightsMigrationName,
  heightsMigrationSql,
  nextMigrationStamp,
  parseHeightMigrations,
  shippedHeightMaps,
  staleHeightMaps,
} from '../src/board/shippedHeights';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const MAPS_DIR = join(ROOT, 'public', 'packs', 'base', 'maps');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');

export interface HeightsStepResult {
  /** Maps whose heights were missing or out of date (written unless `check`). */
  stale: number;
  /** Migration files written this run. */
  wrote: string[];
  /** Baked fields in the maps folder that no board slot uses, so they get no heights. */
  orphans: string[];
}

export function runHeightsStep({ check = false }: { check?: boolean } = {}): HeightsStepResult {
  if (!existsSync(MIGRATIONS)) {
    throw new Error(
      `heights: ${MIGRATIONS} does not exist. Run this from the full project folder (supabase/ is not in git).`,
    );
  }
  const readField = (key: string): unknown =>
    JSON.parse(readFileSync(join(MAPS_DIR, `${key}.field.json`), 'utf8'));
  const migrationFiles = () => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql'));

  const maps = shippedHeightMaps(readField);
  const existing = parseHeightMigrations(
    migrationFiles()
      .filter((f) => f.includes('_planet_heights_'))
      .map((name) => ({ name, text: readFileSync(join(MIGRATIONS, name), 'utf8') })),
  );
  const stale = staleHeightMaps(maps, existing);

  for (const m of maps) {
    const state = stale.includes(m) ? (check ? 'NEEDS A MIGRATION' : 'writing migration') : 'up to date';
    console.log(`heights: slot ${m.slot}  ${m.mapKey.padEnd(16)} ${String(m.cells.length).padStart(4)} cells  ${state}`);
  }

  const assigned = new Set(Object.values(BAKED_SLOTS));
  const orphans = readdirSync(MAPS_DIR)
    .filter((f) => f.endsWith('.field.json'))
    .map((f) => f.replace(/\.field\.json$/, ''))
    .filter((k) => !assigned.has(k));
  if (orphans.length > 0) {
    console.warn(
      `heights: ⚠ ${orphans.join(', ')} ${orphans.length === 1 ? 'is' : 'are'} not on any board slot, so ` +
        `no heights were made for ${orphans.length === 1 ? 'it' : 'them'}. Add ${orphans.length === 1 ? 'it' : 'each'} ` +
        `to BAKED_SLOTS in src/board/bakedPlanets.ts, then run ${BAKE_HEIGHTS_COMMAND}.`,
    );
  }

  const wrote: string[] = [];
  if (stale.length === 0) {
    console.log('heights: up to date for every map on the board.');
  } else if (check) {
    console.error(`heights: ${stale.length} map(s) need a heights migration. Run: ${BAKE_HEIGHTS_COMMAND}`);
  } else {
    const now = new Date();
    const names = migrationFiles();
    for (const m of stale) {
      const name = heightsMigrationName(nextMigrationStamp(names, now), m.mapKey);
      writeFileSync(join(MIGRATIONS, name), heightsMigrationSql(m, now));
      names.push(name);
      wrote.push(name);
      console.log(`heights: wrote supabase/migrations/${name}`);
    }
    console.log('heights: `npx supabase db push` ships them to the live game.');
  }
  return { stale: stale.length, wrote, orphans };
}

/** True when `path` is inside the maps folder the board (and this step) reads. */
export function isInMapsDir(path: string): boolean {
  return resolve(path).startsWith(resolve(MAPS_DIR) + '/');
}
