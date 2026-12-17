import { describe, expect, it } from 'vitest';
import {
  artName,
  groupLineup,
  groupTitle,
  lineup,
  lineupId,
  missingArt,
  stepIndex,
  type PieceFacts,
  type TypeKey,
} from './pieceLineup';
import type { PackManifest } from '../lib/assetResolver';

const manifest = (over: Partial<PackManifest> = {}): PackManifest => ({
  pack_id: 'base',
  ...over,
});

describe('artName', () => {
  it('reads the art file, not the type key', () => {
    expect(artName('pieces/placeholder_craft')).toBe('Placeholder craft');
  });

  it('survives a ref with no slash', () => {
    expect(artName('truck')).toBe('Truck');
  });
});

describe('lineup', () => {
  it('is empty until the manifest loads', () => {
    expect(lineup(null)).toEqual([]);
  });

  it('carries every label field the demo prints', () => {
    const [piece] = lineup(
      manifest({
        settlement_types: [
          {
            key: 'City',
            display_name: 'City',
            asset_ref: 'pieces/city',
            added: '2026-12-02',
            source: 'artist',
            team_color: true,
            team_color_note: 'almost the whole model',
          },
        ],
      }),
    );
    expect(piece).toEqual({
      key: 'City',
      label: 'City',
      category: 'settlement_types',
      assetRef: 'pieces/city',
      added: '2026-12-02',
      source: 'artist',
      teamColor: true,
      teamColorNote: 'almost the whole model',
      resourceColor: null,
      sharedWith: [],
    });
  });

  it('reports a missing source/date as null rather than inventing one', () => {
    const [piece] = lineup(
      manifest({ unit_types: [{ key: 'Truck', asset_ref: 'pieces/truck' }] }),
    );
    expect(piece.added).toBeNull();
    expect(piece.source).toBeNull();
    expect(piece.teamColor).toBe(false);
    expect(piece.teamColorNote).toBeNull();
    expect(piece.label).toBe('Truck');
  });

  it('draws shared art ONCE and names everything that uses it', () => {
    const pieces = lineup(
      manifest({
        unit_types: [
          { key: 'Transport', asset_ref: 'pieces/placeholder_craft', source: 'in_house' },
          { key: 'Bomber', asset_ref: 'pieces/placeholder_craft', source: 'in_house' },
          { key: 'ICBM', asset_ref: 'pieces/placeholder_craft', source: 'in_house' },
          { key: 'Truck', asset_ref: 'pieces/truck' },
        ],
      }),
    );
    expect(pieces).toHaveLength(2);
    expect(pieces[0].sharedWith).toEqual(['Bomber', 'ICBM']);
    // Not "Transport": the Transport has not been drawn, the placeholder has.
    expect(pieces[0].label).toBe('Placeholder craft');
    expect(pieces[1].sharedWith).toEqual([]);
  });

  it('groups shared art across categories too', () => {
    const pieces = lineup(
      manifest({
        unit_types: [{ key: 'Truck', asset_ref: 'pieces/blob' }],
        facility_types: [{ key: 'Mine', asset_ref: 'pieces/blob' }],
      }),
    );
    expect(pieces).toHaveLength(1);
    expect(pieces[0].sharedWith).toEqual(['Mine']);
  });

  it('gives every mine colour its own entry, though they share one file', () => {
    // Founder, 2026-12-15: "its important to see all the different types of mines so we know they
    // look right". One card for the shared Mine file would show one colour of thirteen.
    const pieces = lineup(
      manifest({
        facility_types: [
          { key: 'Gold Mine', asset_ref: 'pieces/mine', resource_color: '#FFEE55' },
          { key: 'Coal Mine', asset_ref: 'pieces/mine', resource_color: '#444746' },
          { key: 'Coal Pit Mine', asset_ref: 'pieces/pit_mine', resource_color: '#444746' },
        ],
      }),
    );
    expect(pieces.map((p) => [p.key, p.resourceColor, p.sharedWith])).toEqual([
      ['Gold Mine', '#FFEE55', []],
      ['Coal Mine', '#444746', []],
      ['Coal Pit Mine', '#444746', []],
    ]);
    expect(new Set(pieces.map(lineupId)).size).toBe(3);
  });

  it('still shares an entry when the file AND the colour are the same', () => {
    const pieces = lineup(
      manifest({
        facility_types: [
          { key: 'Gold Mine', asset_ref: 'pieces/mine', resource_color: '#FFEE55' },
          { key: 'Gold Mine II', asset_ref: 'pieces/mine', resource_color: '#ffee55' },
        ],
      }),
    );
    expect(pieces).toHaveLength(1);
    expect(pieces[0].sharedWith).toEqual(['Gold Mine II']);
  });

  it('skips entries with no asset_ref instead of drawing nothing at the origin', () => {
    const pieces = lineup(
      manifest({
        facility_types: [
          { key: 'Mine' } as unknown as { key: string; asset_ref: string },
          { key: 'Oil Well', asset_ref: 'pieces/oil_well' },
        ],
      }),
    );
    expect(pieces.map((p) => p.key)).toEqual(['Oil Well']);
  });

  it("keeps the manifest's category order: units, facilities, settlements", () => {
    const pieces = lineup(
      manifest({
        settlement_types: [{ key: 'Town', asset_ref: 'pieces/town' }],
        unit_types: [{ key: 'Truck', asset_ref: 'pieces/truck' }],
        facility_types: [{ key: 'Oil Well', asset_ref: 'pieces/oil_well' }],
      }),
    );
    expect(pieces.map((p) => p.category)).toEqual([
      'unit_types',
      'facility_types',
      'settlement_types',
    ]);
  });
});

