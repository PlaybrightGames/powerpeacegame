import { describe, it, expect } from 'vitest';
import { placeholderPlanetMap, demoScene } from './placeholderPlanet';
import { hexesInRange } from '../lib/hex';

describe('placeholderPlanetMap', () => {
  it('produces a valid map covering the disc, deterministically', () => {
    const a = placeholderPlanetMap(6, 1);
    const b = placeholderPlanetMap(6, 1);
    expect(a.tiles).toHaveLength(hexesInRange(6).length);
    expect(a.tiles).toEqual(b.tiles); // deterministic for a seed
    // layers stay within the 0..3 band the generator targets
    expect(a.tiles.every((t) => t.layer >= 0 && t.layer <= 3)).toBe(true);
  });

  it('differs with the seed (each planet looks different)', () => {
    expect(placeholderPlanetMap(6, 1).tiles).not.toEqual(placeholderPlanetMap(6, 2).tiles);
  });
});

describe('demoScene', () => {
  it('gives a flag, a facility, and a routed surface path with cumulative costs', () => {
    const map = placeholderPlanetMap(6, 1);
    const scene = demoScene(map);
    expect(map.tileAt(scene.flag.q, scene.flag.r)).toBeDefined();
    expect(map.tileAt(scene.facility.q, scene.facility.r)).toBeDefined();
    expect(scene.path.length).toBeGreaterThanOrEqual(1);
    expect(scene.cumulative).toHaveLength(scene.path.length);
    // the path is monotonic non-decreasing in cost
    for (let i = 1; i < scene.cumulative.length; i++) {
      expect(scene.cumulative[i]).toBeGreaterThanOrEqual(scene.cumulative[i - 1]);
    }
  });
});
