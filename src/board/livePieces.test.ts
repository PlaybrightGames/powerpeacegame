import { describe, it, expect } from 'vitest';
import {
  boardPieces,
  boardRowsFromOwnTables,
  facingOf,
  livePieces,
  piecesBySlot,
  planetSlotsById,
  pieceColor,
  countByKind,
  ridersOf,
  SPACE_SLOT,
  type BoardPieceRow,
  type LivePiece,
} from './livePieces';
import type { Facility, Planet, Settlement, Unit } from '../types';
import { PLACEHOLDER_TILE_COLOR } from '../lib/boardLayout';
import { nationColors } from '../styleConstants';

// ── Fixtures ─────────────────────────────────────────────────────────────────
// Rows carry dozens of economy columns the board never reads; the factories build
// only the board-relevant ones and cast, so a schema addition elsewhere doesn't
// churn this file.

const planet = (planet_id: string, slot: number): Planet => ({
  planet_id,
  slot,
  name: planet_id,
  asset_ref: null,
  is_frontier: false,
});

type Pos = { planet_id: string | null; q: number | null; r: number | null; layer?: number | null };

const unit = (global_id: number, nation_id: string, pos: Pos, unit_type = 'Truck'): Unit =>
  ({ global_id, nation_id, unit_type, layer: null, ...pos }) as unknown as Unit;

const facility = (global_id: number, owner_nation: string, pos: Pos, facility_type = 'Mine'): Facility =>
  ({ global_id, owner_nation, facility_type, layer: null, ...pos }) as unknown as Facility;

const settlement = (
  global_id: number,
  owner_nation: string,
  pos: Pos,
  settlement_type = 'Town',
): Settlement =>
  ({ global_id, owner_nation, settlement_type, layer: null, ...pos }) as unknown as Settlement;

const EMPTY = { planets: [], units: [], facilities: [], settlements: [] };

describe('planetSlotsById', () => {
  it('maps each planet id to its DB slot', () => {
    const slots = planetSlotsById([planet('p-a', 0), planet('p-b', 3)]);
    expect(slots.get('p-a')).toBe(0);
    expect(slots.get('p-b')).toBe(3);
  });

  it('drops planets whose slot is outside the 2x2 layout', () => {
    const slots = planetSlotsById([planet('too-big', 4), planet('negative', -1), planet('fractional', 1.5)]);
    expect(slots.size).toBe(0);
  });
});