describe('missingArt', () => {
  const known: TypeKey[] = [
    { category: 'unit_types', key: 'Truck' },
    { category: 'unit_types', key: 'Bomber' },
    { category: 'unit_types', key: 'Tank' },
    { category: 'facility_types', key: 'Mine' },
  ];

  const pack = manifest({
    unit_types: [
      { key: 'Truck', asset_ref: 'pieces/truck', source: 'artist' },
      { key: 'Bomber', asset_ref: 'pieces/placeholder_craft', source: 'in_house' },
    ],
  });

  it('separates no-art-at-all from placeholder-only', () => {
    expect(missingArt(pack, known)).toEqual({
      none: [
        { category: 'unit_types', key: 'Tank' },
        { category: 'facility_types', key: 'Mine' },
      ],
      placeholder: [{ category: 'unit_types', key: 'Bomber' }],
    });
  });

  it('treats a key in the wrong category as missing', () => {
    // 'Truck' art is declared under unit_types; asking for it as a facility must not find it.
    expect(missingArt(pack, [{ category: 'facility_types', key: 'Truck' }]).none).toHaveLength(1);
  });

  it('does not ask for art for a type tabled for this game', () => {
    // Founder, 2026-12-15: Military Headquarters, Food Processing Plant and Asteroid Miner are out
    // of this playtest, so they owe no art.
    const report = missingArt(pack, [
      { category: 'facility_types', key: 'Asteroid Miner', tabled: true },
      { category: 'facility_types', key: 'Barn', tabled: false },
    ]);
    expect(report.none).toEqual([{ category: 'facility_types', key: 'Barn', tabled: false }]);
  });

  it('reports everything missing when the manifest has not loaded', () => {
    expect(missingArt(null, known).none).toHaveLength(4);
  });

  it('is empty when the pack covers every type', () => {
    expect(missingArt(pack, [{ category: 'unit_types', key: 'Truck' }])).toEqual({
      none: [],
      placeholder: [],
    });
  });
});

const facts = (key: string, over: Partial<PieceFacts> = {}): PieceFacts => ({
  key,
  label: key,
  category: 'facility_types',
  assetRef: `pieces/${key.toLowerCase().replace(/ /g, '_')}`,
  added: '2026-12-03',
  source: 'artist',
  teamColor: false,
  teamColorNote: null,
  resourceColor: null,
  sharedWith: [],
  ...over,
});

describe('groupTitle', () => {
  // Founder, 2026-12-17: "Rename Transport → Space Carrier" — it stays with the other craft.
  it('keeps the Space Carrier with the transport craft', () => {
    expect(groupTitle(facts('Space Carrier'))).toBe('Transport & craft');
  });

  it('puts the four factories in one family', () => {
    for (const k of ['Tier I Factory', 'Tier II Factory', 'Tier III Factory', 'Tier IV Factory']) {
      expect(groupTitle(facts(k))).toBe('Factories');
    }
  });

  it('puts every oil and gas piece together', () => {
    for (const k of [
      'Oil Well',
      'Natural Gas Well',
      'Oil Rig',
      'Natural Gas Driller',
      'Oil Refinery',
      'Natural Gas Refinery',
    ]) {
      expect(groupTitle(facts(k))).toBe('Oil & gas');
    }
  });

  it('reads a power plant as Power even when its fuel is named', () => {
    // 'Gas Power Plant' matches the oil & gas rule too; Power is listed first for exactly this.
    expect(groupTitle(facts('Gas Power Plant'))).toBe('Power');
    expect(groupTitle(facts('Hydro Power Plant'))).toBe('Power');
    expect(groupTitle(facts('Nuclear Power Plant'))).toBe('Power');
  });

  it('files art that has not arrived yet, so the first of a family lands correctly', () => {
    expect(groupTitle(facts('Gold Mine'))).toBe('Mines');
    expect(groupTitle(facts('Diamond Pit Mine'))).toBe('Mines');
    expect(groupTitle(facts('Asteroid Miner'))).toBe('Mines');
    expect(groupTitle(facts('Tier II Research Station'))).toBe('Research');
    expect(groupTitle(facts('Military Headquarters'))).toBe('Military');
  });

  it('groups a settlement by its table, whatever it is called', () => {
    expect(groupTitle(facts('Capital', { category: 'settlement_types' }))).toBe('Settlements');
    expect(groupTitle(facts('City', { category: 'settlement_types' }))).toBe('Settlements');
  });

  it('keeps our own blockouts together rather than filing them by subject', () => {
    // The shared craft blockout's representative key is a warship's, but what matters about it is
    // that we drew it — scattering placeholders hides the one list the artist needs.
    expect(groupTitle(facts('Command Ship', { category: 'unit_types', source: 'in_house' }))).toBe(
      'Made in-house — placeholder',
    );
  });

  it('never drops a piece it has no rule for', () => {
    // Renamed in the DB on 2026-12-10: 'Snow Cell' -> 'Snow Cell Power Plant', which the Power
    // rule (/power plant|reactor/i) now claims. That self-filing is the point of matching on the
    // key rather than a hand-kept list, so assert the move rather than pinning the old home.
    expect(groupTitle(facts('Snow Cell Power Plant'))).toBe('Power');
    expect(groupTitle(facts('Worker', { category: 'unit_types' }))).toBe('Other units');
  });
});

