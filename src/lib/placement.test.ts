import { describe, it, expect } from 'vitest';
import { isBuildable, canPlace, cellKey, buildOwnedLand, isCoastal, activeBuildRights } from './placement';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { hexesInRange } from './hex';
import type { TerrainType } from './terrain';

// A flat disc that's plain everywhere except a ring of ocean and one mountain spike.
function map(): PlanetMap {
  const tiles = hexesInRange(3).map(({ q, r }) => {
    let type: TerrainType = 'plain';
    let layer = 0;
    if (q === 3 || r === 3) type = 'ocean'; // an edge of water
    if (q === 1 && r === 0) { type = 'mountain'; layer = 2; }
    return { q, r, height: layer, layer, type };
  });
  return loadPlanetMap({ planetId: 'test', tiles });
}

describe('isBuildable', () => {
  const m = map();
  it('allows building on land, not on water', () => {
    expect(isBuildable(m, 0, 0)).toBe(true); // plain
    expect(isBuildable(m, 3, 0)).toBe(false); // ocean
  });

  it('respects a custom non-buildable list (e.g. no mountains)', () => {
    expect(isBuildable(m, 1, 0)).toBe(true); // mountain buildable by default
    expect(isBuildable(m, 1, 0, { nonBuildableTypes: ['ocean', 'space', 'mountain'] })).toBe(false);
  });

  it('rejects too-steep ground when a maxSlope is set', () => {
    // (0,0) sits next to the layer-2 mountain (1,0): slope 2 > maxSlope 1
    expect(isBuildable(m, 0, 0, { maxSlope: 1 })).toBe(false);
    // a plain cell away from the spike is fine
    expect(isBuildable(m, -2, 0, { maxSlope: 1 })).toBe(true);
  });

  it('is false off the map', () => {
    expect(isBuildable(m, 9, 9)).toBe(false);
  });
});

describe('canPlace', () => {
  const m = map();

  it('allows an empty, buildable cell', () => {
    expect(canPlace(0, 0, { map: m })).toEqual({ ok: true });
  });

  it('reports the first failing reason', () => {
    expect(canPlace(9, 9, { map: m })).toEqual({ ok: false, reason: 'off-map' });
    expect(canPlace(3, 0, { map: m })).toEqual({ ok: false, reason: 'unbuildable-terrain' });
    expect(canPlace(0, 0, { map: m, occupied: new Set([cellKey(0, 0)]) })).toEqual({
      ok: false,
      reason: 'occupied',
    });
  });

  it('enforces a land gate when supplied', () => {
    const mine = (q: number) => q <= 0; // my land is the q<=0 half
    expect(canPlace(-1, 0, { map: m, onOwnLand: mine })).toEqual({ ok: true });
    expect(canPlace(2, 0, { map: m, onOwnLand: mine })).toEqual({
      ok: false,
      reason: 'not-your-land',
    });
  });
});

describe('buildOwnedLand', () => {
  // The host paints owners cell by cell; `null` is land nobody has claimed.
  const painted = (owners: Record<string, string | null>) => (q: number, r: number) =>
    Object.prototype.hasOwnProperty.call(owners, `${q},${r}`) ? owners[`${q},${r}`] : null;

  it('allows your own painted land and refuses another nation’s', () => {
    const onOwnLand = buildOwnedLand({ nationId: 'A', cellOwner: painted({ '0,0': 'A', '1,0': 'B' }) });
    expect(onOwnLand(0, 0)).toBe(true);
    expect(onOwnLand(1, 0)).toBe(false);
  });

  it('treats unpainted land as open to all — the founder’s 2026-12-14 ruling', () => {
    const onOwnLand = buildOwnedLand({ nationId: 'A', cellOwner: painted({ '1,0': 'B' }) });
    expect(onOwnLand(5, 5)).toBe(true); // never painted, so nobody's
  });

  it('opens every cell when the planet has no painted set at all', () => {
    // This is what keeps placement working before the host has painted anything.
    expect(buildOwnedLand({ nationId: 'A' })(99, 99)).toBe(true);
  });

  it('opens a frontier body (the moon) to everyone', () => {
    const onOwnLand = buildOwnedLand({
      nationId: 'A',
      frontier: true,
      cellOwner: painted({ '0,0': 'B' }),
    });
    expect(onOwnLand(0, 0)).toBe(true);
  });

  it('lets a build-rights grant through on another nation’s land', () => {
    const cellOwner = painted({ '1,0': 'B', '2,0': 'B' });
    const onOwnLand = buildOwnedLand({ nationId: 'A', cellOwner, buildRights: [{ from: 'B', planetId: null, q: 1, r: 0, piece: null }] });
    expect(onOwnLand(1, 0)).toBe(true);  // granted
    expect(onOwnLand(2, 0)).toBe(false); // B's land, no grant for this cell
  });

  it('does not let a build right stand in for ownership elsewhere', () => {
    // A grant is per-cell. Holding one must not open the rest of that nation's territory.
    const onOwnLand = buildOwnedLand({
      nationId: 'A',
      cellOwner: () => 'B',
      buildRights: [{ from: 'B', planetId: null, q: 0, r: 0, piece: null }],
    });
    expect(onOwnLand(0, 0)).toBe(true);
    expect(onOwnLand(0, 1)).toBe(false);
  });
});

