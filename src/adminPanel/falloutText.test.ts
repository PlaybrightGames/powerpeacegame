// What a removal takes with it, in words (founder, 2026-12-26).
import { describe, it, expect } from 'vitest';
import type { FalloutRow } from './adminApi';
import { falloutHeading, falloutLines } from './falloutText';

const row = (over: Partial<FalloutRow>): FalloutRow => ({
  relation: 'attached', global_id: 1, piece_type: 'Defense Radar', type_id: 1, custom_name: null,
  group_size: 1, via_global_id: null, detail: null, ...over,
});

// The removal that started this: Military Base #2 took its radar and two stored Cruise Missiles.
const BASE: FalloutRow[] = [
  row({ relation: 'stored', global_id: 15, piece_type: 'Cruise Missile', type_id: 1 }),
  row({ relation: 'stored', global_id: 42, piece_type: 'Cruise Missile', type_id: 4 }),
  row({ relation: 'attached', global_id: 39, piece_type: 'Defense Radar', type_id: 1 }),
];

describe('falloutHeading', () => {
  it('counts the pieces', () => {
    expect(falloutHeading(BASE)).toBe('It also deletes 3 pieces:');
    expect(falloutHeading(BASE.slice(2))).toBe('It also deletes 1 piece:');
  });
  it('counts shipments apart from pieces', () => {
    const rows = [row({}), row({ relation: 'shipment', global_id: 9, piece_type: 'Shipment', type_id: null, detail: '20 Steel to Nation B' })];
    expect(falloutHeading(rows)).toBe('It also deletes 1 piece and 1 shipment:');
    expect(falloutHeading(rows.slice(1))).toBe('It also deletes 1 shipment:');
  });
  it('is null when nothing else goes', () => {
    expect(falloutHeading([])).toBeNull();
  });
});

describe('falloutLines', () => {
  it('says how each piece is tied to the one removed', () => {
    expect(falloutLines(BASE)).toEqual([
      'Cruise Missile #1, stored inside',
      'Cruise Missile #4, stored inside',
      'Defense Radar #1, attached to it',
    ]);
    expect(falloutLines([row({ relation: 'worker', piece_type: 'Worker', type_id: 3 })])).toEqual(['Worker #3, working here']);
    expect(falloutLines([row({ relation: 'aboard', piece_type: 'ICBM', type_id: 2 })])).toEqual(['ICBM #2, carried aboard']);
  });

  it('names the piece a rider is on when that piece goes too', () => {
    const rows = [
      row({ relation: 'stored', global_id: 102, piece_type: 'Bomber', type_id: 1 }),
      row({ relation: 'attached', global_id: 103, piece_type: 'Cruise Missile', type_id: 1, via_global_id: 102 }),
      row({ relation: 'aboard', global_id: 104, piece_type: 'Defense Radar', type_id: 2, via_global_id: 102 }),
    ];
    expect(falloutLines(rows)).toEqual([
      'Bomber #1, stored inside',
      'Cruise Missile #1, attached to Bomber #1',
      'Defense Radar #2, aboard Bomber #1',
    ]);
  });

  it('shows a group by its size and a shipment by what it carries', () => {
    expect(falloutLines([row({ relation: 'stored', piece_type: 'Troops', type_id: 2, group_size: 4 })])).toEqual(['Troops #2 ×4, stored inside']);
    expect(
      falloutLines([row({ relation: 'shipment', piece_type: 'Shipment', type_id: null, detail: '5 Coal, 20 Steel to Nation B' })]),
    ).toEqual(['The shipment it is carrying: 5 Coal, 20 Steel to Nation B']);
    expect(falloutLines([row({ relation: 'shipment', piece_type: 'Shipment', type_id: null, detail: null })])).toEqual([
      'The shipment it is carrying',
    ]);
  });
});
