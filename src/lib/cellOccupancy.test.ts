import { describe, it, expect } from 'vitest';
import {
  cellTakenRefusal,
  occupantPhrase,
  occupantsAt,
  routeEndRefusal,
  rowOccupantsAt,
  type CellOccupant,
} from './cellOccupancy';

const unit = (typeKey: string, level: 'ground' | 'air' = 'ground', key = `unit:${typeKey}`): CellOccupant => ({
  kind: 'unit', typeKey, level, key,
});
const SHARE = 'Only Troops and Tanks can share a cell.';

describe('cellTakenRefusal — the server sentence for one piece per cell', () => {
  it('names the piece in the way, never the cell', () => {
    expect(cellTakenRefusal([unit('Truck')], { kind: 'unit', typeKey: 'Bomber', level: 'ground' })).toBe(
      `A Truck is already on that cell. ${SHARE}`,
    );
    expect(occupantPhrase('ICBM')).toBe('An ICBM is');
    expect(occupantPhrase('Troops')).toBe('Troops are');
  });

  it('lets Troops and Tanks share the ground, in any mix — and nothing else', () => {
    expect(cellTakenRefusal([unit('Troops'), unit('Tank', 'ground', 'unit:2')], { kind: 'unit', typeKey: 'Tank', level: 'ground' })).toBeNull();
    expect(cellTakenRefusal([unit('Truck')], { kind: 'unit', typeKey: 'Tank', level: 'ground' })).toBe(
      `A Truck is already on that cell. ${SHARE}`,
    );
    expect(cellTakenRefusal([unit('Tank')], { kind: 'unit', typeKey: 'Truck', level: 'ground' })).toBe(
      `A Tank is already on that cell. ${SHARE}`,
    );
  });

  it('keeps units off buildings and buildings off units', () => {
    const shed: CellOccupant = { kind: 'facility', typeKey: 'Launcher', level: 'ground', key: 'facility:1' };
    expect(cellTakenRefusal([shed], { kind: 'unit', typeKey: 'Tank', level: 'ground' })).toBe(
      'A Launcher stands on that cell. Units cannot stand on a building.',
    );
    expect(cellTakenRefusal([unit('Tank')], { kind: 'facility', typeKey: 'Launcher', level: 'ground' })).toBe(
      'A Tank is on that cell. A building needs a cell with no unit on it.',
    );
  });

  it('separates the air from the ground, and open space holds one', () => {
    expect(cellTakenRefusal([unit('Truck')], { kind: 'unit', typeKey: 'Bomber', level: 'air' })).toBeNull();
    expect(cellTakenRefusal([unit('Bomber', 'air')], { kind: 'unit', typeKey: 'Bomber', level: 'air' })).toBe(
      'A Bomber is already in the air there. Only one piece can hold a spot in the air.',
    );
    expect(cellTakenRefusal([unit('Transport', 'air')], { kind: 'unit', typeKey: 'Transport', level: 'air', inSpace: true })).toBe(
      'A Transport is already on that cell of open space. Only one piece can hold a cell of open space.',
    );
  });

  it('a piece is never in its own way', () => {
    expect(cellTakenRefusal([unit('Truck', 'ground', 'unit:7')], { kind: 'unit', typeKey: 'Truck', level: 'ground', key: 'unit:7' })).toBeNull();
  });
});

describe('who is on a cell', () => {
  it('a piece on its way is not on any cell; one that has arrived is', () => {
    const moving = { key: 'unit:1', kind: 'unit' as const, typeKey: 'Truck', q: 0, r: 0, planetId: 'p1', journey: { arrivesInterval: 10 } };
    expect(occupantsAt([moving], 'p1', 0, 0, 9)).toEqual([]);
    expect(occupantsAt([moving], 'p1', 0, 0, 11)).toHaveLength(1);
    expect(occupantsAt([moving], 'p1', 0, 0)).toEqual([]);
  });

  it('a flyer held in the air is in the air; a landed one on the ground', () => {
    const rows = [
      { kind: 'unit', id: 1, type_key: 'Bomber', planet_id: 'p1', q: 0, r: 0,
        route: [{ p: 'p1', a: true }, { p: 'p1' }], departed_interval: null, arrives_interval: null },
      { kind: 'unit', id: 2, type_key: 'Bomber', planet_id: 'p1', q: 1, r: 0, route: null },
    ];
    expect(rowOccupantsAt(rows, 'p1', 0, 0)[0].level).toBe('air');
    expect(rowOccupantsAt(rows, 'p1', 1, 0)[0].level).toBe('ground');
    expect(routeEndRefusal(rows, { id: 9, typeKey: 'Truck' }, 'p1', 0, 0)).toBeNull();
    expect(routeEndRefusal(rows, { id: 9, typeKey: 'Truck' }, 'p1', 1, 0)).toBe(`A Bomber is already on that cell. ${SHARE}`);
  });
});
