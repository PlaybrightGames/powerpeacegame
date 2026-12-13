import { describe, it, expect } from 'vitest';
import {
  isLoadout,
  loadoutParts,
  loadoutSignature,
  loadoutProblem,
  riderCount,
  totalRiders,
  type LoadoutEntry,
} from './loadouts';
import type { AssetEntry } from './assetResolver';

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
