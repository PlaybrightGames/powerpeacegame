import { describe, it, expect } from 'vitest';
import { boatSink, bridgeSectionsFromLive, bridgeSectionsFromRows, deckPlacement, roadWorldY, undersideWorldY } from './bridgeBoard';
import { buildBridgeIndex } from '../lib/bridges';
import { BRIDGE_ART_CUTS } from '../lib/bridgeGeometry';
import { hexesInRange } from '../lib/hex';
import { loadPlanetMap } from '../lib/mapData';
import type { TerrainType } from '../lib/terrain';
import type { BoardPieceRow, LivePiece } from './livePieces';

// A river at q = 0, 1; the west bank (q < 0) stands at 2, the east bank at 1.5, the water at 0.
const map = loadPlanetMap({
  planetId: 'p',
  tiles: hexesInRange(4).map(({ q, r }) => ({
    q, r, height: 0, layer: 0, type: (q === 0 || q === 1 ? 'ocean' : 'plain') as TerrainType,
  })),
});
const groundAt = (q: number) => (q < 0 ? 2 : q > 1 ? 1.5 : 0);
const S = 0.02;
const STEP = 2.6;

describe('reading bridge sections off the board', () => {
  it('takes only Bridge facilities on the planet asked for, with their facing', () => {
    const rows: BoardPieceRow[] = [
      { kind: 'facility', id: 1, nation: 'A', type_key: 'Bridge', planet_id: 'p', q: 0, r: 0, layer: 0, facing: 30 },
      { kind: 'facility', id: 2, nation: 'A', type_key: 'Launcher', planet_id: 'p', q: 2, r: 0, layer: 0, facing: 90 },
      { kind: 'facility', id: 3, nation: 'A', type_key: 'Bridge', planet_id: 'other', q: 0, r: 0, layer: 0, facing: 30 },
      { kind: 'unit', id: 4, nation: 'A', type_key: 'Truck', planet_id: 'p', q: 1, r: 0, layer: 0 },
    ];
    expect(bridgeSectionsFromRows(rows, 'p')).toEqual([{ key: 'facility:1', q: 0, r: 0, facing: 30 }]);
    const live = [{ key: 'pending:x', kind: 'facility', typeKey: 'Bridge', q: 1, r: 0, facing: 210 }] as LivePiece[];
    expect(bridgeSectionsFromLive(live)).toEqual([{ key: 'pending:x', q: 1, r: 0, facing: 210 }]);
  });
});

describe('deckPlacement — level with the higher bank', () => {
  const idx = buildBridgeIndex([{ key: 'a', q: 0, r: 0, facing: 30 }, { key: 'b', q: 1, r: 0, facing: 30 }], map);

  it('stands every section at the higher bank and steepens the ramp down to the lower one', () => {
    const a = deckPlacement(idx.at(0, 0)!, (q) => groundAt(q), STEP, S);
    const b = deckPlacement(idx.at(1, 0)!, (q) => groundAt(q), STEP, S);
    expect(a.base).toBe(2);
    expect(b.base).toBe(2);
    expect(a.shape.length).toBeCloseTo(STEP / S, 9);
    expect(a.shape.drop).toEqual({ minus: 0, plus: 0 });
    expect(b.shape.drop!.plus).toBeCloseTo(0.5 / S, 9);
  });

  it('the road is level on the deck and meets each bank at its foot', () => {
    const a = deckPlacement(idx.at(0, 0)!, (q) => groundAt(q), STEP, S);
    const b = deckPlacement(idx.at(1, 0)!, (q) => groundAt(q), STEP, S);
    expect(roadWorldY(a, 0)).toBeCloseTo(2 + (BRIDGE_ART_CUTS.roadTop - BRIDGE_ART_CUTS.foot) * S, 9);
    expect(roadWorldY(a, -STEP / 2)).toBeCloseTo(2, 9);
    expect(roadWorldY(b, STEP / 2)).toBeCloseTo(1.5, 9);
  });

  it('lowers a boat just enough to pass beneath, and not at all when it already fits', () => {
    const a = deckPlacement(idx.at(0, 0)!, (q) => groundAt(q), STEP, S);
    const under = undersideWorldY(a);
    const sink = boatSink(a, 0, 3);
    expect(0 + 3 - sink).toBeLessThan(under);
    expect(boatSink(a, 0, 0.5)).toBe(0);
  });
});
