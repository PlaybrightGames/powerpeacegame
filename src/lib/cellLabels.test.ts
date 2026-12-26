import { describe, it, expect } from 'vitest';
import {
  DELETED_CELL,
  PLANET_TERRAINS,
  changedCells,
  decodeCells,
  encodeCells,
  exportLabelFile,
  labelFit,
  labelKey,
  labelSetsFromRows,
  ownedCellsOnly,
  parseLabelFile,
  seedLabels,
  terrainFingerprint,
  toSaveCells,
  withLabels,
  type CellLabel,
  type LabelSet,
} from './cellLabels';
import { loadPlanetMap, type MapTile, type PlanetMap } from './mapData';
import { hexesInRange, type Axial } from './hex';
import { findPath } from './pathfinding';
import { DEFAULT_TUNING } from './tuning';
import { canPlace } from './placement';
import type { TerrainType } from './terrain';

/** A flat planet of the given cells, every one `type` unless `types` says otherwise. */
function flatMap(
  cells: readonly Axial[],
  type: TerrainType = 'plain',
  types: Record<string, TerrainType> = {},
): PlanetMap {
  return loadPlanetMap({
    planetId: 'p0',
    tiles: cells.map((c) => ({
      q: c.q,
      r: c.r,
      height: 1,
      layer: 1,
      type: types[labelKey(c.q, c.r)] ?? type,
    })),
  });
}

/** Re-label specific cells of a set (test shorthand for what the paint tool does). */
function relabel(set: LabelSet, patch: Record<string, Partial<CellLabel>>): LabelSet {
  const cells = new Map(set.cells);
  for (const [key, change] of Object.entries(patch)) cells.set(key, { ...cells.get(key)!, ...change });
  return { ...set, cells };
}

const DISC = hexesInRange(3);

describe('PLANET_TERRAINS', () => {
  it('is every terrain except space, in the same order as the database CHECK constraint', () => {
    // Change this list and `planet_cells_terrain_check` in the migration together — the pgTAP
    // test `planet_cells_test.sql` asserts the database side accepts exactly these.
    expect(PLANET_TERRAINS).toEqual(['ocean', 'plain', 'forest', 'desert', 'hill', 'mountain', 'snow', 'swamp']);
  });
});

describe('terrainFingerprint', () => {
  it('does not depend on the order the tiles arrive in', () => {
    const a = flatMap(DISC);
    const b = flatMap([...DISC].reverse());
    expect(terrainFingerprint(a)).toBe(terrainFingerprint(b));
  });

  it('changes when a single cell changes type — new art under the same key', () => {
    const before = flatMap(DISC);
    const after = flatMap(DISC, 'plain', { '1,0': 'forest' });
    expect(terrainFingerprint(after)).not.toBe(terrainFingerprint(before));
  });

  it('changes when the grid itself changes', () => {
    expect(terrainFingerprint(flatMap(hexesInRange(2)))).not.toBe(terrainFingerprint(flatMap(DISC)));
  });
});

describe('seedLabels', () => {
  it('starts from exactly what the computed map says, with nobody owning anything', () => {
    const map = flatMap(DISC, 'plain', { '0,0': 'ocean' });
    const set = seedLabels(map, 'p0', 'acra_test');
    expect(set.cells.size).toBe(map.tiles.length);
    expect(set.cells.get('0,0')).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: null });
    expect([...set.cells.values()].every((c) => c.owner === null)).toBe(true);
    expect(set.sourceFingerprint).toBe(terrainFingerprint(map));
  });

  it('leaves a computed space cell unlabelled rather than inventing a terrain for it', () => {
    const map = flatMap(DISC, 'plain', { '0,0': 'space' });
    expect(seedLabels(map, 'p0', 'k').cells.has('0,0')).toBe(false);
  });
});

