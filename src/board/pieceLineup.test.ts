import { describe, expect, it } from 'vitest';
import { artName, lineup, missingArt, type TypeKey } from './pieceLineup';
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
