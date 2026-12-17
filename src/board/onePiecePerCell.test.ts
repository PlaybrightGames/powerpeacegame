/**
 * The board's gates for "one piece per cell, except Troops and Tanks" (founder, 2026-12-16;
 * migration 20261216212000). The placement and route pickers refuse a cell the server would, on the
 * click, in the server's own sentence (`src/lib/cellOccupancy.ts`).
 */
import { describe, it, expect } from 'vitest';
import { placementIntent, type PlaceablePiece } from './placementModel';
import { routeOffer, routableShipments } from './shipmentRouting';
import type { BoardPieceRow, LivePiece } from './livePieces';
import { loadPlanetMap, type PlanetMap } from '../lib/mapData';
import { hexesInRange } from '../lib/hex';
import { DEFAULT_TUNING } from '../lib/tuning';
import type { TerrainType } from '../lib/terrain';
import type { Planet } from '../types';

const map: PlanetMap = loadPlanetMap({
  planetId: 'p0',
  tiles: hexesInRange(5).map(({ q, r }) => ({ q, r, height: 0, layer: 0, type: 'plain' as TerrainType })),
});
const planets = [
  { planet_id: 'p0', slot: 0, name: 'p0', asset_ref: null, is_frontier: true },
] as unknown as Planet[];
const SHARE = 'Only Troops and Tanks can share a cell.';

const live = (key: string, typeKey: string, q: number, r: number, over: Partial<LivePiece> = {}): LivePiece =>
  ({ key, kind: key.split(':')[0], globalId: Number(key.split(':')[1]), slot: 0, q, r, layer: 0,
     nationId: 'B', typeKey, planetId: 'p0', facing: 0, ...over }) as LivePiece;
const piece = (key: string, typeKey: string): PlaceablePiece =>
  ({ key, kind: key.split(':')[0], globalId: Number(key.split(':')[1]), typeKey, label: typeKey }) as PlaceablePiece;

describe('placing: one piece per cell', () => {
  const base = { nationId: 'A', slot: 0, planets, map, q: 1, r: 0 };

  it('refuses a unit on another unit’s cell unless both are Troops or Tanks', () => {
    const pieces = [live('unit:1', 'Truck', 1, 0)];
    const intent = placementIntent({ ...base, pieces, piece: piece('unit:9', 'Tank') });
    expect(intent).toEqual({ ok: false, status: { tone: 'notice', message: `A Truck is already on that cell. ${SHARE}` } });
    const sharing = placementIntent({ ...base, pieces: [live('unit:2', 'Troops', 1, 0)], piece: piece('unit:9', 'Tank') });
    expect(sharing.ok).toBe(true);
  });

  it('refuses a unit on a building and a building on a unit, in the server’s words', () => {
    const onShed = placementIntent({ ...base, pieces: [live('facility:5', 'Launcher', 1, 0)], piece: piece('unit:9', 'Tank') });
    expect(onShed.ok === false && onShed.status.message).toBe('A Launcher stands on that cell. Units cannot stand on a building.');
    const onTank = placementIntent({ ...base, pieces: [live('unit:1', 'Tank', 1, 0)], piece: piece('facility:9', 'Launcher') });
    expect(onTank.ok === false && onTank.status.message).toBe('A Tank is on that cell. A building needs a cell with no unit on it.');
  });

  it('the ground under a hovering flyer is free', () => {
    const intent = placementIntent({ ...base, pieces: [live('unit:1', 'Bomber', 1, 0, { hover: 3 })], piece: piece('unit:9', 'Truck') });
    expect(intent.ok).toBe(true);
  });
});

describe('routing: refused where it would END UP', () => {
  const rows: BoardPieceRow[] = [
    { kind: 'unit', id: 50, nation: 'A', type_key: 'Truck', planet_id: 'p0', q: -3, r: 0, layer: 0 },
    { kind: 'unit', id: 60, nation: 'B', type_key: 'Tank', planet_id: 'p0', q: 3, r: 0, layer: 0 },
  ];
  const shipment = (unitType: string, unitId: number) => ({
    ...routableShipments([{ shipment_id: 1, origin_nation: 'A', destination_nation: null, destination: '',
      unit_type: unitType, unit_id: unitId, departed_at: null, origin_planet_id: null, origin_q: null, origin_r: null,
      dest_planet_id: null, dest_q: null, dest_r: null, route: null, cargo: [] }], 'A')[0],
    unitType,
  });
  const base = {
    nationId: 'A', slot: 0, planets, map, domain: 'surface' as const, tuning: DEFAULT_TUNING, speed: 1,
    intervalMs: 60000, origin: { planetId: 'p0', q: -3, r: 0 }, pieces: rows,
  };

  it('a Truck may not be sent to end on a Tank’s cell', () => {
    const offer = routeOffer({ ...base, shipment: shipment('Truck', 50), q: 3, r: 0 });
    expect(offer).toEqual({ ok: false, status: { tone: 'notice', message: `A Tank is already on that cell. ${SHARE}` } });
  });

  it('a Tank may, and passing through a taken cell is fine', () => {
    const offer = routeOffer({ ...base, shipment: shipment('Tank', 50), q: 3, r: 0 });
    expect(offer.ok).toBe(true);
  });
});