describe('withLabels', () => {
  it('returns the map itself when there are no labels', () => {
    const map = flatMap(DISC);
    expect(withLabels(map, null)).toBe(map);
    expect(withLabels(map, undefined)).toBe(map);
  });

  it('replaces a labelled cell’s type and keeps its height and layer', () => {
    const map = flatMap(DISC);
    const set = relabel(seedLabels(map, 'p0', 'k'), { '1,0': { terrain: 'ocean' } });
    const tile = withLabels(map, set).tileAt(1, 0)!;
    expect(tile.type).toBe('ocean');
    expect(tile.height).toBe(1);
    expect(tile.layer).toBe(1);
  });

  it('drops the bake’s water-edge guess on labelled cells and keeps it on unlabelled ones', () => {
    const base = flatMap(DISC);
    const withEdges = base.tiles.map((t): MapTile => ({ ...t, waterEdges: 0b000001 }));
    const index = new Map(withEdges.map((t) => [labelKey(t.q, t.r), t]));
    const map: PlanetMap = { planetId: 'p0', tiles: withEdges, tileAt: (q, r) => index.get(labelKey(q, r)) };
    const seeded = seedLabels(map, 'p0', 'k');
    const cells = new Map(seeded.cells);
    cells.delete('2,0');
    const labelled = withLabels(map, { ...seeded, cells });
    expect(labelled.tileAt(0, 0)!.waterEdges).toBeUndefined();
    expect(labelled.tileAt(2, 0)!.waterEdges).toBe(0b000001);
  });

  it('does not change the map it was given', () => {
    const map = flatMap(DISC);
    withLabels(map, relabel(seedLabels(map, 'p0', 'k'), { '1,0': { terrain: 'ocean' } }));
    expect(map.tileAt(1, 0)!.type).toBe('plain');
  });
});

// The bug this whole feature exists to fix: water narrower than a cell was invisible to the rules.
describe('a hand-painted river (regression: trucks crossed thin water)', () => {
  it('a river the bake missed lets a truck through; painting its cell as water stops it', () => {
    // A one-cell-wide strip. The art has a thin river through the middle cell, but the bake
    // sampled mostly land there and called it plain — exactly what happened on the board.
    const strip = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }];
    const map = flatMap(strip);
    expect(findPath(map, { q: 0, r: 0 }, { q: 2, r: 0 }, 'surface', DEFAULT_TUNING)).not.toBeNull();

    const painted = relabel(seedLabels(map, 'p0', 'k'), { '1,0': { terrain: 'ocean' } });
    const rules = withLabels(map, painted);
    expect(findPath(rules, { q: 0, r: 0 }, { q: 2, r: 0 }, 'surface', DEFAULT_TUNING)).toBeNull();
    // A flyer is not stopped by water.
    expect(findPath(rules, { q: 0, r: 0 }, { q: 2, r: 0 }, 'air', DEFAULT_TUNING)).not.toBeNull();
  });

  it('a painted line of water cells is watertight on a hex grid — no slipping through a corner', () => {
    const map = flatMap(DISC);
    const from = { q: -2, r: 0 };
    const to = { q: 2, r: 0 };
    expect(findPath(map, from, to, 'surface', DEFAULT_TUNING)).not.toBeNull();

    const river: Record<string, Partial<CellLabel>> = {};
    for (const c of DISC) if (c.q === 0) river[labelKey(c.q, c.r)] = { terrain: 'ocean' };
    const rules = withLabels(map, relabel(seedLabels(map, 'p0', 'k'), river));
    expect(findPath(rules, from, to, 'surface', DEFAULT_TUNING)).toBeNull();
  });
});

