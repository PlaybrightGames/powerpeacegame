/**
 * The manifest tells the artist what we think their art contains. This checks that it is true.
 *
 * `/piece-demo` states, per piece, whether it has a recolourable team region, when it arrived and
 * whether we made it ourselves — the founder asked for exactly that so the artist can see what is
 * still owed (2026-12-02). Those are claims in `manifest.json`, and a claim nobody checks drifts the
 * moment art is re-exported: a piece whose `#CCCCCC` was dropped would still be advertised as
 * recolourable, and the artist would be told a job was done.
 *
 * So the team-colour flag is re-measured from the shipped `.glb` on every test run, by the same tool
 * that generates it (`tools/inspect-pieces.mjs`). If this fails, run that tool and update the
 * manifest — the art is the truth, not the manifest.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { inspect } from '../../tools/inspect-pieces.mjs';
import { parseManifest, type AssetCategory, type AssetEntry } from '../lib/assetResolver';

const PACK = join(process.cwd(), 'public/packs/base');
const manifest = parseManifest(JSON.parse(readFileSync(join(PACK, 'manifest.json'), 'utf8')));

const CATEGORIES: readonly AssetCategory[] = [
  'unit_types',
  'facility_types',
  'settlement_types',
  'loadouts',
];
const pieces: AssetEntry[] = CATEGORIES.flatMap((c) => manifest[c] ?? []);
const fileFor = (entry: AssetEntry) => join(PACK, `${entry.asset_ref}.glb`);

describe('the pack manifest describes the art it actually ships', () => {
  it('declares some pieces at all', () => {
    expect(pieces.length).toBeGreaterThan(5);
  });

  it.each(pieces.map((e) => [e.key, e] as const))('%s: the .glb is there', (_key, entry) => {
    expect(existsSync(fileFor(entry))).toBe(true);
  });

  it.each(pieces.map((e) => [e.key, e] as const))(
    '%s: team_color matches the art',
    (_key, entry) => {
      // Measured, not remembered: the marker can be a material base colour or texture pixels.
      expect(entry.team_color).toBe(inspect(fileFor(entry)).hasMarker);
    },
  );

  it.each(pieces.map((e) => [e.key, e] as const))(
    '%s: says when it arrived and where it came from',
    (_key, entry) => {
      // `added` doubles as the cache-busting version in the asset URL, so a missing one means a
      // replaced piece can be served stale forever.
      expect(entry.added).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.source).toMatch(/^(artist|in_house)$/);
    },
  );

  it('still admits which pieces are our own placeholders', () => {
    // Every remaining in-house piece must look like one: no team colour it cannot honour, and
    // small enough that nobody mistakes it for art. If an entry is ever relabelled `in_house`
    // rather than replaced, this is what notices.
    //
    // The pack reached zero in_house pieces on 2026-12-10, when the founder had `mine.glb` and
    // `placeholder_craft.glb` deleted. That makes the loop below vacuous, so the real guard is now
    // the next test: zero is a state to hold, not a coincidence to rely on.
    const ours = pieces.filter((e) => e.source === 'in_house');
    for (const entry of ours) expect(entry.team_color).toBe(false);
    expect(ours.every((e) => inspect(fileFor(e)).triangles < 500)).toBe(true);
  });

  it('ships no placeholder of our own, so the missing list is what the artist is owed', () => {
    // The founder's standing call, applied to the Tank (2026-12-02) and then to `mine` and
    // `placeholder_craft` (2026-12-10): a box we made is worse than no art, because art that
    // exists stops the type appearing in `/piece-demo`'s "pieces we don't have" list and the
    // artist is never told it is outstanding. A type with no art draws nothing and says so.
    expect(pieces.filter((e) => e.source === 'in_house')).toEqual([]);
    expect(existsSync(join(PACK, 'pieces/mine.glb'))).toBe(false);
    expect(existsSync(join(PACK, 'pieces/placeholder_craft.glb'))).toBe(false);
  });

  it('ships the Tank as artist art, never again as the box we made', () => {
    // The in-house Tank blockout was deleted at the founder's instruction (2026-12-02) and this
    // guarded its absence. The artist delivered a real Tank on 2026-12-10, so the file is back and
    // the guard now pins what actually mattered: it is the artist's, not ours. `source: in_house`
    // here would mean the blockout had crept back in under the same name.
    const tank = pieces.find((e) => e.key === 'Tank');
    expect(tank).toBeDefined();
    expect(tank?.source).toBe('artist');
    expect(existsSync(join(PACK, 'pieces/tank.glb'))).toBe(true);
  });
});

/**
 * Loadouts are the one category whose `key` is NOT a database primary key (see `PackManifest`),
 * so the usual "the key exists in the DB" check cannot guard them. These do instead: a loadout
 * must name a host and rider that ARE real keys, so the pair stays resolvable when the renderer
 * eventually composes them, and a typo cannot sit in the manifest looking plausible.
 */
describe('loadouts', () => {
  const loadouts = manifest.loadouts ?? [];
  const unitKeys = new Set((manifest.unit_types ?? []).map((e) => e.key));

  /**
   * A real `unit_types` row the artist has not drawn yet, so it has no manifest entry of its own.
   * Launcher is here because all three Launcher files the artist sent carry a missile — the bare
   * 31,164-triangle cannon is inside them (node `newcannon.002`) but was never exported alone.
   * Remove this the day a standalone Launcher lands; the guard below fails if you forget.
   */
  const AWAITING_ART = new Set(['Launcher']);

  it('ships the six the artist drew', () => {
    expect(loadouts).toHaveLength(6);
  });

  it('keeps the owed-art list honest — a key here must really have no art', () => {
    for (const key of AWAITING_ART) expect(unitKeys).not.toContain(key);
  });

  it.each(loadouts.map((e) => [e.key, e] as const))(
    '%s: names a real host and rider, and a count the art actually shows',
    (_key, entry) => {
      for (const part of [entry.host, entry.rider]) {
        expect(unitKeys.has(part as string) || AWAITING_ART.has(part as string)).toBe(true);
      }
      expect([1, 2]).toContain(entry.rider_count);
    },
  );

  it('never collides with a unit type key, so a loadout can not be resolved as a type', () => {
    for (const entry of loadouts) expect(unitKeys).not.toContain(entry.key);
  });
});
