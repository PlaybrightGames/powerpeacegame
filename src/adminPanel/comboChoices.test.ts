import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import type { PackManifest } from '../lib/assetResolver';
import { isLoadout } from '../lib/loadouts';
import type { HostingCompat } from '../types';
import { comboChoices, comboRefusal, militaryBases, ridersText } from './comboChoices';

// The live hosting_compat table (prod, 2026-12-15) — the same rows src/lib/militaryState.test.ts
// pins — so the filter is tested against the real rules.
const COMPAT: HostingCompat[] = [
  { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
  { rider_type: 'Defense Radar', host_type: 'Missile Satellite', relationship: 'attachment', max_count: 1, exclusive_group: null },
  { rider_type: 'Defense Radar', host_type: 'Convoy', relationship: 'attachment', max_count: 1, exclusive_group: null },
  { rider_type: 'Cruise Missile', host_type: 'Launcher', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Launcher', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Battleship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Battleship', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Missile Satellite', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Missile Satellite', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Bomber', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'ICBM', host_type: 'Bomber', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Command Ship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Convoy', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  // The Nuclear Warhead rides the ICBM's four hosts (20261226045038).
  { rider_type: 'Nuclear Warhead', host_type: 'Launcher', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Nuclear Warhead', host_type: 'Battleship', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Nuclear Warhead', host_type: 'Missile Satellite', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
  { rider_type: 'Nuclear Warhead', host_type: 'Bomber', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
];

// The live unit classes (prod, 2026-12-15); the Nuclear Warhead joined the game 2026-12-25.
const UNIT_TYPES = [
  { unit_type: 'Battleship', class: 'Navy', is_available: true },
  { unit_type: 'Bomber', class: 'Bomber', is_available: true },
  { unit_type: 'Command Ship', class: 'Space Force', is_available: true },
  { unit_type: 'Convoy', class: 'Army', is_available: true },
  { unit_type: 'Missile Satellite', class: 'Space Force', is_available: true },
  { unit_type: 'Cruise Missile', class: 'Projectile', is_available: true },
  { unit_type: 'ICBM', class: 'Projectile', is_available: true },
  { unit_type: 'Defense Radar', class: 'Projectile', is_available: true },
  { unit_type: 'Nuclear Warhead', class: 'Projectile', is_available: true },
  { unit_type: 'Truck', class: 'Trade', is_available: true },
];
const FACILITY_TYPES = [
  { facility_type: 'Military Base', is_available: true },
  { facility_type: 'Launcher', is_available: true },
  { facility_type: 'Asteroid Miner', is_available: false },
];

const entry = (key: string, host: string, riders: { type: string; count: number }[], display_name?: string) => ({
  key,
  asset_ref: 'pieces/combo',
  host,
  riders,
  ...(display_name === undefined ? {} : { display_name }),
});
const manifestOf = (...loadouts: ReturnType<typeof entry>[]): PackManifest => ({ pack_id: 'test', loadouts });

describe('comboRefusal — the trigger rules over a whole rider list', () => {
  it('accepts what hosting_compat allows, counting each rider one at a time', () => {
    expect(comboRefusal(COMPAT, 'Battleship', [{ type: 'Cruise Missile', count: 2 }])).toBeNull();
    expect(
      comboRefusal(COMPAT, 'Missile Satellite', [
        { type: 'Defense Radar', count: 1 },
        { type: 'ICBM', count: 1 },
      ]),
    ).toBeNull();
  });

  it('refuses more than max_count, an unlisted pairing, and two kinds of missile together', () => {
    expect(comboRefusal(COMPAT, 'Convoy', [{ type: 'Cruise Missile', count: 2 }])).toBe(
      'A Convoy can carry at most 1 Cruise Missile.',
    );
    expect(comboRefusal(COMPAT, 'Command Ship', [{ type: 'ICBM', count: 1 }])).toMatch(/ICBM cannot be attached to a Command Ship/);
    expect(
      comboRefusal(COMPAT, 'Battleship', [
        { type: 'Cruise Missile', count: 1 },
        { type: 'ICBM', count: 1 },
      ]),
    ).toMatch(/carries one kind at a time/);
  });
});

describe('comboChoices — what the host is offered', () => {
  it('offers every combination in the REAL pack manifest, each with its display name', () => {
    // The art pack and hosting_compat were drawn from the same art (2026-12-15): every delivered
    // combination must be one the host can hand out. A new loadout the rules refuse fails here.
    const real = JSON.parse(readFileSync(join(process.cwd(), 'public/packs/base/manifest.json'), 'utf8')) as PackManifest;
    const entries = (real.loadouts ?? []).filter(isLoadout);
    const choices = comboChoices(real, UNIT_TYPES, FACILITY_TYPES, COMPAT);
    expect(choices.map((c) => c.key).sort()).toEqual(entries.map((e) => e.key).sort());
    for (const e of entries) {
      expect(choices.find((c) => c.key === e.key)?.label).toBe(e.display_name ?? e.key);
    }
  });

  it('marks the host kind, and lets only a military unit host go into a base', () => {
    const choices = comboChoices(
      manifestOf(
        entry('Battleship + ICBM', 'Battleship', [{ type: 'ICBM', count: 1 }]),
        entry('Launcher + ICBM', 'Launcher', [{ type: 'ICBM', count: 1 }]),
        entry('Military Base + Defense Radar', 'Military Base', [{ type: 'Defense Radar', count: 1 }]),
      ),
      UNIT_TYPES,
      FACILITY_TYPES,
      COMPAT,
    );
    expect(choices.map((c) => [c.key, c.hostKind, c.storable])).toEqual([
      ['Battleship + ICBM', 'unit', true],
      ['Launcher + ICBM', 'facility', false],
      ['Military Base + Defense Radar', 'facility', false],
    ]);
  });

  it('never lets a non-military (Trade) unit host into a base (default D8)', () => {
    const compat: HostingCompat[] = [
      ...COMPAT,
      { rider_type: 'Defense Radar', host_type: 'Truck', relationship: 'attachment', max_count: 1, exclusive_group: null },
    ];
    const [truck] = comboChoices(
      manifestOf(entry('Truck + Defense Radar', 'Truck', [{ type: 'Defense Radar', count: 1 }])),
      UNIT_TYPES,
      FACILITY_TYPES,
      compat,
    );
    expect(truck).toMatchObject({ hostKind: 'unit', storable: false });
  });

  it('hides combinations the rules refuse, tabled or unknown types, and malformed entries', () => {
    const choices = comboChoices(
      manifestOf(
        entry('Convoy + 2 Cruise Missiles', 'Convoy', [{ type: 'Cruise Missile', count: 2 }]), // over max_count
        entry('Command Ship + ICBM', 'Command Ship', [{ type: 'ICBM', count: 1 }]), // no pairing
        entry('Bomber + Nuclear Warhead', 'Bomber', [{ type: 'Nuclear Warhead', count: 1 }]), // tabled rider
        entry('Asteroid Miner + Defense Radar', 'Asteroid Miner', [{ type: 'Defense Radar', count: 1 }]), // tabled host
        entry('Zeppelin + Defense Radar', 'Zeppelin', [{ type: 'Defense Radar', count: 1 }]), // no such type
        entry('Bomber + nothing', 'Bomber', []), // malformed
        entry('Bomber + ICBM', 'Bomber', [{ type: 'ICBM', count: 1 }]),
      ),
      // The warhead is in the game since 2026-12-25; tabled HERE, to show a tabled rider is hidden.
      UNIT_TYPES.map((u) => (u.unit_type === 'Nuclear Warhead' ? { ...u, is_available: false } : u)),
      FACILITY_TYPES,
      COMPAT,
    );
    expect(choices.map((c) => c.key)).toEqual(['Bomber + ICBM']);
  });

  it('leaves the rules to the server while hosting_compat has not been read', () => {
    const choices = comboChoices(
      manifestOf(entry('Command Ship + ICBM', 'Command Ship', [{ type: 'ICBM', count: 1 }])),
      UNIT_TYPES,
      FACILITY_TYPES,
      [],
    );
    expect(choices.map((c) => c.key)).toEqual(['Command Ship + ICBM']);
  });

  it('sorts by label (numbers in order), falls back to the key, and keeps one entry per key', () => {
    const choices = comboChoices(
      manifestOf(
        entry('Bomber + 2 Cruise Missiles', 'Bomber', [{ type: 'Cruise Missile', count: 2 }]),
        entry('Battleship + ICBM', 'Battleship', [{ type: 'ICBM', count: 1 }], 'Battleship with an ICBM'),
        entry('Bomber + 1 Cruise Missile', 'Bomber', [{ type: 'Cruise Missile', count: 1 }], '  '),
        entry('Bomber + 2 Cruise Missiles', 'Bomber', [{ type: 'Cruise Missile', count: 2 }]),
      ),
      UNIT_TYPES,
      FACILITY_TYPES,
      COMPAT,
    );
    expect(choices.map((c) => c.label)).toEqual([
      'Battleship with an ICBM',
      'Bomber + 1 Cruise Missile',
      'Bomber + 2 Cruise Missiles',
    ]);
  });

  it('offers nothing before the manifest has loaded', () => {
    expect(comboChoices(null, UNIT_TYPES, FACILITY_TYPES, COMPAT)).toEqual([]);
    expect(comboChoices({ pack_id: 'empty' }, UNIT_TYPES, FACILITY_TYPES, COMPAT)).toEqual([]);
  });
});

describe('ridersText and militaryBases', () => {
  it('words the riders in the panel’s "n × Type" style', () => {
    expect(ridersText([{ type: 'Cruise Missile', count: 2 }])).toBe('2 × Cruise Missile');
    expect(
      ridersText([
        { type: 'Defense Radar', count: 1 },
        { type: 'Cruise Missile', count: 2 },
      ]),
    ).toBe('1 × Defense Radar and 2 × Cruise Missile');
    expect(
      ridersText([
        { type: 'A', count: 1 },
        { type: 'B', count: 1 },
        { type: 'C', count: 3 },
      ]),
    ).toBe('1 × A, 1 × B and 3 × C');
    expect(ridersText([])).toBe('');
  });

  it('picks only Military Base facilities out of a nation’s pieces', () => {
    const pieces = [
      { kind: 'facility', piece_type: 'Military Base', global_id: 2 },
      { kind: 'facility', piece_type: 'Launcher', global_id: 3 },
      { kind: 'unit', piece_type: 'Military Base', global_id: 4 },
    ];
    expect(militaryBases(pieces).map((p) => p.global_id)).toEqual([2]);
    expect(militaryBases(null)).toEqual([]);
  });
});
