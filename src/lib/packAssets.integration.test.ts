/**
 * Integration guard for the "base" art pack: the game entities we ship art for
 * must resolve, through the real `manifest.json`, to `.glb` files that actually
 * exist on disk. This catches the two ways the DB→art link silently breaks:
 *   1. a manifest `key` drifting from the DB primary key (Title-Case), or
 *   2. an `asset_ref` pointing at a `.glb` that isn't in the pack.
 *
 * The DB keys below are the live `unit_types.unit_type` / `facility_types
 * .facility_type` / `settlement_types.settlement_type` values (units and
 * settlements checked against prod 2026-08-13, the four factories 2026-09-09,
 * the rest 2026-12-02). If the DB renames a type, this test should fail until
 * the manifest is re-aligned — the Roman numerals in "Tier III Factory" are
 * exactly the kind of key that drifts silently.
 *
 * Only pieces with their OWN art are listed by hand. Placeholders are not: nine
 * flyers shared one blockout, each named for its unit, and when they collapsed
 * onto one `pieces/placeholder_craft` this list broke for no reason anyone cared
 * about. The on-disk sweep below covers every entry the manifest declares, so a
 * placeholder's file is still checked — just not its churn-prone name.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  assetRefForKey,
  assetRefToUrl,
  manifestAssetRefs,
  parseManifest,
  type AssetCategory,
} from './assetResolver';

// Anchored at the project root (vitest's cwd), so it doesn't depend on how the
// test module's own URL is rewritten by the transform.
const packDir = join(process.cwd(), 'public', 'packs', 'base');
const manifest = parseManifest(
  JSON.parse(readFileSync(join(packDir, 'manifest.json'), 'utf8')),
);

/** DB key → (category, expected asset_ref) for every piece this pack ships. */
const LINKED_PIECES: Array<[AssetCategory, string, string]> = [
  ['unit_types', 'Truck', 'pieces/truck'],
  ['unit_types', 'Barge', 'pieces/barge'],
  ['settlement_types', 'Town', 'pieces/town'],
  ['settlement_types', 'City', 'pieces/city'],
  ['facility_types', 'Tier I Factory', 'pieces/factory_t1'],
  ['facility_types', 'Tier II Factory', 'pieces/factory_t2'],
  ['facility_types', 'Tier III Factory', 'pieces/factory_t3'],
  ['facility_types', 'Tier IV Factory', 'pieces/factory_t4'],
  ['facility_types', 'Hydro Power Plant', 'pieces/hydro_power_plant'],
  ['facility_types', 'Oil Well', 'pieces/oil_well'],
  ['facility_types', 'Natural Gas Well', 'pieces/natural_gas_well'],
  ['facility_types', 'Oil Rig', 'pieces/oil_rig'],
  ['facility_types', 'Natural Gas Driller', 'pieces/natural_gas_driller'],
];

describe('base pack ↔ DB link', () => {
  it.each(LINKED_PIECES)('%s "%s" resolves to %s in the manifest', (category, dbKey, ref) => {
    expect(assetRefForKey(manifest, category, dbKey)).toBe(ref);
  });

  // EVERY declared ref, not just the hand-listed ones: a file that is in the manifest and not in
  // the pack is a magenta fallback on the board, whatever entity points at it.
  it.each([...manifestAssetRefs(manifest)].map((ref) => [ref] as const))(
    '%s → a .glb file that exists on disk',
    (ref) => {
      // assetRefToUrl encodes packs/<id>/<ref>.glb (+ a ?v= cache-buster, which is a URL concern
      // and not part of the path); strip both to get the path within the pack dir.
      const rel = assetRefToUrl(ref, 'base', '/').replace('/packs/base/', '').split('?')[0];
      expect(existsSync(join(packDir, rel))).toBe(true);
    },
  );
});

/**
 * Wider net than the DB-linked pieces above: *everything* the manifest declares
 * — planets included — must be a file that's actually in the pack. Planet art is
 * iterated by dropping new `.glb`s in, and a manifest entry whose file was
 * renamed or never copied fails silently at runtime (the renderer just shows its
 * placeholder), so it's worth catching here instead.
 */
describe('every declared asset_ref is a file in the pack', () => {
  const declared = [...manifestAssetRefs(manifest)];

  it('declares at least the planets and pieces we ship', () => {
    expect(declared.length).toBeGreaterThan(0);
  });

  it.each(declared)('%s → a .glb file that exists on disk', (ref) => {
    const rel = assetRefToUrl(ref, 'base', '/').replace('/packs/base/', '');
    expect(existsSync(join(packDir, rel))).toBe(true);
  });
});

/**
 * The other direction: a `.glb` sitting in the pack that **nothing declares**.
 *
 * The manifest-to-disk sweeps above catch an entry whose file is missing. They say nothing about
 * a file nobody wired up, which is the likelier mistake and a silent one — the art is copied in,
 * the manifest edit is forgotten, and the piece simply never appears on `/piece-demo` or the
 * board. "This should happen for every new piece" (founder, 2026-12-03), so it is a test rather
 * than a habit.
 *
 * Adding art is still the two steps it always was — drop the file in, name it in the manifest —
 * and this fails until the second one is done.
 */
describe('every piece file in the pack is declared', () => {
  /**
   * Known orphans, kept deliberately — currently none.
   *
   * `mine.glb` sat here because it predated the facility list and matched no `facility_types` key,
   * which was question G3 in `ART_QUESTIONS.md`. The founder answered it on 2026-12-10 by having
   * the file deleted, so the allowance is empty again and every piece on disk must be declared.
   * Keep the set rather than deleting it: a named exception is what lets this test catch the NEXT
   * orphan instead of being switched off.
   */
  const UNDECLARED = new Set<string>();

  const declared = manifestAssetRefs(manifest);
  const onDisk = readdirSync(join(packDir, 'pieces'))
    .filter((f) => f.endsWith('.glb'))
    .map((f) => `pieces/${f.replace(/\.glb$/, '')}`);

  it('finds the pieces directory', () => {
    expect(onDisk.length).toBeGreaterThan(0);
  });

  it.each(onDisk)('%s is named in manifest.json', (ref) => {
    if (UNDECLARED.has(ref)) return;
    expect(declared.has(ref)).toBe(true);
  });

  it('does not keep an exception for art that has since been wired up', () => {
    // An exception left behind after the question is settled is how this list rots.
    for (const ref of UNDECLARED) expect(declared.has(ref)).toBe(false);
  });
});