describe('livePieces', () => {
  it('returns nothing when there are no planets to place pieces on', () => {
    expect(
      livePieces({ ...EMPTY, units: [unit(1, 'A', { planet_id: 'p-a', q: 0, r: 0 })] }),
    ).toEqual([]);
  });

  it('returns nothing when no row carries a position (the normal state today)', () => {
    const pieces = livePieces({
      planets: [planet('p-a', 0)],
      units: [unit(1, 'A', { planet_id: null, q: null, r: null })],
      facilities: [facility(2, 'A', { planet_id: null, q: null, r: null })],
      settlements: [settlement(3, 'A', { planet_id: null, q: null, r: null })],
    });
    expect(pieces).toEqual([]);
  });

  it('places a piece on the slot its planet occupies, not on its array index', () => {
    const pieces = livePieces({
      ...EMPTY,
      planets: [planet('p-moon', 3)],
      units: [unit(7, 'B', { planet_id: 'p-moon', q: -2, r: 5, layer: 4 })],
    });
    expect(pieces).toEqual<LivePiece[]>([
      {
        key: 'unit:7',
        kind: 'unit',
        globalId: 7,
        slot: 3,
        q: -2,
        r: 5,
        layer: 4,
        nationId: 'B',
        typeKey: 'Truck',
        planetId: 'p-moon',
        // A unit never carries a stored facing — its heading comes from its route.
        facing: 0,
      },
    ]);
  });

  it('reads the owner from each table’s own column', () => {
    const pieces = livePieces({
      planets: [planet('p-a', 1)],
      units: [unit(1, 'A', { planet_id: 'p-a', q: 0, r: 0 })],
      facilities: [facility(2, 'C', { planet_id: 'p-a', q: 1, r: 0 })],
      settlements: [settlement(3, 'D', { planet_id: 'p-a', q: 0, r: 1 })],
    });
    expect(pieces.map((p) => [p.kind, p.nationId])).toEqual([
      ['settlement', 'D'],
      ['facility', 'C'],
      ['unit', 'A'],
    ]);
  });

  it('drops rows that are only half-placed or point at an unknown planet', () => {
    const pieces = livePieces({
      ...EMPTY,
      planets: [planet('p-a', 0)],
      units: [
        unit(1, 'A', { planet_id: 'p-a', q: 3, r: null }), // no r
        unit(2, 'A', { planet_id: 'p-a', q: null, r: 3 }), // no q
        unit(3, 'A', { planet_id: null, q: 1, r: 1 }), // no planet
        unit(4, 'A', { planet_id: 'p-ghost', q: 1, r: 1 }), // planet not on the board
        unit(5, 'A', { planet_id: 'p-a', q: 1, r: 1 }), // the only good one
      ],
    });
    expect(pieces.map((p) => p.globalId)).toEqual([5]);
  });

  it('keeps q/r of 0 (falsy but valid) and normalises a missing layer to null', () => {
    const pieces = livePieces({
      ...EMPTY,
      planets: [planet('p-a', 2)],
      settlements: [settlement(9, 'A', { planet_id: 'p-a', q: 0, r: 0, layer: null })],
    });
    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ q: 0, r: 0, layer: null, slot: 2 });
  });

  it('gives every piece a key unique across tables sharing a global_id', () => {
    const pieces = livePieces({
      planets: [planet('p-a', 0)],
      units: [unit(1, 'A', { planet_id: 'p-a', q: 0, r: 0 })],
      facilities: [facility(1, 'A', { planet_id: 'p-a', q: 1, r: 0 })],
      settlements: [settlement(1, 'A', { planet_id: 'p-a', q: 0, r: 1 })],
    });
    expect(new Set(pieces.map((p) => p.key)).size).toBe(3);
  });
});

describe('piecesBySlot', () => {
  it('buckets pieces onto their tiles and always returns one bucket per slot', () => {
    const pieces = livePieces({
      ...EMPTY,
      planets: [planet('p-a', 0), planet('p-b', 3)],
      units: [
        unit(1, 'A', { planet_id: 'p-a', q: 0, r: 0 }),
        unit(2, 'A', { planet_id: 'p-b', q: 0, r: 0 }),
        unit(3, 'A', { planet_id: 'p-b', q: 1, r: 0 }),
      ],
    });
    const bySlot = piecesBySlot(pieces);
    expect(bySlot).toHaveLength(4);
    expect(bySlot.map((b) => b.length)).toEqual([1, 0, 0, 2]);
  });
});

describe('pieceColor', () => {
  it('uses the shared per-nation palette', () => {
    expect(pieceColor('A')).toBe(nationColors.A);
  });

  it('falls back to the neutral placeholder tint for an unknown or absent owner', () => {
    expect(pieceColor('not-a-nation')).toBe(PLACEHOLDER_TILE_COLOR);
    expect(pieceColor(null)).toBe(PLACEHOLDER_TILE_COLOR);
  });

  // The dev palette is a stand-in until teams pick their own (founder, 2026-12-02), so a colour the
  // GAME holds has to win over it without anything else changing.
  it("prefers the nation's own chosen colour when the game holds one", () => {
    expect(pieceColor('A', { A: '#ff00aa' })).toBe('#ff00aa');
    expect(pieceColor('B', { A: '#ff00aa' })).toBe(nationColors.B);
  });

  it('ignores a chosen colour that is not set, rather than drawing a blank piece', () => {
    // `nation.piece_color` is NULL for all 26 nations today, and '' is what a cleared form sends.
    expect(pieceColor('A', { A: null })).toBe(nationColors.A);
    expect(pieceColor('A', { A: '' })).toBe(nationColors.A);
    expect(pieceColor('not-a-nation', { A: '#ff00aa' })).toBe(PLACEHOLDER_TILE_COLOR);
  });
});

