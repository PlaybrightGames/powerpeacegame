import { describe, it, expect } from 'vitest';
import {
  BRIDGE_FACINGS,
  bridgeAxis,
  bridgeFacingOf,
  bridgeStep,
  buildBridgeIndex,
  chainLengthIfPlaced,
  nextBridgeFacing,
  onBridgeDeck,
  type BridgeSectionInput,
} from './bridges';
import { axialToWorld, hexesInRange } from './hex';
import { loadPlanetMap, type PlanetMap } from './mapData';
import type { TerrainType } from './terrain';

/**
 * A strip of water two cells wide (q = 0 and q = 1) running down the middle of a plain disc — what a
 * bridge along (1,0) (facing 30) crosses from q = -1 to q = 2.
 */
function riverMap(waterQs: readonly number[] = [0, 1]): PlanetMap {
  const tiles = hexesInRange(5).map(({ q, r }) => {
    const type: TerrainType = waterQs.includes(q) ? 'ocean' : 'plain';
    return { q, r, height: 0, layer: type === 'ocean' ? 0 : 1, type };
  });
  return loadPlanetMap({ planetId: 'test', tiles });
}

const section = (q: number, r: number, facing = 30, k = `${q},${r}`): BridgeSectionInput => ({ key: k, q, r, facing });

describe('bridge facings', () => {
  it('are the six hex directions, and each points along a real neighbour', () => {
    expect(BRIDGE_FACINGS).toEqual([30, 90, 150, 210, 270, 330]);
    const layout = { orientation: 'flat' as const, size: 1 };
    for (const f of BRIDGE_FACINGS) {
      const axis = bridgeAxis(f)!;
      const w = axialToWorld(axis, layout);
      const angle = (Math.atan2(w.z, w.x) * 180) / Math.PI;
      // the model's long axis (cos f, sin f) lies along the axis, one way or the other
      const diff = (((angle - f) % 180) + 180) % 180;
      expect(Math.min(diff, 180 - diff)).toBeCloseTo(0, 6);
    }
  });

  it('opposite facings share an axis; non-bridge facings have none', () => {
    expect(bridgeAxis(30)).toEqual(bridgeAxis(210));
    expect(bridgeAxis(90)).toEqual(bridgeAxis(270));
    expect(bridgeAxis(150)).toEqual(bridgeAxis(330));
    expect(bridgeAxis(0)).toBeNull();
    expect(bridgeAxis(180)).toBeNull();
  });

  it('rotate round all six, and a building facing carried over starts at the first', () => {
    const seen = [30];
    for (let i = 0; i < 6; i++) seen.push(nextBridgeFacing(seen[seen.length - 1]));
    expect(seen).toEqual([30, 90, 150, 210, 270, 330, 30]);
    expect(nextBridgeFacing(0)).toBe(30);
    expect(bridgeFacingOf(180)).toBe(30);
    expect(bridgeFacingOf(150)).toBe(150);
  });
});

