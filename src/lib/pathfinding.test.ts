import { describe, it, expect } from 'vitest';
import { findPath, reachable, pathCost, pathCumulativeCosts } from './pathfinding';
import { loadPlanetMap, type PlanetMap } from './mapData';
import { hexesInRange, type Axial } from './hex';
import { DEFAULT_TUNING } from './tuning';
import { buildBridgeIndex } from './bridges';
import type { TerrainType } from './terrain';

const T = DEFAULT_TUNING;

/** Build a filled hex-disc planet map; `fill` sets each cell's type/layer. */
function makeMap(
  radius: number,
  fill: (q: number, r: number) => { type: TerrainType; layer: number },
): PlanetMap {
  const tiles = hexesInRange(radius).map(({ q, r }) => {
    const f = fill(q, r);
    return { q, r, height: f.layer, layer: f.layer, type: f.type };
  });
  return loadPlanetMap({ planetId: 'test', tiles });
}

const allPlain = () => ({ type: 'plain' as TerrainType, layer: 0 });
const has = (cells: Axial[], q: number, r: number) =>
  cells.some((c) => c.q === q && c.r === r);

describe('findPath — flat ground', () => {
  const map = makeMap(4, allPlain);

  it('routes in a straight line at hexStep cost per step', () => {
    const path = findPath(map, { q: 0, r: 0 }, { q: 3, r: 0 }, 'surface', T);
    expect(path).not.toBeNull();
    expect(path!.cost).toBe(3 * T.hexStepCost);
    expect(path!.cells).toHaveLength(4); // start + 3 steps
    expect(path!.cells[0]).toEqual({ q: 0, r: 0 });
    expect(path!.cells.at(-1)).toEqual({ q: 3, r: 0 });
  });

  it('returns null for off-map start or goal', () => {
    expect(findPath(map, { q: 0, r: 0 }, { q: 99, r: 99 }, 'surface', T)).toBeNull();
    expect(findPath(map, { q: 99, r: 99 }, { q: 0, r: 0 }, 'surface', T)).toBeNull();
  });
});

describe('findPath — Dijkstra avoids expensive terrain (suggested route)', () => {
  it('detours around a tall mountain rather than climbing it', () => {
    // a single very-high cell at (1,0); everything else flat plain.
    const map = makeMap(3, (q, r) =>
      q === 1 && r === 0 ? { type: 'mountain', layer: 10 } : allPlain(),
    );
    const path = findPath(map, { q: 0, r: 0 }, { q: 2, r: 0 }, 'surface', T)!;
    expect(path).not.toBeNull();
    expect(has(path.cells, 1, 0)).toBe(false); // went around the peak
    expect(path.cost).toBe(3 * T.hexStepCost); // 3-step flat detour
  });

  it('detours around a high-surcharge swamp', () => {
    const map = makeMap(3, (q, r) =>
      q === 1 && r === 0 ? { type: 'swamp', layer: 0 } : allPlain(),
    );
    const path = findPath(map, { q: 0, r: 0 }, { q: 2, r: 0 }, 'surface', T)!;
    expect(has(path.cells, 1, 0)).toBe(false);
    expect(path.cost).toBe(3 * T.hexStepCost);
  });
});

describe('findPath — domain rules', () => {
  it('lets an air unit fly straight over the mountain (ignores terrain/elevation)', () => {
    const map = makeMap(3, (q, r) =>
      q === 1 && r === 0 ? { type: 'mountain', layer: 10 } : allPlain(),
    );
    const path = findPath(map, { q: 0, r: 0 }, { q: 2, r: 0 }, 'air', T)!;
    expect(path).not.toBeNull();
    expect(has(path.cells, 1, 0)).toBe(true); // straight over
    expect(path.cost).toBe(2 * T.hexStepCost); // level flight, distance only
  });

  it('returns null when the domain cannot traverse the terrain at all', () => {
    const map = makeMap(3, allPlain); // all land
    expect(findPath(map, { q: 0, r: 0 }, { q: 2, r: 0 }, 'sea', T)).toBeNull();
  });
});

describe('findPath — budget cap', () => {
  const map = makeMap(5, allPlain);

  it('finds the goal when the budget suffices', () => {
    const path = findPath(map, { q: 0, r: 0 }, { q: 4, r: 0 }, 'surface', T, { maxCost: 4 });
    expect(path?.cost).toBe(4);
  });

  it('returns null when the goal is beyond budget', () => {
    expect(
      findPath(map, { q: 0, r: 0 }, { q: 4, r: 0 }, 'surface', T, { maxCost: 3 }),
    ).toBeNull();
  });
});

describe('reachable — move range within a budget', () => {
  const map = makeMap(3, allPlain);

  it('returns every cell within the budget (flat → hex distance)', () => {
    const cells = reachable(map, { q: 0, r: 0 }, 'surface', T, 2);
    // all hexes within range 2 on flat ground (each step costs 1)
    expect(cells).toHaveLength(hexesInRange(2).length);
    expect(cells.find((c) => c.q === 0 && c.r === 0)?.cost).toBe(0);
    // a distance-3 cell costs 3 > budget 2, so excluded
    expect(cells.some((c) => c.q === 3 && c.r === 0)).toBe(false);
  });
});

