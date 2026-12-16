import { describe, it, expect } from 'vitest';
import {
  decodeHeights,
  encodeHeights,
  groundFromMap,
  heightCells,
  heightStatusLine,
  heightsFingerprint,
  serverHasHeights,
  slotFingerprint,
  type HeightSetRow,
  type HeightSlot,
} from './planetHeights';
import { loadPlanetMap, type PlanetMap } from './mapData';
import type { TerrainType } from './terrain';

function map(tiles: [number, number, number, TerrainType][]): PlanetMap {
  return loadPlanetMap({
    planetId: 'p1',
    tiles: tiles.map(([q, r, layer, type]) => ({ q, r, height: layer, layer, type })),
  }) as PlanetMap;
}

const M = map([
  [1, 0, 2, 'plain'],
  [0, 0, 1, 'hill'],
  [0, 1, 0, 'ocean'],
  [-1, 0, 3, 'mountain'],
]);

const slot = (over: Partial<HeightSlot> = {}): HeightSlot => ({
  slot: 1,
  planetId: 'p1',
  name: 'Planet Magister',
  mapKey: 'magister_test',
  computed: M,
  ...over,
});

const row = (over: Partial<HeightSetRow> = {}): HeightSetRow => ({
  planet_id: 'p1',
  map_key: 'magister_test',
  heights_fingerprint: heightsFingerprint(heightCells(M)),
  cell_count: 4,
  is_active: true,
  ...over,
});

describe('heightCells / encodeHeights / decodeHeights', () => {
  it('takes each cell’s layer and whether the art shows water, sorted by position', () => {
    expect(heightCells(M)).toEqual([
      { q: -1, r: 0, layer: 3, water: false },
      { q: 0, r: 0, layer: 1, water: false },
      { q: 0, r: 1, layer: 0, water: true },
      { q: 1, r: 0, layer: 2, water: false },
    ]);
  });
  it('round-trips through the compact wire string', () => {
    const text = encodeHeights(heightCells(M));
    expect(text).toBe('-1,0,3,0;0,0,1,0;0,1,0,1;1,0,2,0');
    expect(decodeHeights(text)).toEqual(heightCells(M));
    expect(decodeHeights('')).toEqual([]);
  });
  it('the wire string matches the server’s accepted pattern', () => {
    for (const token of encodeHeights(heightCells(M)).split(';')) {
      expect(token).toMatch(/^-?[0-9]{1,6},-?[0-9]{1,6},-?[0-9]{1,6},[01]$/);
    }
  });
  it('refuses a malformed string', () => {
    expect(() => decodeHeights('1,2,3')).toThrow();
    expect(() => decodeHeights('1,2,3,2')).toThrow();
    expect(() => decodeHeights('a,2,3,0')).toThrow();
  });
});

describe('heightsFingerprint', () => {
  it('ignores order and changes with any layer or water flag', () => {
    const cells = heightCells(M);
    const fp = heightsFingerprint(cells);
    expect(heightsFingerprint([...cells].reverse())).toBe(fp);
    expect(heightsFingerprint(cells.map((c, i) => (i === 0 ? { ...c, layer: c.layer + 1 } : c)))).not.toBe(fp);
    expect(heightsFingerprint(cells.map((c, i) => (i === 0 ? { ...c, water: true } : c)))).not.toBe(fp);
    expect(fp).toMatch(/^4:[0-9a-f]{8}$/);
  });
});

describe('slotFingerprint', () => {
  it('is the heights fingerprint of the slot’s computed map', () => {
    expect(slotFingerprint(slot())).toBe(heightsFingerprint(heightCells(M)));
  });
  it('is null for a slot with no planet row, or still showing its stand-in', () => {
    expect(slotFingerprint(slot({ planetId: null }))).toBeNull();
    expect(slotFingerprint(slot({ mapKey: null }))).toBeNull();
  });
});

describe('serverHasHeights — whether the preview may judge high ground', () => {
  it('only when the server’s ACTIVE map is the one on screen with the same fingerprint', () => {
    expect(serverHasHeights([row()], slot())).toBe(true);
    expect(serverHasHeights([row({ is_active: false })], slot())).toBe(false);
    expect(serverHasHeights([row({ heights_fingerprint: 'x' })], slot())).toBe(false);
    expect(serverHasHeights([], slot())).toBe(false);
    expect(serverHasHeights([row()], slot({ mapKey: null }))).toBe(false);
  });
});

describe('groundFromMap', () => {
  it('reads layer and water from the map the board plays on', () => {
    const g = groundFromMap(M);
    expect(g(0, 1)).toEqual({ layer: 0, water: true });
    expect(g(-1, 0)).toEqual({ layer: 3, water: false });
    expect(g(9, 9)).toBeUndefined();
  });
});

describe('heightStatusLine — the host’s read-only status', () => {
  it('saved for this art', () => {
    expect(heightStatusLine(slot(), [row()])).toEqual({
      slot: 1,
      tone: 'success',
      message: 'Heights: saved for this art (Planet Magister, magister_test).',
    });
  });
  it('missing for this art: no row, another fingerprint, or another key — with the command', () => {
    for (const rows of [[], [row({ heights_fingerprint: 'x' })], [row({ map_key: 'procedural-p1' })]]) {
      const line = heightStatusLine(slot(), rows);
      expect(line.tone).toBe('error');
      expect(line.message).toBe(
        'Heights: missing for this art (Planet Magister, magister_test) — run npx vite-node tools/bake-heights.ts and push its migration.',
      );
    }
  });
  it('saved but not the map the server reads', () => {
    expect(heightStatusLine(slot(), [row({ is_active: false })]).tone).toBe('notice');
  });
  it('waiting for art, no planet row', () => {
    expect(heightStatusLine(slot({ mapKey: null }), []).message).toBe("Heights: waiting for Planet Magister's art to load.");
    expect(heightStatusLine(slot({ planetId: null }), []).tone).toBe('notice');
  });
});