describe('a deleted cell (founder, 2026-12-25: cells hanging off a planet)', () => {
  const strip = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }];

  it('is gone from the rules map, so it reads as past the planet’s edge', () => {
    const map = flatMap(strip);
    const rules = withLabels(map, relabel(seedLabels(map, 'p0', 'k'), { '2,0': { terrain: DELETED_CELL } }));
    expect(rules.tileAt(2, 0)).toBeUndefined();
    expect(rules.tiles.map((t) => labelKey(t.q, t.r))).toEqual(['0,0', '1,0']);
    expect(canPlace(2, 0, { map: rules })).toEqual({ ok: false, reason: 'off-map' });
  });

  it('cannot be driven through or flown to', () => {
    const map = flatMap(strip);
    const rules = withLabels(map, relabel(seedLabels(map, 'p0', 'k'), { '1,0': { terrain: DELETED_CELL } }));
    expect(findPath(rules, { q: 0, r: 0 }, { q: 2, r: 0 }, 'surface', DEFAULT_TUNING)).toBeNull();
    expect(findPath(rules, { q: 0, r: 0 }, { q: 1, r: 0 }, 'air', DEFAULT_TUNING)).toBeNull();
  });

  it('travels the wire and the export file like any terrain', () => {
    const decoded = decodeCells('0,0,plain,;1,0,deleted,A');
    expect(decoded.errors).toEqual([]);
    expect(decoded.cells[1]).toEqual({ q: 1, r: 0, terrain: DELETED_CELL, owner: 'A' });
    expect(encodeCells(decoded.cells)).toBe('0,0,plain,;1,0,deleted,A');
    const set: LabelSet = {
      planetId: 'p0', mapKey: 'k', sourceFingerprint: 'f',
      cells: new Map(decoded.cells.map((c) => [labelKey(c.q, c.r), c])),
    };
    const back = parseLabelFile(exportLabelFile([set]));
    expect(back.ok && back.sets[0].cells.get('1,0')?.terrain).toBe(DELETED_CELL);
  });

  it('is not a terrain a planet can be seeded or drawn with', () => {
    expect(PLANET_TERRAINS).not.toContain(DELETED_CELL);
  });
});

describe('labelFit', () => {
  it('reports labels painted on this exact art as a match', () => {
    const map = flatMap(DISC);
    expect(labelFit(map, seedLabels(map, 'p0', 'k'))).toEqual({ sameArt: true, unlabelled: 0, orphaned: 0 });
  });

  it('notices new art dropped in under the same key', () => {
    const set = seedLabels(flatMap(DISC), 'p0', 'k');
    const newArt = flatMap(DISC, 'plain', { '0,0': 'snow' });
    expect(labelFit(newArt, set).sameArt).toBe(false);
  });

  it('counts cells the labels miss and labels the map no longer has', () => {
    const set = seedLabels(flatMap(hexesInRange(2)), 'p0', 'k');
    const bigger = flatMap(DISC);
    expect(labelFit(bigger, set).unlabelled).toBe(DISC.length - hexesInRange(2).length);
    const smaller = flatMap(hexesInRange(1));
    expect(labelFit(smaller, set).orphaned).toBe(hexesInRange(2).length - hexesInRange(1).length);
  });
});

describe('changedCells', () => {
  it('counts terrain and owner changes, once per cell', () => {
    const set = seedLabels(flatMap(DISC), 'p0', 'k');
    expect(changedCells(set, set)).toBe(0);
    const edited = relabel(set, { '0,0': { terrain: 'ocean', owner: 'A' }, '1,0': { owner: 'B' } });
    expect(changedCells(set, edited)).toBe(2);
  });
});

