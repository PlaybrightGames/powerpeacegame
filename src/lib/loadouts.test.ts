import { describe, it, expect } from 'vitest';
import {
  findLoadout,
  isLoadout,
  loadoutParts,
  loadoutSignature,
  loadoutProblem,
  riderCount,
  totalRiders,
  type LoadoutEntry,
} from './loadouts';
import type { AssetEntry, PackManifest } from './assetResolver';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const base = { key: 'X', asset_ref: 'pieces/x' };
const entry = (extra: Record<string, unknown>): AssetEntry => ({ ...base, ...extra });

const satellite: LoadoutEntry = {
  ...base,
  host: 'Missile Satellite',
  riders: [
    { type: 'Defense Radar', count: 1 },
    { type: 'Cruise Missile', count: 2 },
  ],
};

describe('a well-formed loadout', () => {
  it('accepts a single rider', () => {
    expect(loadoutProblem(entry({ host: 'Battleship', riders: [{ type: 'ICBM', count: 1 }] }))).toBeNull();
  });

  it('accepts TWO DIFFERENT riders — the case the old shape could not express', () => {
    // Six of the eight combinations delivered 2026-12-12 carry a radar AND a missile. A single
    // `rider` + `rider_count` pair had no way to say that, which is why this file exists.
    expect(loadoutProblem(satellite)).toBeNull();
    expect(isLoadout(satellite)).toBe(true);
  });

  it('accepts a FACILITY host — a radar hangs on a Military Base, not only on units', () => {
    const e = entry({ host: 'Military Base', riders: [{ type: 'Defense Radar', count: 1 }] });
    expect(loadoutProblem(e)).toBeNull();
  });

  it('lists the host first, then every rider type', () => {
    expect(loadoutParts(satellite)).toEqual(['Missile Satellite', 'Defense Radar', 'Cruise Missile']);
  });

  it('signs a combination by its counts, not just its types', () => {
    // The trap this exists for: "Battleship + 1 Cruise Missile" and "+ 2" name the same two types.
    const one: LoadoutEntry = { ...base, host: 'Battleship', riders: [{ type: 'Cruise Missile', count: 1 }] };
    const two: LoadoutEntry = { ...base, host: 'Battleship', riders: [{ type: 'Cruise Missile', count: 2 }] };
    expect(loadoutParts(one)).toEqual(loadoutParts(two));
    expect(loadoutSignature(one)).not.toBe(loadoutSignature(two));
  });

  it('signs the same combination identically however the riders are ordered', () => {
    const flipped: LoadoutEntry = { ...satellite, riders: [...satellite.riders].reverse() };
    expect(loadoutSignature(flipped)).toBe(loadoutSignature(satellite));
  });

  it('reports how many of each rider, and the total', () => {
    expect(riderCount(satellite, 'Cruise Missile')).toBe(2);
    expect(riderCount(satellite, 'Defense Radar')).toBe(1);
    expect(riderCount(satellite, 'ICBM')).toBe(0);
    expect(totalRiders(satellite)).toBe(3);
  });
});

describe('a malformed loadout is explained, not silently accepted', () => {
  it('needs a host', () => {
    expect(loadoutProblem(entry({ riders: [{ type: 'ICBM', count: 1 }] }))).toMatch(/host/);
    expect(loadoutProblem(entry({ host: '  ', riders: [{ type: 'ICBM', count: 1 }] }))).toMatch(/host/);
  });

  it('needs at least one rider — a host alone is just the piece', () => {
    expect(loadoutProblem(entry({ host: 'Convoy' }))).toMatch(/riders/);
    expect(loadoutProblem(entry({ host: 'Convoy', riders: [] }))).toMatch(/riders/);
  });

  it('needs every rider to name a type', () => {
    expect(loadoutProblem(entry({ host: 'Convoy', riders: [{ count: 1 }] }))).toMatch(/riders\[0\]\.type/);
  });

  it('needs a whole count of at least one', () => {
    for (const count of [0, -1, 1.5, '2', null]) {
      expect(
        loadoutProblem(entry({ host: 'Convoy', riders: [{ type: 'ICBM', count }] })),
        `count ${JSON.stringify(count)} should be rejected`,
      ).toMatch(/count/);
    }
  });

  it('rejects the same rider listed twice, which would under-report the count', () => {
    const e = entry({
      host: 'Convoy',
      riders: [
        { type: 'ICBM', count: 1 },
        { type: 'ICBM', count: 1 },
      ],
    });
    expect(loadoutProblem(e)).toMatch(/repeat/);
    expect(isLoadout(e)).toBe(false);
  });

  it('rejects the OLD single-rider shape, so a half-migrated manifest fails loudly', () => {
    expect(loadoutProblem(entry({ host: 'Battleship', rider: 'ICBM', rider_count: 1 }))).toMatch(/riders/);
  });
});

