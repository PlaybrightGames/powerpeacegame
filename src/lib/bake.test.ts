import { describe, it, expect } from 'vitest';
import { bakePlanetMap, type HeightColorSampler } from './bake';
import { hexesInRange, type Layout } from './hex';
import type { RGB } from './terrainDictionary';
import type { BlockDictionary } from './blockDictionary';

const layout: Layout = { orientation: 'flat', size: 1 };
const GREEN: RGB = { r: 0, g: 1, b: 0 }; // → plain
const BLUE: RGB = { r: 0, g: 0, b: 1 }; // → ocean

const base = { planetId: 'test', radius: 2, layout, layerSize: 1 };

describe('bakePlanetMap', () => {
  it('emits one tile per hex, with the height snapped to a layer and the colour classified', () => {
    const sampler: HeightColorSampler = () => ({ height: 3.2, color: GREEN });
    const map = bakePlanetMap(base, sampler);

    expect(map.tiles).toHaveLength(hexesInRange(2).length);
    const tile = map.tileAt(0, 0)!;
    expect(tile.height).toBe(3.2);
    expect(tile.layer).toBe(3); // round(3.2)
    expect(tile.type).toBe('plain');
  });

  it('drops cells the ray misses (outside the planet extent)', () => {
    // only cells within world-distance 1.5 of the centre "hit" the mesh
    const sampler: HeightColorSampler = (x, z) =>
      Math.hypot(x, z) <= 1.5 ? { height: 0, color: GREEN } : null;
    const map = bakePlanetMap(base, sampler);

    expect(map.tiles.length).toBeGreaterThan(0);
    expect(map.tiles.length).toBeLessThan(hexesInRange(2).length);
    expect(map.tileAt(0, 0)).toBeDefined(); // centre hit
    expect(map.tileAt(2, 0)).toBeUndefined(); // far cell missed
  });

  it('classifies terrain from the sampled colour (ocean on one side, plain on the other)', () => {
    const sampler: HeightColorSampler = (x) => ({
      height: 0,
      color: x < 0 ? BLUE : GREEN,
    });
    const map = bakePlanetMap(base, sampler);

    // (-2,0) sits at negative world-x → ocean; (2,0) at positive → plain
    expect(map.tileAt(-2, 0)?.type).toBe('ocean');
    expect(map.tileAt(2, 0)?.type).toBe('plain');
  });

  it('honours the layer size when snapping', () => {
    const sampler: HeightColorSampler = () => ({ height: 1.2, color: GREEN });
    const map = bakePlanetMap({ ...base, layerSize: 0.5 }, sampler);
    expect(map.tileAt(0, 0)?.layer).toBe(2); // round(1.2 / 0.5) = round(2.4) = 2
  });
});

describe('bakePlanetMap — terrain type from block names', () => {
  const blocks: BlockDictionary = { Blue_Concrete: 'ocean', Green_Terracotta: 'forest' };

  it('prefers the block name over the vertex colour', () => {
    // Colour says plain, block name says forest — the name wins.
    const sampler: HeightColorSampler = () => ({ height: 0, color: GREEN, block: 'Green_Terracotta' });
    const map = bakePlanetMap({ ...base, blocks }, sampler);
    expect(map.tileAt(0, 0)?.type).toBe('forest');
  });

  it('falls back to the vertex colour when the block is unmapped, and reports it', () => {
    const unknown: string[] = [];
    const sampler: HeightColorSampler = () => ({ height: 0, color: BLUE, block: 'Netherrack' });
    const map = bakePlanetMap(
      { ...base, blocks, onUnknownBlock: (n) => unknown.push(n) },
      sampler,
    );
    expect(map.tileAt(0, 0)?.type).toBe('ocean'); // from BLUE, not from the block
    expect(unknown).toContain('Netherrack');
  });

  it('falls back to the vertex colour when the sampler reports no block at all', () => {
    const sampler: HeightColorSampler = () => ({ height: 0, color: GREEN });
    const map = bakePlanetMap({ ...base, blocks }, sampler);
    expect(map.tileAt(0, 0)?.type).toBe('plain');
  });
});

describe('bakePlanetMap — multi-sample cells', () => {
  it('takes the modal type, so one stray sample cannot retype a whole cell', () => {
    // Centre reads ocean, the surrounding ring reads plain: the cell is plain.
    let call = 0;
    const sampler: HeightColorSampler = () => {
      const isCentre = call++ % 7 === 0;
      return { height: 0, color: isCentre ? BLUE : GREEN };
    };
    const map = bakePlanetMap({ ...base, samplesPerCell: 7 }, sampler);
    expect(map.tileAt(0, 0)?.type).toBe('plain');
  });

  it('takes the median height, so one spike cannot lift a whole cell', () => {
    let call = 0;
    const sampler: HeightColorSampler = () => {
      const isCentre = call++ % 7 === 0;
      return { height: isCentre ? 100 : 2, color: GREEN };
    };
    const map = bakePlanetMap({ ...base, samplesPerCell: 7 }, sampler);
    expect(map.tileAt(0, 0)?.height).toBe(2);
    expect(map.tileAt(0, 0)?.layer).toBe(2);
  });

  it('samples the centre only by default', () => {
    const seen: Array<[number, number]> = [];
    const sampler: HeightColorSampler = (x, z) => {
      seen.push([x, z]);
      return { height: 0, color: GREEN };
    };
    bakePlanetMap(base, sampler);
    expect(seen).toHaveLength(hexesInRange(2).length);
  });

  it('keeps a cell whose centre misses but whose ring hits', () => {
    const sampler: HeightColorSampler = (x, z) =>
      x === 0 && z === 0 ? null : { height: 1, color: GREEN };
    const map = bakePlanetMap({ ...base, samplesPerCell: 7 }, sampler);
    expect(map.tileAt(0, 0)).toBeDefined();
  });
});
