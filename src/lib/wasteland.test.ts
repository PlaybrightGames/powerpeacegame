// Nuclear wasteland on the rules map (Nuclear Warhead, founder 2026-12-25): nothing is built, placed,
// driven, sailed, landed or stopped there; a flyer may only pass over. The server enforces the same
// (supabase/tests/nuclear_warhead_test.sql); these pin the board's half, so it never offers a move,
// a placement or a landing the server would refuse.
import { describe, it, expect } from 'vitest';
import { leavesWasteland, wastelandOn, withWasteland, WASTELAND_REFUSAL } from './wasteland';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { axialNeighbors, hexesInRange, type Axial } from './hex';
import { findPath } from './pathfinding';
import { canPlace, isBuildable } from './placement';
import { DEFAULT_TUNING } from './tuning';
import { NUCLEAR_WARHEAD_TYPE } from './combat';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findLoadout } from './loadouts';
import { assetRefForKey, type PackManifest } from './assetResolver';

const T = DEFAULT_TUNING;

/** A flat plain disc of radius 5. */
function plainMap(): PlanetMap {
  return loadPlanetMap({
    planetId: 'test',
    tiles: hexesInRange(5).map(({ q, r }) => ({ q, r, height: 0, layer: 0, type: 'plain' })),
  });
}

/** The 7 cells of a warhead's blast around `c`. */
const blast = (c: Axial): Axial[] => [c, ...axialNeighbors(c)];
const has = (cells: readonly Axial[], q: number, r: number) => cells.some((c) => c.q === q && c.r === r);

describe('withWasteland', () => {
  it('flags exactly the wasteland cells on the map, and leaves every other tile as it was', () => {
    const map = plainMap();
    const waste = withWasteland(map, blast({ q: 0, r: 0 }));
    expect(waste.tiles.filter((t) => t.wasteland)).toHaveLength(7);
    expect(waste.tileAt(1, 0)?.wasteland).toBe(true);
    expect(waste.tileAt(2, 0)?.wasteland).toBeUndefined();
    expect(waste.tileAt(2, 0)).toBe(map.tileAt(2, 0));
    expect(waste.tiles).toHaveLength(map.tiles.length);
  });

  it('returns the same map when none of the cells are on it (so nothing memoised on it is rebuilt)', () => {
    const map = plainMap();
    expect(withWasteland(map, [])).toBe(map);
    expect(withWasteland(map, [{ q: 40, r: 0 }])).toBe(map);
  });

  it('picks one planet out of every nation\'s rows', () => {
    const rows = [
      { planet_id: 'p1', q: 1, r: 0 },
      { planet_id: 'p2', q: 2, r: 0 },
    ];
    expect(wastelandOn(rows, 'p1')).toEqual([{ q: 1, r: 0 }]);
    expect(wastelandOn(rows, null)).toEqual([]);
  });
});

describe('the board keeps pieces off wasteland', () => {
  const map = withWasteland(plainMap(), blast({ q: 0, r: 0 }));

  it('a truck drives AROUND it', () => {
    const path = findPath(map, { q: -3, r: 0 }, { q: 3, r: 0 }, 'surface', T);
    expect(path).not.toBeNull();
    expect(path!.cells.some((c) => map.tileAt(c.q, c.r)?.wasteland)).toBe(false);
    // The straight line would have crossed it.
    expect(path!.cells.length).toBeGreaterThan(7);
  });

  it('a boat cannot sail through it either', () => {
    const sea = withWasteland(
      loadPlanetMap({
        planetId: 'sea',
        tiles: hexesInRange(1).map(({ q, r }) => ({ q, r, height: 0, layer: 0, type: 'ocean' })),
      }),
      [{ q: 0, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 }, { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }],
    );
    expect(findPath(sea, { q: 1, r: 0 }, { q: -1, r: 0 }, 'sea', T)).toBeNull();
  });

  it('a flyer passes straight over it', () => {
    const path = findPath(map, { q: -3, r: 0 }, { q: 3, r: 0 }, 'air', T);
    expect(path).not.toBeNull();
    expect(has(path!.cells, 0, 0)).toBe(true);
  });

  it('nothing is built or placed on it, and the reason is its own', () => {
    expect(isBuildable(map, 1, 0)).toBe(false);
    expect(isBuildable(map, 2, 0)).toBe(true);
    expect(canPlace(1, 0, { map })).toEqual({ ok: false, reason: 'wasteland' });
    expect(canPlace(2, 0, { map })).toEqual({ ok: true });
  });

  it('says so in words a player reads', () => {
    expect(WASTELAND_REFUSAL).toMatch(/nuclear wasteland/);
  });
});

describe('leavesWasteland — which strikes make it (mirrors resolve_strikes)', () => {
  it('a Nuclear Warhead aimed at a planet\'s ground', () => {
    expect(leavesWasteland({ missile_type: NUCLEAR_WARHEAD_TYPE, planet_id: 'p1', level: 'ground' })).toBe(true);
    expect(leavesWasteland({ missile_type: NUCLEAR_WARHEAD_TYPE, planet_id: 'p1' })).toBe(true);
  });

  it('not one aimed at the air (the level rule), not one in open space, and never an ICBM', () => {
    expect(leavesWasteland({ missile_type: NUCLEAR_WARHEAD_TYPE, planet_id: 'p1', level: 'air' })).toBe(false);
    expect(leavesWasteland({ missile_type: NUCLEAR_WARHEAD_TYPE, planet_id: null, level: 'ground' })).toBe(false);
    expect(leavesWasteland({ missile_type: 'ICBM', planet_id: 'p1', level: 'ground' })).toBe(false);
  });
});

describe('the warhead is drawn with the ICBM\'s art (founder, 2026-12-25)', () => {
  const manifest = JSON.parse(
    readFileSync(join(process.cwd(), 'public', 'packs', 'base', 'manifest.json'), 'utf8'),
  ) as PackManifest;

  it('on its own: the ICBM\'s file, at the ICBM\'s version, so it downloads once', () => {
    expect(assetRefForKey(manifest, 'unit_types', NUCLEAR_WARHEAD_TYPE)).toBe(assetRefForKey(manifest, 'unit_types', 'ICBM'));
    const entry = (key: string) => manifest.unit_types?.find((e) => e.key === key);
    expect(entry(NUCLEAR_WARHEAD_TYPE)?.added).toBe(entry('ICBM')?.added);
  });

  it.each([
    ['Launcher', []],
    ['Battleship', []],
    ['Bomber', []],
    ['Missile Satellite', []],
    ['Missile Satellite', [{ type: 'Defense Radar', count: 1 }]],
  ])('on a %s (with %j): the matching ICBM loadout art', (host, others) => {
    const warhead = findLoadout(manifest, host, [...others, { type: NUCLEAR_WARHEAD_TYPE, count: 1 }]);
    const icbm = findLoadout(manifest, host, [...others, { type: 'ICBM', count: 1 }]);
    expect(icbm).not.toBeNull();
    expect(warhead?.asset_ref).toBe(icbm?.asset_ref);
    expect(warhead?.added).toBe(icbm?.added);
  });
});
