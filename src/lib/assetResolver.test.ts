import { describe, it, expect } from 'vitest';
import {
  assetEntryByRef,
  assetRefForKey,
  assetRefToUrl,
  isValidAssetRef,
  manifestAssetRefs,
  parseManifest,
  resolveAsset,
  resourceColorForKey,
  type PackManifest,
} from './assetResolver';

const manifest: PackManifest = {
  pack_id: 'base',
  display_name: 'Base World',
  planets: [{ key: 'terra', asset_ref: 'planets/terra' }],
  // Keys mirror the DB primary keys (Title-Case), which is what makes the
  // DB-key → asset_ref link resolve.
  unit_types: [{ key: 'Truck', asset_ref: 'pieces/truck', kind: 'surface' }],
  facility_types: [{ key: 'mine', asset_ref: 'pieces/mine' }],
  settlement_types: [{ key: 'Town', asset_ref: 'pieces/town' }],
};

describe('isValidAssetRef', () => {
  it('accepts lowercase snake_case category/key refs', () => {
    expect(isValidAssetRef('pieces/tank')).toBe(true);
    expect(isValidAssetRef('planets/terra')).toBe(true);
    expect(isValidAssetRef('pieces/heavy_tank')).toBe(true);
    expect(isValidAssetRef('a/b/c')).toBe(true); // nested packs allowed
  });

  it('rejects malformed, empty, or non-string refs', () => {
    expect(isValidAssetRef('tank')).toBe(false); // no category segment
    expect(isValidAssetRef('Pieces/Tank')).toBe(false); // uppercase
    expect(isValidAssetRef('pieces/tank ')).toBe(false); // trailing space
    expect(isValidAssetRef('')).toBe(false);
    expect(isValidAssetRef(null)).toBe(false);
    expect(isValidAssetRef(42)).toBe(false);
    expect(isValidAssetRef('pieces//tank')).toBe(false);
  });

  it('rejects path-traversal and absolute-URL smuggling', () => {
    expect(isValidAssetRef('../secret')).toBe(false);
    expect(isValidAssetRef('pieces/../../etc/passwd')).toBe(false);
    expect(isValidAssetRef('https://evil.example/x')).toBe(false);
    expect(isValidAssetRef('/pieces/tank')).toBe(false);
  });
});

describe('manifestAssetRefs', () => {
  it('collects every asset_ref across categories', () => {
    expect(manifestAssetRefs(manifest)).toEqual(
      new Set(['planets/terra', 'pieces/truck', 'pieces/mine', 'pieces/town']),
    );
  });

  it('handles a manifest with missing categories', () => {
    expect(manifestAssetRefs({ pack_id: 'empty' })).toEqual(new Set());
  });
});

describe('assetRefForKey', () => {
  it('maps a DB type key to its pack asset_ref (exact, Title-Case match)', () => {
    expect(assetRefForKey(manifest, 'unit_types', 'Truck')).toBe('pieces/truck');
    expect(assetRefForKey(manifest, 'settlement_types', 'Town')).toBe('pieces/town');
    expect(assetRefForKey(manifest, 'planets', 'terra')).toBe('planets/terra');
  });

  it('is case-sensitive — a mismatched key gets no art (caller shows fallback)', () => {
    expect(assetRefForKey(manifest, 'unit_types', 'truck')).toBeNull(); // wrong case
    expect(assetRefForKey(manifest, 'unit_types', 'Barge')).toBeNull(); // not in this pack
    expect(assetRefForKey(manifest, 'facility_types', 'Town')).toBeNull(); // wrong category
  });

  it('returns null when the category is absent from the manifest', () => {
    expect(assetRefForKey({ pack_id: 'empty' }, 'unit_types', 'Truck')).toBeNull();
  });
});

describe('resourceColorForKey', () => {
  // One Mine file serves every mine type; the TYPE decides the colour its #FF0D00 marker takes.
  const mines: PackManifest = {
    pack_id: 'base',
    facility_types: [
      { key: 'Gold Mine', asset_ref: 'pieces/mine', resource_color: '#FFEE55' },
      { key: 'Coal Mine', asset_ref: 'pieces/mine', resource_color: '#444746' },
      { key: 'Barn', asset_ref: 'pieces/barn' },
      { key: 'Bad Mine', asset_ref: 'pieces/mine', resource_color: 'gold' },
    ],
  };

  it('gives each type sharing one file its own colour', () => {
    expect(resourceColorForKey(mines, 'facility_types', 'Gold Mine')).toBe('#FFEE55');
    expect(resourceColorForKey(mines, 'facility_types', 'Coal Mine')).toBe('#444746');
  });

  it('is null for a piece with no resource marker, an unknown key, or a malformed colour', () => {
    expect(resourceColorForKey(mines, 'facility_types', 'Barn')).toBeNull();
    expect(resourceColorForKey(mines, 'facility_types', 'Iron Mine')).toBeNull();
    expect(resourceColorForKey(mines, 'unit_types', 'Gold Mine')).toBeNull();
    expect(resourceColorForKey(mines, 'facility_types', 'Bad Mine')).toBeNull();
  });
});