describe('countByKind', () => {
  it('counts each kind, reporting zeros for kinds that are absent', () => {
    const pieces = livePieces({
      planets: [planet('p-a', 0)],
      units: [unit(1, 'A', { planet_id: 'p-a', q: 0, r: 0 })],
      facilities: [],
      settlements: [
        settlement(2, 'A', { planet_id: 'p-a', q: 1, r: 0 }),
        settlement(3, 'A', { planet_id: 'p-a', q: 2, r: 0 }),
      ],
    });
    expect(countByKind(pieces)).toEqual({ unit: 1, facility: 0, settlement: 2 });
  });
});

// ── boardPieces: the SHARED, all-nations projection ──────────────────────────

describe('boardPieces', () => {
  const planets = [
    { planet_id: 'p0', slot: 0 },
    { planet_id: 'p1', slot: 1 },
  ] as unknown as Planet[];

  const row = (over: Partial<BoardPieceRow> = {}): BoardPieceRow => ({
    kind: 'facility',
    id: 1,
    nation: 'A',
    type_key: 'Tier I Factory',
    planet_id: 'p1',
    q: 3,
    r: 1,
    layer: 0,
    ...over,
  });

  it('draws pieces from EVERY nation, not just one', () => {
    const pieces = boardPieces(
      [row({ id: 1, nation: 'A' }), row({ id: 2, nation: 'B' }), row({ id: 3, nation: 'Q' })],
      planets,
    );
    expect(pieces.map((p) => p.nationId)).toEqual(['A', 'B', 'Q']);
  });

  it('maps each kind onto its own silhouette and a unique key', () => {
    const pieces = boardPieces(
      [
        row({ kind: 'facility', id: 7 }),
        row({ kind: 'settlement', id: 7, type_key: 'Town' }),
        row({ kind: 'unit', id: 7, type_key: 'Truck' }),
      ],
      planets,
    );
    expect(pieces.map((p) => p.kind)).toEqual(['facility', 'settlement', 'unit']);
    // `id` is only unique per table, so the kind has to be part of the React key.
    expect(new Set(pieces.map((p) => p.key)).size).toBe(3);
  });

  it('puts a piece on the slot its planet occupies', () => {
    const [piece] = boardPieces([row({ planet_id: 'p0' })], planets);
    expect(piece.slot).toBe(0);
  });

  it('drops rows the board cannot place rather than guessing', () => {
    expect(boardPieces([row({ planet_id: 'nowhere' })], planets)).toEqual([]);
    expect(boardPieces([row({ q: null })], planets)).toEqual([]);
    expect(boardPieces([row({ r: 1.5 })], planets)).toEqual([]);
    expect(boardPieces([row({ kind: 'asteroid' })], planets)).toEqual([]);
  });

  it('keeps a unit parked in open space — no planet, but a cell — and puts it on no tile', () => {
    const [piece] = boardPieces([row({ kind: 'unit', type_key: 'Transport', planet_id: null, q: 12, r: -4 })], planets);
    expect(piece).toMatchObject({ kind: 'unit', planetId: null, slot: SPACE_SLOT, q: 12, r: -4 });
    expect(piecesBySlot([piece]).every((bucket) => bucket.length === 0)).toBe(true);
  });

  it('only a unit parks in space: a planetless building, or a unit with no cell, is still dropped', () => {
    expect(boardPieces([row({ kind: 'facility', planet_id: null })], planets)).toEqual([]);
    expect(boardPieces([row({ kind: 'unit', planet_id: null, q: null })], planets)).toEqual([]);
  });

  it('agrees with livePieces about a row they both see', () => {
    const shared = boardPieces([row({ id: 42, kind: 'unit', type_key: 'Truck', nation: 'A' })], planets);
    const own = livePieces({
      planets,
      units: [{ global_id: 42, nation_id: 'A', unit_type: 'Truck', planet_id: 'p1', q: 3, r: 1, layer: 0 }] as unknown as Unit[],
      facilities: [],
      settlements: [],
    });
    expect(shared).toEqual(own);
  });

  it('returns nothing without planets — a slot map is what makes a row drawable', () => {
    expect(boardPieces([row()], [])).toEqual([]);
    expect(boardPieces(null, planets)).toEqual([]);
  });
});

