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
import { inspect, redMarkerShare } from '../../tools/inspect-pieces.mjs';
import { resourceColors } from '../styleConstants';
import { parseManifest, type AssetCategory, type AssetEntry } from '../lib/assetResolver';
import { isLoadout, loadoutProblem, loadoutSignature, totalRiders } from '../lib/loadouts';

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
    expect(existsSync(join(PACK, 'pieces/placeholder_craft.glb'))).toBe(false);
  });

  it('ships the Mine as artist art, never again as the box we made', () => {
    // `mine.glb` was our own placeholder until 2026-12-10 and this file guarded its absence. The
    // artist delivered a real Mine (and Pit Mine) on 2026-12-15 under the same name, so — as with
    // the Tank — what is pinned now is whose it is.
    const mines = pieces.filter((e) => e.asset_ref === 'pieces/mine' || e.asset_ref === 'pieces/pit_mine');
    expect(mines.length).toBeGreaterThan(0);
    expect(mines.every((e) => e.source === 'artist')).toBe(true);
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
 * must name a host and riders that ARE real keys, so the parts stay resolvable when the renderer
 * eventually composes them, and a typo cannot sit in the manifest looking plausible.
 *
 * Two things widened on 2026-12-12, both because the art outgrew the old shape:
 *   • RIDERS ARE A LIST. Six of the eight combinations that landed carry a Defense Radar *and* a
 *     missile, which one `rider` field could not say (`src/lib/loadouts.ts`).
 *   • A HOST MAY BE A FACILITY. `Military Base + Defense Radar` hangs a radar on a building.
 */
describe('loadouts', () => {
  const loadouts = manifest.loadouts ?? [];
  const unitKeys = new Set((manifest.unit_types ?? []).map((e) => e.key));
  const facilityKeys = new Set((manifest.facility_types ?? []).map((e) => e.key));

  /**
   * Real type rows the artist has not drawn standalone, so they have no manifest entry of their own.
   *
   * Empty since 2026-12-15, when the standalone Defense Radar landed — until then it existed only in
   * combinations and was listed here. Kept, so the next type that arrives only as a rider is
   * written down rather than quietly skipped.
   */
  const AWAITING_ART = new Set<string>([]);

  it('ships the twenty-one the artist drew, and the five Nuclear Warhead combinations drawn with them', () => {
    // 18 by 2026-12-13, + the three Bomber combinations of 2026-12-15, + 2026-12-25: the warhead uses
    // each ICBM combination's art (same file), so it adds entries and no art.
    expect(loadouts).toHaveLength(26);
    const files = new Set(loadouts.map((e) => e.asset_ref));
    expect(files.size).toBe(21);
  });

  it('keeps the owed-art list honest — a key here must really have no art', () => {
    for (const key of AWAITING_ART) expect(unitKeys).not.toContain(key);
  });

  it.each(loadouts.map((e) => [e.key, e] as const))(
    '%s: is a well-formed host-and-riders combination',
    (_key, entry) => {
      expect(loadoutProblem(entry)).toBeNull();
    },
  );

  it.each(loadouts.map((e) => [e.key, e] as const))(
    '%s: names real parts, and a count the art actually shows',
    (_key, entry) => {
      if (!isLoadout(entry)) throw new Error('not a loadout — the shape test above explains why');
      // The HOST may come from either table: a missile rides a unit, a radar bolts onto a building.
      expect(
        unitKeys.has(entry.host) || facilityKeys.has(entry.host) || AWAITING_ART.has(entry.host),
      ).toBe(true);
      for (const rider of entry.riders) {
        expect(unitKeys.has(rider.type) || AWAITING_ART.has(rider.type)).toBe(true);
        expect([1, 2]).toContain(rider.count);
      }
      // Nothing in the pack shows more than a radar plus a pair of missiles. A bigger number is a
      // manifest claim about art nobody has looked at.
      expect(totalRiders(entry)).toBeLessThanOrEqual(3);
    },
  );

  it('never collides with a type key, so a loadout can not be resolved as a type', () => {
    for (const entry of loadouts) {
      expect(unitKeys).not.toContain(entry.key);
      expect(facilityKeys).not.toContain(entry.key);
    }
  });

  it('no two loadouts describe the same combination', () => {
    // By SIGNATURE, not by parts: x1 and x2 of the same missile are different art for the same
    // two types, and comparing parts alone would call them duplicates.
    const seen = loadouts.filter(isLoadout).map(loadoutSignature);
    expect(new Set(seen).size).toBe(seen.length);
  });
});

/**
 * One Mine model and one Pit Mine model serve every mine type; the colour the art's `#FF0D00`
 * marker becomes is the only thing that tells them apart (`src/board/teamColor.ts`).
 *
 * Founder, 2026-12-15: the colours are the ones the dashboard already shows for each resource;
 * the Iron mines take STEEL's colour (Iron Ore refines into Steel and the list has no Iron); Coal is
 * `#444746`, which is deliberately NOT the dashboard's Coal; and only the mine types the database
 * has get an entry.
 */
describe('mine resource colours', () => {
  const MINE_RESOURCE: Readonly<Record<string, string>> = {
    'Coal Mine': 'Coal',
    'Coal Pit Mine': 'Coal',
    'Copper Mine': 'Copper',
    'Copper Pit Mine': 'Copper',
    'Gold Mine': 'Gold',
    'Iron Mine': 'Steel',
    'Iron Pit Mine': 'Steel',
    'Platinum Mine': 'Platinum',
    'Titanium Mine': 'Titanium',
    'Titanium Pit Mine': 'Titanium',
    'Uranium Mine': 'Uranium',
    'Aluminum Pit Mine': 'Aluminum',
    'Diamond Pit Mine': 'Diamond',
  };
  const COAL = '#444746';
  const mines = (manifest.facility_types ?? []).filter(
    (e) => e.asset_ref === 'pieces/mine' || e.asset_ref === 'pieces/pit_mine',
  );

  it('declares exactly the thirteen mine types the database has', () => {
    expect(mines.map((e) => e.key).sort()).toEqual(Object.keys(MINE_RESOURCE).sort());
  });

  it('puts a Pit Mine on the pit model and a Mine on the shaft model', () => {
    for (const e of mines) {
      expect(e.asset_ref).toBe(/Pit Mine$/.test(e.key) ? 'pieces/pit_mine' : 'pieces/mine');
    }
  });

  it("gives every mine its resource's dashboard colour — Coal excepted", () => {
    for (const e of mines) {
      const resource = MINE_RESOURCE[e.key];
      const want = resource === 'Coal' ? COAL : resourceColors[resource];
      expect(want, `${e.key} → ${resource}`).toBeDefined();
      expect(String(e.resource_color).toLowerCase(), e.key).toBe(want.toLowerCase());
    }
  });

  it('carries the #FF0D00 marker the colour replaces', () => {
    for (const file of ['pieces/mine', 'pieces/pit_mine']) {
      expect(redMarkerShare(join(PACK, `${file}.glb`)), file).toBeGreaterThan(0.05);
    }
  });

  it('is the only kind of piece with a resource colour', () => {
    const others = pieces.filter((e) => !mines.includes(e) && e.resource_color !== undefined);
    expect(others.map((e) => e.key)).toEqual([]);
  });
});