describe('assetRefToUrl', () => {
  it('encodes the packs/<pack_id>/<asset_ref>.glb layout', () => {
    expect(assetRefToUrl('pieces/tank', 'base', '/')).toBe('/packs/base/pieces/tank.glb');
  });

  it('honours a Vite base path without doubling slashes', () => {
    expect(assetRefToUrl('planets/terra', 'base', '/powerpeace/')).toBe(
      '/powerpeace/packs/base/planets/terra.glb',
    );
    // base without a trailing slash still joins cleanly
    expect(assetRefToUrl('pieces/mine', 'base', '/powerpeace')).toBe(
      '/powerpeace/packs/base/pieces/mine.glb',
    );
  });
});

describe('resolveAsset', () => {
  it('resolves a known ref to a URL and flags it known', () => {
    expect(resolveAsset(manifest, 'pieces/truck', '/powerpeace/')).toEqual({
      assetRef: 'pieces/truck',
      url: '/powerpeace/packs/base/pieces/truck.glb',
      known: true,
    });
  });

  it('resolves a well-formed but undeclared ref, flagged not-known', () => {
    const r = resolveAsset(manifest, 'pieces/battleship', '/powerpeace/');
    expect(r).not.toBeNull();
    expect(r).toMatchObject({ known: false, url: '/powerpeace/packs/base/pieces/battleship.glb' });
  });

  it('returns null for a missing/malformed ref (caller shows fallback)', () => {
    expect(resolveAsset(manifest, null, '/')).toBeNull();
    expect(resolveAsset(manifest, undefined, '/')).toBeNull();
    expect(resolveAsset(manifest, 'not a ref', '/')).toBeNull();
    expect(resolveAsset(manifest, '../escape', '/')).toBeNull();
  });
});

describe('parseManifest', () => {
  it('passes through a valid manifest object', () => {
    expect(parseManifest(manifest)).toBe(manifest);
  });

  it('throws on non-objects and missing pack_id', () => {
    expect(() => parseManifest(null)).toThrow(/JSON object/);
    expect(() => parseManifest('nope')).toThrow(/JSON object/);
    expect(() => parseManifest({})).toThrow(/pack_id/);
    expect(() => parseManifest({ pack_id: '' })).toThrow(/pack_id/);
  });
});

// Replacing a piece keeps its filename, so a cached .glb is served forever: the founder was still
// shown the OLD Tier IV factory hours after the new one shipped (2026-12-02). The manifest's `added`
// date rides in the URL so a new file is a new URL.
describe('art versioning', () => {
  const versioned = {
    pack_id: 'base',
    facility_types: [
      { key: 'Tier IV Factory', asset_ref: 'pieces/factory_t4', added: '2026-12-02' },
      { key: 'Military Base', asset_ref: 'pieces/military_base' },
    ],
  };

  it('puts the added date in the URL, so replaced art is refetched', () => {
    expect(resolveAsset(versioned, 'pieces/factory_t4', '/powerpeace/')?.url).toBe(
      '/powerpeace/packs/base/pieces/factory_t4.glb?v=2026-12-02',
    );
  });

  it('leaves the URL alone when the manifest records no date', () => {
    expect(resolveAsset(versioned, 'pieces/military_base', '/powerpeace/')?.url).toBe(
      '/powerpeace/packs/base/pieces/military_base.glb',
    );
  });

  it('changes the URL when the date does — that is the whole point', () => {
    const before = resolveAsset(versioned, 'pieces/factory_t4', '/')?.url;
    const after = resolveAsset(
      { ...versioned, facility_types: [{ key: 'Tier IV Factory', asset_ref: 'pieces/factory_t4', added: '2027-01-09' }] },
      'pieces/factory_t4',
      '/',
    )?.url;
    expect(after).not.toBe(before);
  });

  it('finds the entry that declares a ref, whatever category it is in', () => {
    expect(assetEntryByRef(versioned, 'pieces/factory_t4')?.key).toBe('Tier IV Factory');
    expect(assetEntryByRef(versioned, 'pieces/nothing')).toBeNull();
  });
});

/**
 * The manifest `key` of every other category mirrors a database primary key. Loadouts break that
 * on purpose — "Battleship + ICBM" is a state two `units` rows are in, not a type — so they are
 * kept in their own array. These pin the two halves of that bargain: their art still resolves and
 * is still declared, but a loadout key can never be mistaken for a type.
 */
describe('loadouts', () => {
  const withLoadout: PackManifest = {
    pack_id: 'test',
    unit_types: [{ key: 'Battleship', asset_ref: 'pieces/battleship' }],
    loadouts: [{ key: 'Battleship + ICBM', asset_ref: 'pieces/battleship_icbm' }],
  };

  it('never resolves a loadout key as a unit type', () => {
    expect(assetRefForKey(withLoadout, 'unit_types', 'Battleship + ICBM')).toBeNull();
  });

  it('counts loadout art as declared, so the pack audit does not call the file an orphan', () => {
    expect(manifestAssetRefs(withLoadout)).toContain('pieces/battleship_icbm');
  });

  it('finds the entry by ref, so the demo page can show its provenance', () => {
    expect(assetEntryByRef(withLoadout, 'pieces/battleship_icbm')?.key).toBe('Battleship + ICBM');
  });
});