/**
 * `facing` comes off `board_pieces` and must survive the trip into the draw model, including
 * against a database where 20261211100000_structure_facing.sql has not been applied yet — those
 * rows have no column at all and must draw at 0 rather than not draw.
 */
describe('facing', () => {
  it('keeps a stored quarter-turn', () => {
    expect(facingOf(270)).toBe(270);
    expect(facingOf(0)).toBe(0);
  });

  it('folds a row from before the column existed to 0', () => {
    expect(facingOf(undefined)).toBe(0);
    expect(facingOf(null)).toBe(0);
  });

  it('accepts a numeric that arrived as a string over the wire', () => {
    expect(facingOf('90')).toBe(90);
  });

  it('refuses anything that is not a quarter-turn', () => {
    expect(facingOf(45)).toBe(0);
    expect(facingOf(360)).toBe(0);
    expect(facingOf('nonsense')).toBe(0);
  });

  it('carries the turn from a board_pieces row onto the drawn piece', () => {
    const pieces = boardPieces(
      [{ kind: 'facility', id: 9, nation: 'A', type_key: 'Mine', planet_id: 'p-test', q: 0, r: 0, layer: 1, facing: 180 }],
      [planet('p-test', 0)],
    );
    expect(pieces).toHaveLength(1);
    expect(pieces[0].facing).toBe(180);
  });

  it('a unit keeps any whole degree it points at (20261216211000); a structure still only a quarter turn', () => {
    const pieces = boardPieces(
      [
        { kind: 'unit', id: 1, nation: 'A', type_key: 'Troops', planet_id: 'p-test', q: 0, r: 0, layer: 0, facing: 300 },
        { kind: 'unit', id: 2, nation: 'A', type_key: 'Troops', planet_id: 'p-test', q: 1, r: 0, layer: 0, facing: '37' },
        { kind: 'facility', id: 3, nation: 'A', type_key: 'Mine', planet_id: 'p-test', q: 2, r: 0, layer: 0, facing: 37 },
      ],
      [planet('p-test', 0)],
    );
    expect(pieces.map((p) => p.facing)).toEqual([300, 37, 0]);
  });
});

// ── Military: riders, and units that are off the board (MILITARY_DESIGN §1, rule 12) ──────────

describe('riders on the board', () => {
  const planets = [planet('p1', 1)];

  it('carries a host’s riders from the board_pieces row onto the drawn piece', () => {
    const riders = [
      { type: 'Cruise Missile', count: 2 },
      { type: 'Defense Radar', count: 1 },
    ];
    const [piece] = boardPieces(
      [{ kind: 'unit', id: 4, nation: 'A', type_key: 'Missile Satellite', planet_id: 'p1', q: 0, r: 0, layer: 0, riders }],
      planets,
    );
    expect(piece.riders).toEqual(riders);
  });

  it('carries a FACILITY host’s riders too — a radar on a Military Base', () => {
    const [piece] = boardPieces(
      [{ kind: 'facility', id: 2, nation: 'A', type_key: 'Military Base', planet_id: 'p1', q: 0, r: 0, layer: 0, riders: [{ type: 'Defense Radar', count: 1 }] }],
      planets,
    );
    expect(piece.riders).toEqual([{ type: 'Defense Radar', count: 1 }]);
  });

  it('leaves `riders` ABSENT for a piece carrying nothing, or a row from before the column', () => {
    const pieces = boardPieces(
      [
        { kind: 'unit', id: 1, nation: 'A', type_key: 'Tank', planet_id: 'p1', q: 0, r: 0, layer: 0, riders: [] },
        { kind: 'unit', id: 2, nation: 'A', type_key: 'Tank', planet_id: 'p1', q: 1, r: 0, layer: 0 },
        { kind: 'unit', id: 3, nation: 'A', type_key: 'Tank', planet_id: 'p1', q: 2, r: 0, layer: 0, riders: null },
      ],
      planets,
    );
    for (const p of pieces) expect(p).not.toHaveProperty('riders');
  });

  it('never gives a settlement riders', () => {
    const [piece] = boardPieces(
      [{ kind: 'settlement', id: 5, nation: 'A', type_key: 'Town', planet_id: 'p1', q: 0, r: 0, layer: 0, riders: [{ type: 'ICBM', count: 1 }] }],
      planets,
    );
    expect(piece).not.toHaveProperty('riders');
  });
});

