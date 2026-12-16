/**
 * shippedHeights.ts — the cell heights of every map the board ships, and the migrations that
 * carry them to the database.
 *
 * Founder, 2026-12-16: "we have to auto save these. as soon as new planet art is given, this should
 * be a step in processing it. dont rely on host." So heights are a STEP OF ART PROCESSING:
 *
 *   new planet .glb → tools/bake-planet.ts → public/packs/base/maps/<key>.field.json
 *                   → tools/bake-heights.ts → supabase/migrations/<ts>_planet_heights_<key>.sql
 *                   → supabase db push
 *
 * This module is the shared logic of that step: `tools/bake-heights.ts` writes the migrations from
 * it, and `shippedHeights.test.ts` fails CI when the art has moved on without them. Both compute the
 * maps with `src/lib/boardPlanets.ts` — the same code the board runs — so the database holds exactly
 * the heights a player's board shows.
 *
 * Pure apart from the injected file reader: no React, no database.
 */
import { BAKED_SLOTS } from './bakedPlanets';
import { proceduralMapKey } from './labelledMaps';
import { BOARD_SLOTS, bakedBoardPlanet, boardComputedMap, proceduralBoardPlanet } from '../lib/boardPlanets';
import { encodeHeights, heightCells, heightsFingerprint, type HeightCell } from '../lib/planetHeights';

/** The command that brings the heights migrations up to date. Named in every failure message. */
export const BAKE_HEIGHTS_COMMAND = 'npx vite-node tools/bake-heights.ts';

/** One map a board slot settles on, with the heights the board computes for it. */
export interface ShippedMap {
  slot: number;
  mapKey: string;
  source: 'art' | 'procedural';
  cells: HeightCell[];
  fingerprint: string;
  encoded: string;
}

/**
 * Every map the board settles on: each slot's baked art (`BAKED_SLOTS`, read through `readField`),
 * else its procedural planet. `readField(key)` returns the parsed `<key>.field.json`.
 */
export function shippedHeightMaps(readField: (key: string) => unknown): ShippedMap[] {
  return BOARD_SLOTS.map((slot) => {
    const key = BAKED_SLOTS[slot];
    const planet = key ? bakedBoardPlanet(readField(key)) : proceduralBoardPlanet(slot);
    const cells = heightCells(boardComputedMap(planet, slot));
    return {
      slot,
      mapKey: key ?? proceduralMapKey(slot),
      source: key ? 'art' : 'procedural',
      cells,
      fingerprint: heightsFingerprint(cells),
      encoded: encodeHeights(cells),
    } satisfies ShippedMap;
  });
}

/** A heights migration already written: which slot and map it stores, with what fingerprint. */
export interface HeightMigration {
  file: string;
  slot: number;
  mapKey: string;
  fingerprint: string;
}

const CALL = /store_planet_heights\(\s*(\d+)\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g;

/** Every `store_planet_heights(slot, 'key', 'fingerprint', …)` call in these migration files. */
export function parseHeightMigrations(files: readonly { name: string; text: string }[]): HeightMigration[] {
  const out: HeightMigration[] = [];
  for (const f of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    for (const m of f.text.matchAll(CALL)) {
      out.push({ file: f.name, slot: Number(m[1]), mapKey: m[2], fingerprint: m[3] });
    }
  }
  return out;
}

/** The migration that last stored this slot's map (migrations run in file-name order). */
export function latestHeightMigration(migrations: readonly HeightMigration[], slot: number, mapKey: string): HeightMigration | null {
  let latest: HeightMigration | null = null;
  for (const m of migrations) if (m.slot === slot && m.mapKey === mapKey) latest = m;
  return latest;
}

/** The maps whose latest heights migration is missing or carries another fingerprint. */
export function staleHeightMaps(maps: readonly ShippedMap[], migrations: readonly HeightMigration[]): ShippedMap[] {
  return maps.filter((m) => latestHeightMigration(migrations, m.slot, m.mapKey)?.fingerprint !== m.fingerprint);
}

/** `<stamp>_planet_heights_<key>.sql` — a key reduced to what a file name may hold. */
export function heightsMigrationName(stamp: string, mapKey: string): string {
  return `${stamp}_planet_heights_${mapKey.replace(/[^a-zA-Z0-9_]/g, '_')}.sql`;
}

/** A migration timestamp (UTC, YYYYMMDDHHMMSS) for a date. */
export function migrationStamp(date: Date): string {
  return date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/**
 * The stamp for the next migration: now, or one second after the newest existing migration if
 * that is later (this repo's migrations are dated ahead), so the new file always runs last.
 */
export function nextMigrationStamp(existing: readonly string[], now: Date): string {
  const latest = existing
    .map((name) => /^(\d{14})_/.exec(name)?.[1])
    .filter((s): s is string => !!s)
    .sort()
    .pop();
  const candidate = migrationStamp(now);
  if (!latest || candidate > latest) return candidate;
  const y = Number(latest.slice(0, 4));
  const mo = Number(latest.slice(4, 6)) - 1;
  const d = Number(latest.slice(6, 8));
  const h = Number(latest.slice(8, 10));
  const mi = Number(latest.slice(10, 12));
  const s = Number(latest.slice(12, 14));
  return migrationStamp(new Date(Date.UTC(y, mo, d, h, mi, s + 1)));
}

/** The SQL of one heights migration. */
export function heightsMigrationSql(map: ShippedMap, generatedAt: Date): string {
  const what = map.source === 'art' ? `the baked art public/packs/base/maps/${map.mapKey}.field.json` : 'the procedural generator';
  return `-- =============================================================================
-- Cell heights for board slot ${map.slot}, map "${map.mapKey}" — GENERATED by ${BAKE_HEIGHTS_COMMAND}.
-- Do not edit by hand: change the art, then re-run the command.
--
-- Founder, 2026-12-16: "we have to auto save these. as soon as new planet art is given, this should
-- be a step in processing it. dont rely on host."
--
-- Source: ${what}, built exactly as the board builds it (src/lib/boardPlanets.ts).
-- ${map.cells.length} cells, fingerprint ${map.fingerprint}. Generated ${generatedAt.toISOString()}.
-- Read by line of sight (20261216105000_line_of_sight.sql). Re-running with the same fingerprint is
-- a no-op; src/board/shippedHeights.test.ts fails CI when the art no longer matches.
-- =============================================================================
select public.store_planet_heights(${map.slot}, '${map.mapKey}', '${map.fingerprint}',
  '${map.encoded}');
`;
}

/** The CI failure text: what is stale, and the exact command to run. */
export function staleHeightsMessage(stale: readonly ShippedMap[]): string {
  const list = stale.map((m) => `slot ${m.slot} "${m.mapKey}" (now ${m.fingerprint})`).join(', ');
  return `Planet heights are missing or out of date for ${list}. The planet art changed without its heights step. Run:\n  ${BAKE_HEIGHTS_COMMAND}\nthen commit the new supabase/migrations/*_planet_heights_*.sql and push it with the art.`;
}