describe('joining sections into a bridge', () => {
  const map = riverMap();

  it('a 2-section bridge land-to-land is complete, with ramps outside and a join between', () => {
    const idx = buildBridgeIndex([section(0, 0), section(1, 0, 210)], map);
    const a = idx.at(0, 0)!;
    const b = idx.at(1, 0)!;
    expect(a.chainId).toBe(b.chainId);
    expect(a.complete).toBe(true);
    expect(a.ends).toEqual({ minus: 'ramp', plus: 'join' });
    expect(b.ends).toEqual({ minus: 'join', plus: 'ramp' });
    expect(a.landEnds).toEqual([{ q: -1, r: 0 }, { q: 2, r: 0 }]);
  });

  it('sections side by side, or facing different lines, do not join', () => {
    const idx = buildBridgeIndex([section(0, 0), section(0, 1)], map); // (0,1) is beside, not along (1,0)
    expect(idx.at(0, 0)!.chainId).not.toBe(idx.at(0, 1)!.chainId);
    const crossed = buildBridgeIndex([section(0, 0, 30), section(1, 0, 90)], map);
    expect(crossed.at(0, 0)!.chainId).not.toBe(crossed.at(1, 0)!.chainId);
  });

  it('one section short of the far bank is incomplete, with a broken end', () => {
    const idx = buildBridgeIndex([section(0, 0)], map);
    const a = idx.at(0, 0)!;
    expect(a.complete).toBe(false);
    expect(a.ends).toEqual({ minus: 'ramp', plus: 'broken' });
  });

  it('a destroyed middle section leaves two pieces broken toward the gap, not ramped', () => {
    const wide = riverMap([0, 1, 2]);
    const idx = buildBridgeIndex([section(0, 0), section(2, 0)], wide); // (1,0) was destroyed
    expect(idx.at(0, 0)!.ends).toEqual({ minus: 'ramp', plus: 'broken' });
    expect(idx.at(2, 0)!.ends).toEqual({ minus: 'broken', plus: 'ramp' });
    expect(idx.at(0, 0)!.complete).toBe(false);
    // and a new section in the gap mends it
    const mended = buildBridgeIndex([section(0, 0), section(1, 0), section(2, 0)], wide);
    expect(mended.at(1, 0)!.complete).toBe(true);
    expect(mended.at(0, 0)!.ends.plus).toBe('join');
  });

  it('may stand on land too (a valley): it only needs land past each end', () => {
    const idx = buildBridgeIndex([section(-2, 0)], map); // all plain around it
    expect(idx.at(-2, 0)!.complete).toBe(true);
  });

  it('the edge of the planet is not land', () => {
    const idx = buildBridgeIndex([section(5, 0)], map); // (6,0) is off the disc
    expect(idx.at(5, 0)!.ends.plus).toBe('broken');
  });
});

describe('the most sections one bridge may have', () => {
  it('counts the bridge a new section would join, both ways along its line', () => {
    const placed = [section(0, 0), section(1, 0)];
    expect(chainLengthIfPlaced(placed, 2, 0, 30)).toBe(3);
    expect(chainLengthIfPlaced([...placed, section(2, 0)], 3, 0, 210)).toBe(4);
    expect(chainLengthIfPlaced(placed, -1, 0, 90)).toBe(1); // a different line joins nothing
    expect(chainLengthIfPlaced(placed, 0, 0, 30, '0,0')).toBe(2); // re-orienting itself
  });
});

describe('driving on a bridge — ends only, and only when complete', () => {
  const map = riverMap();
  const done = buildBridgeIndex([section(0, 0), section(1, 0)], map);

  it('on at an end, across, and off at the other end are free steps', () => {
    expect(bridgeStep(done, { q: -1, r: 0 }, { q: 0, r: 0 })).toBe('free');
    expect(bridgeStep(done, { q: 0, r: 0 }, { q: 1, r: 0 })).toBe('free');
    expect(bridgeStep(done, { q: 1, r: 0 }, { q: 2, r: 0 })).toBe('free');
    expect(bridgeStep(done, { q: 1, r: 0 }, { q: 0, r: 0 })).toBe('free');
  });

  it('never onto or off it from the side', () => {
    expect(bridgeStep(done, { q: 0, r: 1 }, { q: 0, r: 0 })).toBe('blocked');
    expect(bridgeStep(done, { q: 0, r: 0 }, { q: 0, r: -1 })).toBe('blocked');
    expect(bridgeStep(done, { q: -1, r: 1 }, { q: 0, r: 0 })).toBe('blocked');
  });

  it('not at all while it is unfinished', () => {
    const half = buildBridgeIndex([section(0, 0)], map);
    expect(bridgeStep(half, { q: -1, r: 0 }, { q: 0, r: 0 })).toBe('blocked');
    expect(onBridgeDeck(half, 0, 0)).toBe(false);
    expect(onBridgeDeck(done, 0, 0)).toBe(true);
  });

  it('has no opinion about steps that touch no section', () => {
    expect(bridgeStep(done, { q: -2, r: 0 }, { q: -1, r: 0 })).toBeNull();
  });
});