describe('isCoastal (founder, 2026-12-17: "coast required does mean shoreline")', () => {
  const m = map();
  it('is land with water beside it', () => {
    expect(isCoastal(m, 2, 0)).toBe(true); // plain, next to the (3,0) ocean
    expect(isCoastal(m, 0, 0)).toBe(false); // inland
    expect(isCoastal(m, 3, 0)).toBe(false); // the water itself
    expect(isCoastal(m, 9, 9)).toBe(false); // off the map
  });

  it('turns a coast-only piece away from an inland cell', () => {
    expect(canPlace(0, 0, { map: m, requiresCoast: true })).toEqual({ ok: false, reason: 'not-coast' });
    expect(canPlace(2, 0, { map: m, requiresCoast: true })).toEqual({ ok: true });
    expect(canPlace(0, 0, { map: m })).toEqual({ ok: true });
  });
});

// Founder, 2026-12-17: the builder asks, naming its own piece, and the right covers only that piece.
describe('build rights by landowner, place and piece', () => {
  const cellOwner = () => 'B';
  const anywhere = { from: 'B', planetId: null, q: null, r: null, piece: null };
  const forMill = { ...anywhere, piece: { kind: 'facility', id: 7 } };

  it('lets a right naming no cell cover all of the landowner’s land, on any planet', () => {
    const onOwnLand = buildOwnedLand({ nationId: 'A', cellOwner, buildRights: [anywhere], planetId: 'p1' });
    expect(onOwnLand(4, -2)).toBe(true);
  });

  it('only covers the landowner who granted it', () => {
    const onOwnLand = buildOwnedLand({ nationId: 'A', cellOwner: () => 'C', buildRights: [anywhere] });
    expect(onOwnLand(0, 0)).toBe(false);
  });

  it('lets a right locked to one piece cover that piece only', () => {
    const with7 = buildOwnedLand({ nationId: 'A', cellOwner, buildRights: [forMill], piece: { kind: 'facility', id: 7 } });
    const with8 = buildOwnedLand({ nationId: 'A', cellOwner, buildRights: [forMill], piece: { kind: 'facility', id: 8 } });
    const unit7 = buildOwnedLand({ nationId: 'A', cellOwner, buildRights: [forMill], piece: { kind: 'unit', id: 7 } });
    expect([with7(0, 0), with8(0, 0), unit7(0, 0)]).toEqual([true, false, false]);
  });

  it('reads the unused grants to this nation on active contracts, as has_build_rights does', () => {
    const contracts = [{ id: 1, status: 'active' }, { id: 2, status: 'proposed' }];
    const grant = { contract_id: 1, family: 'grant', kind: 'build_rights', from_nation: 'B', to_nation: 'A', params: {} };
    const rights = activeBuildRights(contracts, [
      { ...grant, subject_kind: 'facility', subject_id: 7 },
      { ...grant, params: { planet_id: 'p1', q: 2, r: '3' } },
      { ...grant, params: { used_by: 99 } },                 // spent
      { ...grant, contract_id: 2 },                           // not yet accepted
      { ...grant, to_nation: 'C' },                           // someone else's
      { ...grant, kind: 'facility_use' },                     // not a build right
    ], 'A');
    expect(rights).toEqual([
      { from: 'B', planetId: null, q: null, r: null, piece: { kind: 'facility', id: 7 } },
      { from: 'B', planetId: 'p1', q: 2, r: 3, piece: null },
    ]);
    expect(activeBuildRights(contracts, [grant], null)).toEqual([]);
  });
});
