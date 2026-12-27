import { describe, it, expect } from 'vitest';
import { energySources, energyTargets, SNOW_CELL_TYPE } from './energyTransfer';

// Founder, 2026-12-26: energy moves freely between pieces on the same planet; only energy from a
// Snow Cell Power Plant may go to another planet.
const settlements = [
  { global_id: 1, owner_nation: 'A', name: 'Astra', settlement_type: 'Capital', planet_id: 'acra', energy: 5000 },
  { global_id: 2, owner_nation: 'A', name: 'Shelf', settlement_type: 'Town', planet_id: null, energy: 900 },
  { global_id: 3, owner_nation: 'A', name: 'Empty', settlement_type: 'Town', planet_id: 'acra', energy: 0 },
  { global_id: 4, owner_nation: 'B', name: 'Theirs', settlement_type: 'Town', planet_id: 'acra', energy: 700 },
];
const facilities = [
  { global_id: 11, owner_nation: 'A', facility_type: SNOW_CELL_TYPE, type_id: 1, planet_id: 'acra', energy: 300 },
  { global_id: 12, owner_nation: 'A', facility_type: 'Coal Power Plant', type_id: 2, custom_name: 'Old Smoky', planet_id: 'acra', energy: 8000 },
];
const board = [
  { kind: 'settlement', id: 1, nation: 'A', type_key: 'Capital', type_id: 1, planet_id: 'acra' },
  { kind: 'settlement', id: 4, nation: 'B', type_key: 'Town', type_id: 7, planet_id: 'acra' },
  { kind: 'settlement', id: 5, nation: 'C', type_key: 'City', type_id: 2, planet_id: 'magister' },
  { kind: 'facility', id: 11, nation: 'A', type_key: SNOW_CELL_TYPE, type_id: 1, planet_id: 'acra' },
  { kind: 'facility', id: 13, nation: 'B', type_key: 'Launcher', type_id: 1, planet_id: 'acra' },
  { kind: 'unit', id: 20, nation: 'B', type_key: 'Truck', type_id: 1, planet_id: 'acra' },
  { kind: 'facility', id: 14, nation: 'B', type_key: 'Barn', type_id: 3, planet_id: null },
];
const names = (id: string) => ({ acra: 'Acra', magister: 'Magister' })[id] ?? id;
const noResources = new Set(['Launcher']);

describe('energySources', () => {
  it('lists only your own pieces on the board that hold energy, most first', () => {
    expect(energySources('A', settlements, facilities).map((s) => [s.id, s.label, s.crossPlanet])).toEqual([
      [12, 'Old Smoky (Coal Power Plant #2)', false],
      [1, 'Astra', false],
      [11, 'Snow Cell Power Plant #1', true],
    ]);
  });
  it('has nothing without a nation', () => {
    expect(energySources(null, settlements, facilities)).toEqual([]);
  });
});

describe('energyTargets', () => {
  const sources = energySources('A', settlements, facilities);
  const capital = sources.find((s) => s.id === 1)!;
  const snow = sources.find((s) => s.id === 11)!;

  it('offers every settlement and facility on the same planet, yours first — never itself, units, Launchers or unplaced pieces', () => {
    expect(energyTargets(capital, board, 'A', noResources, names).map((t) => t.label)).toEqual([
      `Yours · ${SNOW_CELL_TYPE} #1`,
      'Nation B · Town #7',
    ]);
  });
  it('lets a Snow Cell Power Plant reach other planets, naming them', () => {
    expect(energyTargets(snow, board, 'A', noResources, names).map((t) => t.label)).toEqual([
      'Yours · Capital #1 · Acra',
      'Nation B · Town #7 · Acra',
      'Nation C · City #2 · Magister',
    ]);
  });
  it('offers nothing before a source is chosen', () => {
    expect(energyTargets(null, board, 'A', noResources, names)).toEqual([]);
  });
});