describe('ridersOf — reading the riders column defensively', () => {
  it('orders by type and keeps whole positive counts', () => {
    expect(ridersOf([{ type: 'ICBM', count: 1 }, { type: 'Defense Radar', count: 1 }])).toEqual([
      { type: 'Defense Radar', count: 1 },
      { type: 'ICBM', count: 1 },
    ]);
  });

  it('adds up a type listed twice, and reads a count sent as a string', () => {
    expect(ridersOf([{ type: 'Cruise Missile', count: 1 }, { type: 'Cruise Missile', count: '1' }])).toEqual([
      { type: 'Cruise Missile', count: 2 },
    ]);
  });

  it('drops anything malformed rather than failing the board', () => {
    expect(ridersOf(null)).toEqual([]);
    expect(ridersOf('nonsense')).toEqual([]);
    expect(ridersOf([null, { type: '' , count: 1 }, { type: 'ICBM', count: 0 }, { type: 'ICBM', count: 1.5 }, { count: 2 }])).toEqual([]);
  });
});

describe('units that are not on the board', () => {
  const planets = [planet('p1', 1)];
  // A stored unit that still carries a position — live row #15 did, before the A1 migration.
  const storedButPositioned = { ...unit(15, 'A', { planet_id: 'p1', q: -1, r: 0 }, 'Cruise Missile'), inactive_facility: 2, is_active: false } as Unit;
  const rider = { ...unit(16, 'A', { planet_id: 'p1', q: 1, r: 0 }, 'ICBM'), hosting: 'attachment', host_unit: 20 } as Unit;
  const cargo = { ...unit(17, 'A', { planet_id: 'p1', q: 2, r: 0 }, 'Defense Radar'), hosting: 'cargo', host_unit: 21 } as Unit;
  const plain = unit(18, 'A', { planet_id: 'p1', q: 3, r: 0 }, 'Tank');

  it('livePieces draws only placed units — never one stored, attached or carried', () => {
    const pieces = livePieces({ ...EMPTY, planets, units: [storedButPositioned, rider, cargo, plain] });
    expect(pieces.map((p) => p.globalId)).toEqual([18]);
  });

  it('the own-table fallback leaves them out too, as the view does', () => {
    const rows = boardRowsFromOwnTables({ ...EMPTY, planets, units: [storedButPositioned, rider, cargo, plain] });
    expect(rows.filter((r) => r.kind === 'unit').map((r) => r.id)).toEqual([18]);
  });
});