describe('pathCost — validate a player-drawn route', () => {
  const map = makeMap(3, allPlain);

  it('sums a valid adjacent route', () => {
    expect(pathCost(map, [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }], 'surface', T)).toBe(2);
  });

  it('is 0 for a single-cell (no move) route', () => {
    expect(pathCost(map, [{ q: 0, r: 0 }], 'surface', T)).toBe(0);
  });

  it('rejects an empty route', () => {
    expect(pathCost(map, [], 'surface', T)).toBeNull();
  });

  it('rejects a non-adjacent jump', () => {
    expect(pathCost(map, [{ q: 0, r: 0 }, { q: 2, r: 0 }], 'surface', T)).toBeNull();
  });

  it('rejects an off-map cell', () => {
    expect(pathCost(map, [{ q: 0, r: 0 }, { q: 99, r: 99 }], 'surface', T)).toBeNull();
  });

  it('rejects an impassable step for the domain', () => {
    expect(pathCost(map, [{ q: 0, r: 0 }, { q: 1, r: 0 }], 'sea', T)).toBeNull();
  });
});

describe('pathCumulativeCosts', () => {
  const flat = makeMap(4, allPlain);

  it('reports cumulative cost per cell on a flat route', () => {
    const cum = pathCumulativeCosts(flat, [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }], 'surface', T);
    expect(cum).toEqual([0, 1, 2]);
  });

  it('adds a one-layer climb (and free descent) along a real route', () => {
    // plain → up one layer into a hill → back down to plain (each Δlayer = 1, a valid step).
    const map = makeMap(3, (q, r) =>
      q === 1 && r === 0 ? { type: 'hill', layer: 1 } : allPlain(),
    );
    const route = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }];
    // step1: 1 + climb 1 = 2 ; step2: 1 + descent (free) = 1 → cumulative [0, 2, 3]
    expect(pathCumulativeCosts(map, route, 'surface', T)).toEqual([0, 2, 3]);
  });

  it('is null for a one-hex step up a multi-layer cliff (must go around)', () => {
    // (1,0) is a layer-3 spike: every adjacency is a cliff, so a direct step onto it is invalid.
    const map = makeMap(3, (q, r) =>
      q === 1 && r === 0 ? { type: 'hill', layer: 3 } : allPlain(),
    );
    expect(
      pathCumulativeCosts(map, [{ q: 0, r: 0 }, { q: 1, r: 0 }], 'surface', T),
    ).toBeNull();
  });
});

describe('bridges — a driving piece crosses a complete bridge, ends only', () => {
  // A river two cells wide (q = 0, 1) across a plain disc, banks one layer up.
  const river = makeMap(4, (q) => (q === 0 || q === 1 ? { type: 'ocean', layer: 0 } : { type: 'plain', layer: 1 }));
  const sections = [
    { key: 'a', q: 0, r: 0, facing: 30 },
    { key: 'b', q: 1, r: 0, facing: 30 },
  ];

  it('without a bridge a truck cannot cross the river at all', () => {
    expect(findPath(river, { q: -2, r: 0 }, { q: 3, r: 0 }, 'surface', T)).toBeNull();
  });

  it('with a complete bridge it drives over, getting on and off at the ends, a flat step per cell', () => {
    const bridges = buildBridgeIndex(sections, river);
    const path = findPath(river, { q: -2, r: 0 }, { q: 3, r: 0 }, 'surface', T, { bridges })!;
    expect(path).not.toBeNull();
    expect(path.cells).toEqual([
      { q: -2, r: 0 }, { q: -1, r: 0 }, { q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }, { q: 3, r: 0 },
    ]);
    // every step flat: the climb back up onto the far bank is free on a bridge
    expect(path.cost).toBe(5 * T.hexStepCost);
    expect(pathCost(river, path.cells, 'surface', T, { bridges })).toBe(path.cost);
  });

  it('never gets on from the side', () => {
    const bridges = buildBridgeIndex(sections, river);
    // (−1,1) is land beside the bridge's first section; stepping onto (0,0) from it is sideways
    expect(pathCost(river, [{ q: -1, r: 1 }, { q: 0, r: 0 }], 'surface', T, { bridges })).toBeNull();
  });

  it('an unfinished bridge carries nothing', () => {
    const bridges = buildBridgeIndex([sections[0]], river);
    expect(findPath(river, { q: -2, r: 0 }, { q: 3, r: 0 }, 'surface', T, { bridges })).toBeNull();
  });

  it('a truck standing on the deck can drive off it; a boat sails under as if it were not there', () => {
    const bridges = buildBridgeIndex(sections, river);
    expect(findPath(river, { q: 0, r: 0 }, { q: -2, r: 0 }, 'surface', T, { bridges })).not.toBeNull();
    const withBridge = findPath(river, { q: 0, r: -3 }, { q: 0, r: 3 }, 'sea', T, { bridges });
    const without = findPath(river, { q: 0, r: -3 }, { q: 0, r: 3 }, 'sea', T);
    expect(withBridge).toEqual(without);
    expect(withBridge!.cells.some((c) => c.q === 0 && c.r === 0)).toBe(true);
  });

  it('reachable() agrees', () => {
    const bridges = buildBridgeIndex(sections, river);
    const cells = reachable(river, { q: -1, r: 0 }, 'surface', T, 10 * T.hexStepCost, { bridges });
    expect(has(cells.map((c) => ({ q: c.q, r: c.r })), 2, 0)).toBe(true);
    const none = reachable(river, { q: -1, r: 0 }, 'surface', T, 10 * T.hexStepCost);
    expect(has(none.map((c) => ({ q: c.q, r: c.r })), 2, 0)).toBe(false);
  });
});