describe('findLoadout — the art for a host and the riders it carries right now', () => {
  const art = (key: string, host: string, riders: { type: string; count: number }[]): AssetEntry => ({
    key,
    asset_ref: `pieces/${key.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    host,
    riders,
  });
  const manifest: PackManifest = {
    pack_id: 'test',
    loadouts: [
      art('Battleship + 1 Cruise Missile', 'Battleship', [{ type: 'Cruise Missile', count: 1 }]),
      art('Battleship + 2 Cruise Missiles', 'Battleship', [{ type: 'Cruise Missile', count: 2 }]),
      art('Satellite + Radar + ICBM', 'Missile Satellite', [
        { type: 'Defense Radar', count: 1 },
        { type: 'ICBM', count: 1 },
      ]),
      art('Military Base + Defense Radar', 'Military Base', [{ type: 'Defense Radar', count: 1 }]),
      // Malformed: must never be matched, however close it looks.
      { key: 'Broken', asset_ref: 'pieces/broken', host: 'Bomber', riders: [{ type: 'ICBM', count: 0 }] },
    ],
  };

  it('finds the entry whose host and rider COUNTS match exactly', () => {
    expect(findLoadout(manifest, 'Battleship', [{ type: 'Cruise Missile', count: 2 }])?.key).toBe(
      'Battleship + 2 Cruise Missiles',
    );
    expect(findLoadout(manifest, 'Battleship', [{ type: 'Cruise Missile', count: 1 }])?.key).toBe(
      'Battleship + 1 Cruise Missile',
    );
  });

  it('ignores rider order', () => {
    const riders = [
      { type: 'ICBM', count: 1 },
      { type: 'Defense Radar', count: 1 },
    ];
    expect(findLoadout(manifest, 'Missile Satellite', riders)?.key).toBe('Satellite + Radar + ICBM');
  });

  it('finds a FACILITY host the same way', () => {
    expect(findLoadout(manifest, 'Military Base', [{ type: 'Defense Radar', count: 1 }])?.key).toBe(
      'Military Base + Defense Radar',
    );
  });

  it('adds up a rider type listed twice rather than missing the art', () => {
    const split = [
      { type: 'Cruise Missile', count: 1 },
      { type: 'Cruise Missile', count: 1 },
    ];
    expect(findLoadout(manifest, 'Battleship', split)?.key).toBe('Battleship + 2 Cruise Missiles');
  });

  it('is null — draw the host’s own art — for no riders, or a combination nobody drew', () => {
    expect(findLoadout(manifest, 'Battleship', [])).toBeNull();
    expect(findLoadout(manifest, 'Battleship', null)).toBeNull();
    expect(findLoadout(manifest, 'Battleship', [{ type: 'Cruise Missile', count: 3 }])).toBeNull();
    // A subset is not a match: a satellite with only its ICBM is different art.
    expect(findLoadout(manifest, 'Missile Satellite', [{ type: 'ICBM', count: 1 }])).toBeNull();
  });

  it('never matches a malformed entry, a missing host, or a missing manifest', () => {
    expect(findLoadout(manifest, 'Bomber', [{ type: 'ICBM', count: 0 }])).toBeNull();
    expect(findLoadout(manifest, null, [{ type: 'Cruise Missile', count: 1 }])).toBeNull();
    expect(findLoadout(manifest, '', [{ type: 'Cruise Missile', count: 1 }])).toBeNull();
    expect(findLoadout(null, 'Battleship', [{ type: 'Cruise Missile', count: 1 }])).toBeNull();
    expect(findLoadout({ pack_id: 'empty' }, 'Battleship', [{ type: 'Cruise Missile', count: 1 }])).toBeNull();
  });

  it('finds every combination in the REAL pack manifest from its own host and riders', () => {
    // The board will look art up from board_pieces.riders; each entry the artist delivered must be
    // reachable from exactly the state it depicts.
    const real = JSON.parse(
      readFileSync(join(process.cwd(), 'public/packs/base/manifest.json'), 'utf8'),
    ) as PackManifest;
    const entries = (real.loadouts ?? []).filter(isLoadout);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(findLoadout(real, entry.host, entry.riders)?.key, entry.key).toBe(entry.key);
    }
  });
});