describe('groupLineup', () => {
  const pieces = [
    facts('Truck', { category: 'unit_types' }),
    facts('Tier I Factory'),
    facts('City', { category: 'settlement_types' }),
    facts('Oil Well'),
    facts('Tier II Factory'),
    facts('Command Ship', { category: 'unit_types', source: 'in_house' }),
  ];

  it('collects each family into one group', () => {
    const groups = groupLineup(pieces);
    const factories = groups.find((g) => g.title === 'Factories');
    expect(factories?.pieces.map((p) => p.key)).toEqual(['Tier I Factory', 'Tier II Factory']);
  });

  it('loses nothing: every piece lands in exactly one group', () => {
    const groups = groupLineup(pieces);
    const flat = groups.flatMap((g) => g.pieces.map((p) => p.key));
    expect(flat.sort()).toEqual(pieces.map((p) => p.key).sort());
  });

  it('omits families with no art rather than drawing empty rows', () => {
    expect(groupLineup(pieces).map((g) => g.title)).not.toContain('Mines');
  });

  it('shows our own placeholders last, after everything the artist drew', () => {
    const titles = groupLineup(pieces).map((g) => g.title);
    expect(titles[titles.length - 1]).toBe('Made in-house — placeholder');
  });

  it('is empty for an empty lineup', () => {
    expect(groupLineup([])).toEqual([]);
  });
});

describe('stepIndex', () => {
  it('walks forward and back', () => {
    expect(stepIndex(0, 1, 5)).toBe(1);
    expect(stepIndex(3, -1, 5)).toBe(2);
  });

  it('wraps at both ends, so the arrows never dead-end', () => {
    expect(stepIndex(4, 1, 5)).toBe(0);
    expect(stepIndex(0, -1, 5)).toBe(4);
  });

  it('survives an empty lineup instead of returning NaN', () => {
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

/**
 * Loadouts (a host carrying riders) are drawn in the lineup but are NOT database type keys.
 * Both halves matter: they must be visible, and they must group together rather than scattering
 * into Military — every one of their names contains "missile" or "icbm", so the Military rule
 * would otherwise claim them and you could not see which combinations the pack covers.
 */
describe('loadouts in the lineup', () => {
  const loadout = (key: string): PieceFacts => ({
    key,
    label: key,
    category: 'loadouts',
    assetRef: 'pieces/x',
    added: '2026-12-11',
    source: 'artist',
    teamColor: true,
    teamColorNote: null,
    resourceColor: null,
    sharedWith: [],
  });

  it('keeps carried combinations in their own family, not Military', () => {
    expect(groupTitle(loadout('Battleship + 2 Cruise Missiles'))).toBe(
      'Loadouts — carried combinations',
    );
    expect(groupTitle(loadout('Launcher + ICBM'))).toBe('Loadouts — carried combinations');
  });

  it('still files the single pieces those names contain under Military', () => {
    expect(groupTitle(facts('Cruise Missile'))).toBe('Military');
    expect(groupTitle(facts('Battleship'))).toBe('Military');
  });

  it('draws them, so a combination the artist sent can be seen on the demo page', () => {
    const manifest = {
      pack_id: 'test',
      unit_types: [{ key: 'Battleship', asset_ref: 'pieces/battleship' }],
      loadouts: [{ key: 'Battleship + ICBM', asset_ref: 'pieces/battleship_icbm' }],
    };
    expect(lineup(manifest).map((p) => p.assetRef)).toEqual([
      'pieces/battleship',
      'pieces/battleship_icbm',
    ]);
  });
});