describe('the database wire format', () => {
  it('round-trips, with an empty owner meaning unclaimed', () => {
    const cells: CellLabel[] = [
      { q: 1, r: -2, terrain: 'ocean', owner: null },
      { q: -1, r: 0, terrain: 'forest', owner: 'C' },
    ];
    const text = encodeCells(cells);
    expect(text).toBe('-1,0,forest,C;1,-2,ocean,');
    expect(decodeCells(text)).toEqual({ cells: [cells[1], cells[0]], errors: [] });
  });

  it('reads an empty set as no cells', () => {
    expect(decodeCells('')).toEqual({ cells: [], errors: [] });
  });

  it('skips bad cells and says why, rather than blanking the planet', () => {
    const { cells, errors } = decodeCells('0,0,plain,;0,0,ocean,;x,1,plain,;1,1,lava,;2,2,space,;3,3,hill,A');
    expect(cells).toEqual([
      { q: 0, r: 0, terrain: 'plain', owner: null },
      { q: 3, r: 3, terrain: 'hill', owner: 'A' },
    ]);
    expect(errors).toHaveLength(4);
    expect(errors.join(' ')).toMatch(/duplicate.*bad position.*lava.*space/);
  });

  it('turns RPC rows into label sets, naming the planet on any error', () => {
    const { sets, errors } = labelSetsFromRows([
      { planet_id: 'p0', map_key: 'acra_test', source_fingerprint: 'f', cells: '0,0,plain,A' },
      { planet_id: 'p3', map_key: 'zy_test', source_fingerprint: 'g', cells: null },
      { planet_id: 'p1', map_key: 'magister_test', source_fingerprint: 'h', cells: '0,0,lava,' },
    ]);
    expect(sets.map((s) => [s.planetId, s.cells.size])).toEqual([['p0', 1], ['p3', 0], ['p1', 0]]);
    expect(errors).toEqual(['p1/magister_test: unknown terrain "lava" at 0,0']);
  });

  it('sends save cells sorted by position, null for unclaimed', () => {
    const set = relabel(seedLabels(flatMap([{ q: 1, r: 0 }, { q: 0, r: 0 }]), 'p0', 'k'), {
      '1,0': { owner: 'B' },
    });
    expect(toSaveCells(set)).toEqual([
      [0, 0, 'plain', null],
      [1, 0, 'plain', 'B'],
    ]);
  });
});

describe('the export file', () => {
  it('round-trips every planet, cell and owner', () => {
    const a = relabel(seedLabels(flatMap(DISC), 'p0', 'acra_test'), { '0,0': { terrain: 'ocean', owner: 'A' } });
    const b = seedLabels(flatMap(hexesInRange(1)), 'p3', 'zy_test');
    const parsed = parseLabelFile(exportLabelFile([a, b]));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sets.map((s) => [s.planetId, s.mapKey, s.sourceFingerprint, s.cells.size])).toEqual([
      ['p0', 'acra_test', a.sourceFingerprint, a.cells.size],
      ['p3', 'zy_test', b.sourceFingerprint, b.cells.size],
    ]);
    expect(parsed.sets[0].cells.get('0,0')).toEqual({ q: 0, r: 0, terrain: 'ocean', owner: 'A' });
  });

  it.each([
    ['not JSON', 'nope', /not JSON/],
    ['some other JSON', '{"hello":1}', /not a cell-label file/],
    ['a future version', '{"format":"pnp-cell-labels","version":2,"sets":[]}', /version 2/],
    [
      'a bad cell',
      '{"format":"pnp-cell-labels","version":1,"sets":[{"planetId":"p0","mapKey":"k","sourceFingerprint":"f","cells":[[0,0,"lava",null]]}]}',
      /p0: unknown terrain "lava"/,
    ],
  ])('refuses %s', (_, text, message) => {
    const parsed = parseLabelFile(text);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(message);
  });
});

// Founder, 2026-12-17: the host's painted nation borders as a setting players can turn on.
describe('ownedCellsOnly', () => {
  const set = (owners: (string | null)[]): LabelSet => ({
    planetId: 'p0', mapKey: 'k', sourceFingerprint: 'f',
    cells: new Map(owners.map((owner, q) => [labelKey(q, 0), { q, r: 0, terrain: 'plain', owner } as CellLabel])),
  });
  it('keeps only the cells some nation owns', () => {
    const out = ownedCellsOnly(set(['A', null, 'B', '']));
    expect([...out.cells.values()].map((c) => c.owner)).toEqual(['A', 'B']);
    expect(out.planetId).toBe('p0');
  });
  it('hands back the same set when every cell is owned', () => {
    const all = set(['A', 'B']);
    expect(ownedCellsOnly(all)).toBe(all);
  });
  it('shows no border on a deleted cell, even one that was owned', () => {
    const s = set(['A', 'A']);
    const cells = new Map(s.cells);
    cells.set('1,0', { q: 1, r: 0, terrain: DELETED_CELL, owner: 'A' });
    expect([...ownedCellsOnly({ ...s, cells }).cells.keys()]).toEqual(['0,0']);
  });
});
