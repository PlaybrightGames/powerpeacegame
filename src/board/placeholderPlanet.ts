/**
 * placeholderPlanet.ts — FAKE planet data to exercise the real engine on `/board`.
 *
 * Until a real baked planet arrives, this stands in: a small procedural `mapData` (an ocean rim,
 * plains, hills, a mountainous interior) plus a demo "scene" (a flag, a facility, and a surface path
 * for a unit to crawl). It flows through the *actual* engine — `mapData`, `pathfinding`, `travel` —
 * so the board is rendering the real system, just with stand-in inputs. Swap `placeholderPlanetMap`
 * for a baked `mapData.json` and nothing downstream changes. Pure: no three.js, no React.
 */
import { hexesInRange, axialDistance, type Axial } from '../lib/hex';
import { loadPlanetMap, type PlanetMap } from '../lib/mapData';
import { findPath, pathCumulativeCosts } from '../lib/pathfinding';
import { DEFAULT_TUNING } from '../lib/tuning';
import type { TerrainType } from '../lib/terrain';

/** Surface colours per terrain type (stand-in palette; the real one comes from the dictionary). */
export const TYPE_COLOR: Record<TerrainType, string> = {
  ocean: '#2f6d86',
  plain: '#4f9d6b',
  forest: '#2f6b45',
  desert: '#d8c48a',
  hill: '#8a7f4e',
  mountain: '#8b909a',
  snow: '#eef2f6',
  swamp: '#4a5a3a',
  space: '#0b0f14',
};

/** Cheap deterministic value noise in [0,1). */
function hash(q: number, r: number, seed: number): number {
  const s = Math.sin(q * 127.1 + r * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** A small procedural planet: ocean rim, plains/forest, hills, mountainous centre. Layers 0–3. */
export function placeholderPlanetMap(radius: number, seed = 1, planetId = 'demo'): PlanetMap {
  const tiles = hexesInRange(radius).map(({ q, r }) => {
    const rim = axialDistance({ q: 0, r: 0 }, { q, r }) / radius; // 0 centre .. 1 rim
    const n = hash(q, r, seed);
    let layer = Math.round((1 - rim) * 3 + (n - 0.5) * 1.6);
    layer = Math.min(3, Math.max(0, layer));
    let type: TerrainType;
    if (rim > 0.82 || (layer === 0 && n < 0.45)) {
      type = 'ocean';
      layer = 0;
    } else if (layer >= 3) type = 'mountain';
    else if (layer === 2) type = 'hill';
    else type = n > 0.62 ? 'forest' : 'plain';
    return { q, r, height: layer, layer, type };
  });
  return loadPlanetMap({ planetId, tiles });
}

/** A demo placement + route on a planet: a flag, a facility, and a surface path with its costs. */
export interface DemoScene {
  flag: Axial;
  facility: Axial;
  path: Axial[];
  cumulative: number[];
}

/** Pick land endpoints and route a real surface path between them (falls back to a straight hop). */
export function demoScene(map: PlanetMap): DemoScene {
  const land = map.tiles.filter((t) => t.type !== 'ocean');
  const left = land.reduce((a, b) => (b.q < a.q ? b : a));
  const right = land.reduce((a, b) => (b.q > a.q ? b : a));
  const center = land.reduce((a, b) =>
    Math.abs(b.q) + Math.abs(b.r) < Math.abs(a.q) + Math.abs(a.r) ? b : a,
  );

  const from: Axial = { q: left.q, r: left.r };
  const to: Axial = { q: right.q, r: right.r };
  const route = findPath(map, from, to, 'surface', DEFAULT_TUNING);
  const path = route ? route.cells : [from, to];
  const cumulative = pathCumulativeCosts(map, path, 'surface', DEFAULT_TUNING) ?? [0];

  return { flag: from, facility: { q: center.q, r: center.r }, path, cumulative };
}