describe('boardRowsFromOwnTables', () => {
  const planets = [planet('p1', 1)];

  it('turns each own row into a board_pieces row', () => {
    const rows = boardRowsFromOwnTables({
      planets,
      units: [unit(1, 'A', { planet_id: 'p1', q: 0, r: 0, layer: 2 })],
      facilities: [facility(2, 'A', { planet_id: 'p1', q: 1, r: 0 })],
      settlements: [settlement(3, 'A', { planet_id: 'p1', q: 2, r: 0 })],
    });
    expect(rows).toEqual<BoardPieceRow[]>([
      { kind: 'facility', id: 2, nation: 'A', type_key: 'Mine', planet_id: 'p1', q: 1, r: 0, layer: null, riders: [], group_size: 1 },
      { kind: 'settlement', id: 3, nation: 'A', type_key: 'Town', planet_id: 'p1', q: 2, r: 0, layer: null, riders: [], group_size: 1 },
      { kind: 'unit', id: 1, nation: 'A', type_key: 'Truck', planet_id: 'p1', q: 0, r: 0, layer: 2, riders: [], group_size: 1 },
    ]);
  });

  // Founder, 2026-12-16 (R2-7): Troops and Space Fighters combine into one piece of up to four.
  it('carries a group’s size, as the view does, and draws it as one piece with its size', () => {
    const group = { ...unit(7, 'A', { planet_id: 'p1', q: 0, r: 0 }, 'Troops'), group_size: 3 } as Unit;
    const single = unit(8, 'A', { planet_id: 'p1', q: 1, r: 0 }, 'Troops');
    const rows = boardRowsFromOwnTables({ ...EMPTY, planets, units: [group, single] });
    expect(rows.map((r) => r.group_size)).toEqual([3, 1]);
    const drawn = boardPieces(rows, planets);
    expect(drawn.find((p) => p.key === 'unit:7')?.groupSize).toBe(3);
    // A single unit carries no size at all, so it is exactly the shape it always was.
    expect(drawn.find((p) => p.key === 'unit:8')).not.toHaveProperty('groupSize');
    expect(livePieces({ ...EMPTY, planets, units: [group, single] }).find((p) => p.key === 'unit:7')?.groupSize).toBe(3);
  });

  // Founder, 2026-12-17: "no workers should be allowed to be on the board".
  it('never draws a Worker as a piece, even from older data', () => {
    const drawn = boardPieces(
      [
        { kind: 'facility', id: 2, nation: 'A', type_key: 'Tier I Factory', planet_id: 'p1', q: 4, r: 0, layer: 0 },
        { kind: 'unit', id: 9, nation: 'A', type_key: 'Worker', planet_id: 'p1', q: 6, r: 0, layer: 0 },
      ],
      planets,
    );
    expect(drawn.map((p) => p.key)).toEqual(['facility:2']);
  });

  it('lists each host’s attachments, counted from the same rows — but never cargo', () => {
    const host = unit(10, 'A', { planet_id: 'p1', q: 0, r: 0 }, 'Battleship');
    const base = facility(2, 'A', { planet_id: 'p1', q: 4, r: 0 }, 'Military Base');
    const m1 = { ...unit(11, 'A', { planet_id: null, q: null, r: null }, 'Cruise Missile'), hosting: 'attachment', host_unit: 10 } as Unit;
    const m2 = { ...unit(12, 'A', { planet_id: null, q: null, r: null }, 'Cruise Missile'), hosting: 'attachment', host_unit: 10 } as Unit;
    const radar = { ...unit(13, 'A', { planet_id: null, q: null, r: null }, 'Defense Radar'), hosting: 'attachment', host_facility: 2 } as Unit;
    const aboard = { ...unit(14, 'A', { planet_id: null, q: null, r: null }, 'ICBM'), hosting: 'cargo', host_unit: 10 } as Unit;
    const rows = boardRowsFromOwnTables({ ...EMPTY, planets, units: [host, m1, m2, radar, aboard], facilities: [base] });
    expect(rows.find((r) => r.kind === 'unit' && r.id === 10)?.riders).toEqual([{ type: 'Cruise Missile', count: 2 }]);
    expect(rows.find((r) => r.kind === 'facility' && r.id === 2)?.riders).toEqual([{ type: 'Defense Radar', count: 1 }]);
    // …and the drawn pieces carry them through, as they would from the view.
    const drawn = boardPieces(rows, planets);
    expect(drawn.find((p) => p.key === 'unit:10')?.riders).toEqual([{ type: 'Cruise Missile', count: 2 }]);
  });
});
