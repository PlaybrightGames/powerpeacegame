import { describe, it, expect } from 'vitest';
import {
  REFUSAL_MESSAGE,
  baseCellsFor,
  baseRefusal,
  checkPlacement,
  layerAt,
  occupiedStructureCells,
  offLandWarning,
  pieceLabel,
  placeContextFor,
  placementIntent,
  planetForSlot,
  refusalStatus,
  statusFromRpc,
  terrainList,
  terrainRuleOf,
  unplacedPieces,
  type PlaceablePiece,
  seaUnitTerrains,
} from './placementModel';
import { livePieces, type LivePiece } from './livePieces';
import { loadPlanetMap, type PlanetMap } from '../lib/mapData';
import { hexesInRange } from '../lib/hex';
import type { Facility, Planet, Settlement, Unit } from '../types';
import type { TerrainType } from '../lib/terrain';

// ── Fixtures ─────────────────────────────────────────────────────────────────
// Rows carry dozens of economy columns none of this reads, so the factories build only the
// placement-relevant ones and cast (same convention as livePieces.test.ts).

type Pos = { planet_id?: string | null; q?: number | null; r?: number | null };
const UNPLACED: Pos = { planet_id: null, q: null, r: null };

const unit = (global_id: number, nation_id: string, pos: Pos = UNPLACED, unit_type = 'Truck'): Unit =>
  ({ global_id, nation_id, unit_type, layer: null, ...UNPLACED, ...pos }) as unknown as Unit;

const facility = (
  global_id: number,
  owner_nation: string,
  pos: Pos = UNPLACED,
  facility_type = 'Mine',
): Facility =>
  ({ global_id, owner_nation, facility_type, layer: null, ...UNPLACED, ...pos }) as unknown as Facility;

const settlement = (
  global_id: number,
  owner_nation: string,
  pos: Pos = UNPLACED,
  settlement_type = 'Town',
): Settlement =>
  ({ global_id, owner_nation, settlement_type, layer: null, ...UNPLACED, ...pos }) as unknown as Settlement;

const planet = (planet_id: string, slot: number, is_frontier = false): Planet => ({
  planet_id,
  slot,
  name: planet_id,
  asset_ref: null,
  is_frontier,
});

const EMPTY_ROWS = { units: [], facilities: [], settlements: [] };

/** A disc of `radius` cells, all `type`, with an optional per-cell override. */
function discMap(radius: number, type: TerrainType, overrides: Record<string, TerrainType> = {}): PlanetMap {
  return loadPlanetMap({
    planetId: 'p-test',
    tiles: hexesInRange(radius).map((h) => ({
      q: h.q,
      r: h.r,
      height: 0,
      layer: 2,
      type: overrides[`${h.q},${h.r}`] ?? type,
    })),
  });
}

/** Build live pieces the same way the board does, so the fixtures can't drift from reality. */
function live(rows: {
  units?: Unit[];
  facilities?: Facility[];
  settlements?: Settlement[];
}): LivePiece[] {
  return livePieces({
    planets: [planet('p-test', 0)],
    units: rows.units ?? [],
    facilities: rows.facilities ?? [],
    settlements: rows.settlements ?? [],
  });
}

// ── The player's unplaced pieces ─────────────────────────────────────────────

describe('unplacedPieces', () => {
  it('lists every piece with no board position, structures first', () => {
    const pieces = unplacedPieces({
      units: [unit(1, 'A')],
      facilities: [facility(2, 'A')],
      settlements: [settlement(3, 'A')],
    });
    expect(pieces.map((p) => [p.kind, p.globalId])).toEqual([
      ['settlement', 3],
      ['facility', 2],
      ['unit', 1],
    ]);
  });

  // Founder, 2026-12-17: "no workers should be allowed to be on the board".
  it('never offers a Worker to place — workers are drawn at the facility they work', () => {
    const pieces = unplacedPieces({ ...EMPTY_ROWS, units: [unit(1, 'A', UNPLACED, 'Worker'), unit(2, 'A')] });
    expect(pieces.map((p) => p.globalId)).toEqual([2]);
  });

  it('excludes pieces that already carry a full position', () => {
    const pieces = unplacedPieces({
      ...EMPTY_ROWS,
      units: [unit(1, 'A', { planet_id: 'p-test', q: 0, r: 0 }), unit(2, 'A')],
    });
    expect(pieces.map((p) => p.globalId)).toEqual([2]);
  });

  it('treats a half-written position as unplaced, so a broken row is still recoverable', () => {
    const pieces = unplacedPieces({
      ...EMPTY_ROWS,
      units: [unit(1, 'A', { planet_id: 'p-test', q: 3, r: null })],
      // A STRUCTURE with a cell but no planet is half-written (only a unit can stand in open space).
      settlements: [settlement(2, 'A', { planet_id: null, q: 1, r: 1 })],
    });
    expect(pieces.map((p) => [p.kind, p.globalId])).toEqual([
      ['settlement', 2],
      ['unit', 1],
    ]);
  });

  it('does not offer a unit parked in OPEN SPACE — it is placed, and a placed piece is never re-placed (rule 1)', () => {
    // A cell with no planet is open space between the planets (MILITARY_DESIGN.md §1). Before the
    // military rules this row was listed as "unplaced" and placing it again would have teleported it.
    const pieces = unplacedPieces({
      ...EMPTY_ROWS,
      units: [unit(1, 'A', { planet_id: null, q: 1, r: 1 }), unit(2, 'A')],
    });
    expect(pieces.map((p) => p.globalId)).toEqual([2]);
  });

  describe('the military unit states', () => {
    const military = (global_id: number, extra: Partial<Unit>): Unit =>
      ({ ...unit(global_id, 'A', UNPLACED, 'Cruise Missile'), hosting: null, host_unit: null, host_facility: null, inactive_facility: null, is_active: true, ...extra }) as Unit;
    const BASE = { ...facility(9, 'A', { planet_id: 'p-test', q: 0, r: 0 }, 'Military Base'), type_id: 1, custom_name: null } as Facility;

    it('leaves out a unit attached to a host, or aboard a carrier — it goes where its host goes', () => {
      const pieces = unplacedPieces({
        ...EMPTY_ROWS,
        units: [
          military(1, { hosting: 'attachment', host_unit: 5 }),
          military(2, { hosting: 'cargo', host_unit: 6 }),
          military(3, {}),
        ],
      });
      expect(pieces.map((p) => p.globalId)).toEqual([3]);
    });

    it('offers a unit stored (dormant) in a base, carrying where its base stands — no activating first', () => {
      const pieces = unplacedPieces({
        ...EMPTY_ROWS,
        facilities: [BASE],
        units: [military(1, { inactive_facility: 9, is_active: false })],
      });
      const piece = pieces.find((p) => p.kind === 'unit');
      expect(piece?.base).toEqual({ globalId: 9, label: 'Military Base #1', planetId: 'p-test', q: 0, r: 0 });
      expect(piece?.label).toBe('Cruise Missile #1 — in Military Base #1');
    });

    it('still offers a stored unit whose base it cannot see, so the refusal can say why', () => {
      const pieces = unplacedPieces({ ...EMPTY_ROWS, units: [military(1, { inactive_facility: 9, is_active: false })] });
      expect(pieces[0].base).toEqual({ globalId: 9, label: 'Military Base', planetId: null, q: null, r: null });
    });

    it('gives a roster unit no base, so its placement rules are unchanged', () => {
      const pieces = unplacedPieces({ ...EMPTY_ROWS, units: [military(1, {})] });
      expect(pieces[0].base).toBeUndefined();
      expect(pieces[0].label).toBe('Cruise Missile #1');
    });
  });

  it('keeps q/r of 0 as a real position rather than a falsy blank', () => {
    const pieces = unplacedPieces({
      ...EMPTY_ROWS,
      settlements: [settlement(1, 'A', { planet_id: 'p-test', q: 0, r: 0 })],
    });
    expect(pieces).toEqual([]);
  });

  it('drops rows owned by another nation when a nation is given', () => {
    const pieces = unplacedPieces({
      units: [unit(1, 'A'), unit(2, 'B')],
      facilities: [facility(3, 'B')],
      settlements: [settlement(4, 'A')],
      nationId: 'A',
    });
    expect(pieces.map((p) => p.globalId)).toEqual([4, 1]);
  });

  it('gives every piece a key unique across tables sharing a global_id', () => {
    const pieces = unplacedPieces({
      units: [unit(1, 'A')],
      facilities: [facility(1, 'A')],
      settlements: [settlement(1, 'A')],
    });
    expect(new Set(pieces.map((p) => p.key)).size).toBe(3);
  });

  it('labels a piece by its DB type key, falling back to the kind', () => {
    expect(pieceLabel('unit', 'Truck', 12)).toBe('Truck #12');
    expect(pieceLabel('facility', null, 7)).toBe('Facility #7');
    expect(pieceLabel('settlement', '', 3)).toBe('Settlement #3');
  });
});

// ── Board lookups ────────────────────────────────────────────────────────────

describe('planetForSlot', () => {
  it('finds the planet occupying a slot', () => {
    const found = planetForSlot([planet('p-a', 0), planet('p-moon', 3, true)], 3);
    expect(found?.planet_id).toBe('p-moon');
    expect(found?.is_frontier).toBe(true);
  });

  it('returns null for a tile with no planet row, so nothing is placed on a guess', () => {
    expect(planetForSlot([planet('p-a', 0)], 2)).toBeNull();
    expect(planetForSlot([], 0)).toBeNull();
  });
});

describe('occupiedStructureCells', () => {
  it('blocks the cells of settlements and facilities', () => {
    const cells = occupiedStructureCells(
      live({
        settlements: [settlement(1, 'A', { planet_id: 'p-test', q: 1, r: 0 })],
        facilities: [facility(2, 'A', { planet_id: 'p-test', q: 0, r: 2 })],
      }),
    );
    expect([...cells].sort()).toEqual(['0,2', '1,0']);
  });

  it('does NOT block a unit’s cell — place_piece() does not either', () => {
    const cells = occupiedStructureCells(
      live({ units: [unit(1, 'A', { planet_id: 'p-test', q: 1, r: 1 })] }),
    );
    expect(cells.size).toBe(0);
  });
});

// ── The client-side gate ─────────────────────────────────────────────────────

describe('checkPlacement', () => {
  const base = { nationId: 'A', frontier: false, pieces: [] as LivePiece[] };

  it('allows a buildable cell', () => {
    expect(checkPlacement(0, 0, { ...base, map: discMap(3, 'plain') })).toEqual({ ok: true });
  });

  it('refuses a cell outside the baked map', () => {
    expect(checkPlacement(99, 0, { ...base, map: discMap(2, 'plain') })).toEqual({
      ok: false,
      reason: 'off-map',
    });
  });

  it('refuses ocean — the terrain rule the server cannot enforce', () => {
    const map = discMap(2, 'plain', { '1,0': 'ocean' });
    expect(checkPlacement(1, 0, { ...base, map })).toEqual({
      ok: false,
      reason: 'unbuildable-terrain',
    });
  });

  it('refuses a cell already carrying a structure', () => {
    const pieces = live({ facilities: [facility(1, 'A', { planet_id: 'p-test', q: 1, r: 0 })] });
    expect(checkPlacement(1, 0, { ...base, map: discMap(3, 'plain'), pieces })).toEqual({
      ok: false,
      reason: 'occupied',
    });
  });

  it('refuses a cell the host has painted as another nation’s', () => {
    const map = discMap(3, 'plain');
    const cellOwner = (q: number, r: number) => (q === 1 && r === 0 ? 'B' : null);
    expect(checkPlacement(1, 0, { ...base, map, cellOwner })).toEqual({
      ok: false,
      reason: 'not-your-land',
    });
    expect(checkPlacement(0, 0, { ...base, map, cellOwner })).toEqual({ ok: true });
  });

  it('allows another nation’s cell once a build right covers it', () => {
    const map = discMap(3, 'plain');
    const cellOwner = () => 'B';
    expect(
      checkPlacement(1, 0, { ...base, map, cellOwner, buildRights: [{ from: 'B', planetId: null, q: 1, r: 0, piece: null }] }),
    ).toEqual({ ok: true });
  });

  it('no longer cares where the nation’s settlements are', () => {
    // The radius rule is gone: a settlement confers no territory, so a far cell on unpainted land
    // is buildable and a neighbouring cell owned by someone else is not.
    const pieces = live({ settlements: [settlement(1, 'A', { planet_id: 'p-test', q: 0, r: 0 })] });
    expect(checkPlacement(5, 0, { ...base, map: discMap(6, 'plain'), pieces })).toEqual({ ok: true });
  });

  it('leaves a frontier planet open to everyone', () => {
    const pieces = live({ settlements: [settlement(1, 'B', { planet_id: 'p-test', q: 0, r: 0 })] });
    const map = discMap(6, 'plain');
    expect(checkPlacement(5, 0, { ...base, map, pieces, frontier: true })).toEqual({ ok: true });
  });

  it('still gates a home planet even with no pieces on it', () => {
    // The old rule had to skip the gate entirely when a nation had no settlement here, or its first
    // build was impossible. Ownership comes from the host's painting now, so the gate always applies
    // and simply passes on unpainted ground.
    const ctx = placeContextFor({ map: discMap(4, 'plain'), pieces: [], nationId: 'A', frontier: false });
    expect(ctx.onOwnLand).toBeTypeOf('function');
    expect(ctx.onOwnLand!(0, 0)).toBe(true);
  });
});

// ── One click → refusal or RPC ───────────────────────────────────────────────

describe('placementIntent', () => {
  const TOWN = { key: 'settlement:3', kind: 'settlement', globalId: 3, typeKey: 'Town', label: 'Town #3' } as const;
  const base = {
    piece: TOWN as PlaceablePiece,
    nationId: 'A' as string | null,
    slot: 0,
    planets: [planet('p-test', 0)],
    q: 1,
    r: 0,
    map: discMap(3, 'plain'),
    pieces: [] as LivePiece[],
  };

  it('produces exactly the arguments place_piece() takes, layer included', () => {
    const intent = placementIntent(base);
    expect(intent).toEqual({
      ok: true,
      args: {
        p_kind: 'settlement',
        p_id: 3,
        p_planet_id: 'p-test',
        p_q: 1,
        p_r: 0,
        p_layer: 2,
        p_facing: 0,
      },
    });
  });

  /**
   * `placementIntent` promises it never produces an argument the server would reject. For facing
   * that means the four quarter-turns the CHECK constraint in
   * 20261211100000_structure_facing.sql allows, and nothing else.
   */
  describe('facing', () => {
    it('carries the quarter-turn the player dialled up', () => {
      const intent = placementIntent({ ...base, facing: 270 });
      expect(intent.ok === true && intent.args.p_facing).toBe(270);
    });

    it('defaults to 0 when the caller passes none', () => {
      expect(placementIntent(base).ok === true).toBe(true);
      const intent = placementIntent({ ...base, facing: undefined });
      expect(intent.ok === true && intent.args.p_facing).toBe(0);
    });

    it('never sends a facing for a unit, whatever the bar says', () => {
      const truck = { key: 'unit:1', kind: 'unit', globalId: 1, typeKey: 'Truck', label: 'Truck #1' } as PlaceablePiece;
      const intent = placementIntent({ ...base, piece: truck, facing: 180 });
      expect(intent.ok === true && intent.args.p_facing).toBe(0);
    });

    it.each([[360, 0], [450, 90], [-90, 270], [45, 0], [Number.NaN, 0]])(
      'folds %s to the legal quarter-turn %s rather than letting the DB reject it',
      (given, want) => {
        const intent = placementIntent({ ...base, facing: given });
        expect(intent.ok === true && intent.args.p_facing).toBe(want);
      },
    );
  });

  describe('a unit stored in a Military Base (rule 2)', () => {
    const fromBase = (b: Partial<PlaceablePiece['base']> = {}): PlaceablePiece => ({
      key: 'unit:4', kind: 'unit', globalId: 4, typeKey: 'Tank', label: 'Tank #4 — in Military Base #1',
      base: { globalId: 9, label: 'Military Base #1', planetId: 'p-test', q: 0, r: 0, ...b },
    });

    it('may go on a cell touching its base', () => {
      const intent = placementIntent({ ...base, piece: fromBase(), q: 1, r: 0 });
      expect(intent.ok === true && intent.args).toMatchObject({ p_kind: 'unit', p_id: 4, p_q: 1, p_r: 0 });
    });

    it('may NOT go anywhere else, and says where it may', () => {
      const intent = placementIntent({ ...base, piece: fromBase(), q: 2, r: 0 });
      expect(intent).toEqual({
        ok: false,
        status: { tone: 'notice', message: 'Place it on a cell touching Military Base #1 — a piece from a base can only go right next to it.' },
      });
    });

    it('may not go on the base’s own cell', () => {
      expect(placementIntent({ ...base, piece: fromBase(), q: 0, r: 0 }).ok).toBe(false);
    });

    it('refuses another planet before looking at terrain', () => {
      const intent = placementIntent({ ...base, piece: fromBase({ planetId: 'p-other' }) });
      expect(intent.ok === false && intent.status.message).toBe(
        'It is stored in Military Base #1, on another planet — place it on a cell touching the base.',
      );
    });

    it('refuses when its base is not on the board', () => {
      const intent = placementIntent({ ...base, piece: fromBase({ planetId: null, q: null, r: null }) });
      expect(intent.ok === false && intent.status.message).toBe(
        'Military Base #1 is not on the board, so there is no cell next to it to place this on.',
      );
    });

    it('still obeys terrain next to the base — no missile in the sea', () => {
      const map = discMap(3, 'plain', { '1,0': 'ocean' });
      const intent = placementIntent({ ...base, map, piece: fromBase(), q: 1, r: 0 });
      expect(intent.ok === false && intent.status.message).toBe(REFUSAL_MESSAGE['unbuildable-terrain']);
    });

    it('lists the cells to glow: the touching ones the usual rules allow', () => {
      const map = discMap(3, 'plain', { '1,0': 'ocean' });
      const cells = baseCellsFor({ ...base, map, piece: fromBase() });
      expect(cells).toHaveLength(5);
      expect(cells).not.toContainEqual({ q: 1, r: 0 });
      expect(cells.every((c) => baseRefusal(fromBase().base, 'p-test', c.q, c.r) === null)).toBe(true);
    });

    it('glows nothing for a piece not from a base, or on another tile', () => {
      expect(baseCellsFor({ ...base })).toEqual([]);
      expect(baseCellsFor({ ...base, piece: fromBase({ planetId: 'p-other' }) })).toEqual([]);
    });
  });

  // Founder, 2026-12-17: "coast required does mean shoreline" — Oxygen Condenser first.
  describe('a facility that must be on the shore', () => {
    const condenser = { key: 'facility:7', kind: 'facility', globalId: 7, typeKey: 'Oxygen Condenser', label: 'Oxygen Condenser #7', requiresCoast: true } as const;

    it('may go on land touching water', () => {
      const map = discMap(3, 'plain', { '2,0': 'ocean' });
      expect(placementIntent({ ...base, map, piece: condenser, q: 1, r: 0 }).ok).toBe(true);
    });

    it('is refused inland, in words, before any call to the server', () => {
      const intent = placementIntent({ ...base, piece: condenser, q: 1, r: 0 });
      expect(intent.ok).toBe(false);
      expect(intent.ok === false && intent.status.message).toMatch(/on the shore/);
    });

    it('is refused everywhere on a body with no water (the moon), frontier or not', () => {
      const moon = planet('p-moon', 0);
      const intent = placementIntent({ ...base, planets: [{ ...moon, is_frontier: true }], map: discMap(3, 'mountain'), piece: condenser, q: 1, r: 0 });
      expect(intent.ok).toBe(false);
    });

    it('is marked from its facility type', () => {
      const pieces = unplacedPieces({
        ...EMPTY_ROWS,
        facilities: [facility(7, 'A', {}, 'Oxygen Condenser'), facility(8, 'A', {}, 'Tier I Factory')],
        facilityTypes: [{ facility_type: 'Oxygen Condenser', requires_coast: true }, { facility_type: 'Tier I Factory', requires_coast: false }],
      });
      expect(pieces.map((p) => [p.globalId, p.requiresCoast === true])).toEqual([[7, true], [8, false]]);
    });
  });

  // Founder, 2026-12-26 (bug): sea units were refused on water and allowed on land — units carried
  // no terrain rule, so they fell back to the land-only default. A sea unit goes on water only.
  describe('a sea unit', () => {
    const unitTypes = [{ unit_type: 'Barge', domain: 'sea' }, { unit_type: 'Truck', domain: 'surface' }];
    const map = discMap(3, 'plain', { '1,0': 'ocean' });

    it('is placed on water and refused on land, from the real piece list', () => {
      const pieces = unplacedPieces({ units: [unit(5, 'A', UNPLACED, 'Barge'), unit(6, 'A', UNPLACED, 'Truck')], facilities: [], settlements: [], nationId: 'A', unitTypes });
      const barge = pieces.find((p) => p.globalId === 5)!;
      const truck = pieces.find((p) => p.globalId === 6)!;
      expect(placementIntent({ ...base, map, piece: barge, q: 1, r: 0 }).ok).toBe(true);
      const onLand = placementIntent({ ...base, map, piece: barge, q: 2, r: 0 });
      expect(onLand.ok === false && onLand.status.message).toBe('This can only be placed on Water.');
      // A land unit is unchanged: land yes, water no.
      expect(placementIntent({ ...base, map, piece: truck, q: 2, r: 0 }).ok).toBe(true);
      expect(placementIntent({ ...base, map, piece: truck, q: 1, r: 0 }).ok).toBe(false);
    });

    it('only the sea domain gets the water rule', () => {
      expect(seaUnitTerrains('sea')).toEqual(['ocean']);
      expect(seaUnitTerrains('air')).toBeUndefined();
      expect(seaUnitTerrains('surface')).toBeUndefined();
      expect(seaUnitTerrains(null)).toBeUndefined();
    });
  });

  // Balance sheet 0.7b (founder, 2026-12-26): each facility's allowed terrain, port and edge.
  describe('a facility with terrain rules', () => {
    const rig = { key: 'facility:9', kind: 'facility', globalId: 9, typeKey: 'Oil Rig', label: 'Oil Rig #9', allowedTerrains: ['ocean'] } as const;
    const well = { key: 'facility:10', kind: 'facility', globalId: 10, typeKey: 'Oil Well', label: 'Oil Well #10', allowedTerrains: ['desert'] } as const;
    const hydro = { key: 'facility:11', kind: 'facility', globalId: 11, typeKey: 'Hydro Power Plant', label: 'Hydro Power Plant #11', allowedTerrains: ['ocean'], requiresPort: true } as const;
    const solar = { key: 'facility:12', kind: 'facility', globalId: 12, typeKey: 'Solar Power Plant', label: 'Solar Power Plant #12', requiresEdge: true } as const;

    it('a water piece goes on water — which an ordinary facility may not', () => {
      const map = discMap(3, 'plain', { '1,0': 'ocean' });
      expect(placementIntent({ ...base, map, piece: rig, q: 1, r: 0 }).ok).toBe(true);
      const plainFactory = { key: 'facility:13', kind: 'facility', globalId: 13, typeKey: 'Tier I Factory', label: 'Tier I Factory #13' } as const;
      expect(placementIntent({ ...base, map, piece: plainFactory, q: 1, r: 0 }).ok).toBe(false);
    });

    it('is refused on the wrong terrain, naming the right one', () => {
      const intent = placementIntent({ ...base, piece: well, q: 1, r: 0 });
      expect(intent.ok === false && intent.status.message).toBe('This can only be placed on Desert.');
      const onLand = placementIntent({ ...base, piece: rig, q: 1, r: 0 });
      expect(onLand.ok === false && onLand.status.message).toBe('This can only be placed on Water.');
    });

    it('port: water next to land, not open sea', () => {
      const map = discMap(3, 'ocean', { '0,0': 'plain' });
      expect(placementIntent({ ...base, map, piece: hydro, q: 1, r: 0 }).ok).toBe(true);
      const far = placementIntent({ ...base, map, piece: hydro, q: 3, r: 0 });
      expect(far.ok === false && far.status.message).toMatch(/water right next to land/);
    });

    it('edge: the outer ring only', () => {
      expect(placementIntent({ ...base, piece: solar, q: 3, r: 0 }).ok).toBe(true);
      const inner = placementIntent({ ...base, piece: solar, q: 1, r: 0 });
      expect(inner.ok === false && inner.status.message).toMatch(/outer edge/);
    });

    it('reads every rule from its facility type, and drops an unknown terrain name', () => {
      expect(terrainRuleOf({ allowed_terrains: ['snow'], requires_coast: true })).toEqual({ allowedTerrains: ['snow'], requiresCoast: true });
      expect(terrainRuleOf({ allowed_terrains: ['ocean'], requires_port: true })).toEqual({ allowedTerrains: ['ocean'], requiresPort: true });
      expect(terrainRuleOf({ requires_edge: true })).toEqual({ requiresEdge: true });
      expect(terrainRuleOf({ allowed_terrains: ['lava'] })).toEqual({});
      expect(terrainRuleOf(undefined)).toEqual({});
      const pieces = unplacedPieces({
        ...EMPTY_ROWS,
        facilities: [facility(9, 'A', {}, 'Crop Field')],
        facilityTypes: [{ facility_type: 'Crop Field', allowed_terrains: ['plain', 'forest', 'swamp'] }],
      });
      expect(pieces[0].allowedTerrains).toEqual(['plain', 'forest', 'swamp']);
    });

    it('names terrains the way the paint panel does', () => {
      expect(terrainList(['plain', 'forest', 'swamp'])).toBe('Plain, Forest or Swamp');
      expect(terrainList(['ocean'])).toBe('Water');
    });
  });

  // The bug the founder hit (2026-12-17): the board never passed build rights, so a granted build on
  // another nation's land was refused on click. placementIntent must use them, matched to the piece.
  describe('on another nation’s land', () => {
    const theirs = () => 'B';
    const mine = { kind: 'facility' as const, key: 'facility:7', globalId: 7, typeKey: 'Mill', label: 'Mill #7' };
    it('places the piece a build right names', () => {
      const intent = placementIntent({ ...base, piece: mine, cellOwner: theirs,
        buildRights: [{ from: 'B', planetId: null, q: null, r: null, piece: { kind: 'facility', id: 7 } }] });
      expect(intent.ok).toBe(true);
    });
    it('refuses another piece under that right', () => {
      const intent = placementIntent({ ...base, piece: { ...mine, key: 'facility:8', globalId: 8 }, cellOwner: theirs,
        buildRights: [{ from: 'B', planetId: null, q: null, r: null, piece: { kind: 'facility', id: 7 } }] });
      expect(intent.ok === false && intent.status.message).toMatch(/build-rights contract/);
    });
  });

  it('refuses without a signed-in nation', () => {
    const intent = placementIntent({ ...base, nationId: null });
    expect(intent.ok).toBe(false);
    expect(intent.ok === false && intent.status.tone).toBe('notice');
  });

  it('refuses when no piece is selected', () => {
    const intent = placementIntent({ ...base, piece: null });
    expect(intent.ok).toBe(false);
  });

  it('refuses a tile with no planet row rather than inventing a planet_id', () => {
    const intent = placementIntent({ ...base, planets: [] });
    expect(intent.ok).toBe(false);
    expect(intent.ok === false && intent.status.message).toContain('no planet row');
  });

  it('NEVER produces a call for terrain the server cannot check', () => {
    const map = discMap(3, 'plain', { '1,0': 'ocean' });
    const intent = placementIntent({ ...base, map });
    expect(intent).toEqual({
      ok: false,
      status: { tone: 'notice', message: REFUSAL_MESSAGE['unbuildable-terrain'] },
    });
  });

  it('refuses another nation’s land before calling the server', () => {
    const pieces = live({ settlements: [settlement(9, 'A', { planet_id: 'p-test', q: 0, r: 0 })] });
    const map = discMap(6, 'plain');
    const cellOwner = (q: number, r: number) => (q === 2 && r === 0 ? 'B' : null);
    const intent = placementIntent({ ...base, map, pieces, cellOwner, q: 2, r: 0 });
    expect(intent).toEqual({
      ok: false,
      status: { tone: 'notice', message: REFUSAL_MESSAGE['not-your-land'] },
    });
  });

  // Founder, 2026-12-26: "Host can go anywhere, but if outside of the nation's owned land, give that
  // warning before placing".
  describe('the host placing for a nation', () => {
    it('may place on another nation’s land (warned, not refused)', () => {
      const map = discMap(6, 'plain');
      const cellOwner = (q: number, r: number) => (q === 2 && r === 0 ? 'B' : null);
      const intent = placementIntent({ ...base, map, cellOwner, q: 2, r: 0, host: true });
      expect(intent.ok === true && intent.args).toMatchObject({ p_kind: 'settlement', p_q: 2, p_r: 0 });
    });

    it('may place a stored unit away from its base', () => {
      const stored: PlaceablePiece = {
        key: 'unit:4', kind: 'unit', globalId: 4, typeKey: 'Tank', label: 'Tank #4',
        base: { globalId: 9, label: 'Military Base #1', planetId: null, q: null, r: null },
      };
      expect(placementIntent({ ...base, piece: stored, q: 2, r: 0, host: true }).ok).toBe(true);
    });

    it('still keeps land pieces off water and off occupied cells', () => {
      expect(placementIntent({ ...base, map: discMap(3, 'ocean'), host: true }).ok).toBe(false);
      const pieces = live({ facilities: [facility(5, 'A', { planet_id: 'p-test', q: 1, r: 0 })] });
      expect(placementIntent({ ...base, pieces, host: true }).ok).toBe(false);
    });
  });

  describe('offLandWarning', () => {
    const owner = (q: number) => (q === 1 ? 'A' : q === 2 ? 'C' : null);
    const at = (q: number, extra: Partial<Parameters<typeof offLandWarning>[0]> = {}) =>
      offLandWarning({ nationId: 'A', frontier: false, cellOwner: owner, q, r: 0, ...extra });
    it('is silent on the nation’s own land', () => expect(at(1)).toBeNull());
    it('names the nation whose land it is', () =>
      expect(at(2)).toBe("This cell is not Nation A's land — it belongs to Nation C."));
    it('says when nobody owns the cell', () => expect(at(3)).toBe("This cell is not Nation A's land — nobody owns it."));
    it('is silent on the open frontier and on a planet nobody has painted', () => {
      expect(at(3, { frontier: true })).toBeNull();
      expect(at(3, { cellOwner: undefined })).toBeNull();
    });
  });

  it('still lets the server have the last word on occupancy it can see', () => {
    // A structure the client knows about is refused locally...
    const pieces = live({ facilities: [facility(5, 'A', { planet_id: 'p-test', q: 1, r: 0 })] });
    expect(placementIntent({ ...base, pieces }).ok).toBe(false);
    // ...but a cell the client believes is free still goes to the server, which re-checks it.
    expect(placementIntent({ ...base, pieces, q: 2, r: 0 }).ok).toBe(true);
  });
});

describe('layerAt', () => {
  it('reports the baked elevation tier of the clicked cell', () => {
    expect(layerAt(discMap(2, 'plain'), 1, 0)).toBe(2);
  });

  it('falls back to layer 0 off the map rather than writing NaN', () => {
    expect(layerAt(discMap(2, 'plain'), 40, 0)).toBe(0);
  });
});

// ── Feedback ─────────────────────────────────────────────────────────────────

describe('refusalStatus', () => {
  it('reads a client refusal as a notice, never an error', () => {
    for (const reason of Object.keys(REFUSAL_MESSAGE) as (keyof typeof REFUSAL_MESSAGE)[]) {
      const status = refusalStatus(reason);
      expect(status.tone).toBe('notice');
      expect(status.message).toBe(REFUSAL_MESSAGE[reason]);
    }
  });
});

describe('statusFromRpc', () => {
  it('treats SUCCESS as success and drops the marker from the visible text', () => {
    expect(statusFromRpc('SUCCESS: placed')).toEqual({ tone: 'success', message: 'placed' });
  });

  it('treats a NOTICE as a refusal, not an error banner', () => {
    expect(statusFromRpc('NOTICE: that cell is already occupied.')).toEqual({
      tone: 'notice',
      message: 'that cell is already occupied.',
    });
  });

  it('treats CRITICAL ERROR as an error', () => {
    expect(statusFromRpc('CRITICAL ERROR: that unit belongs to nation B.')).toEqual({
      tone: 'error',
      message: 'that unit belongs to nation B.',
    });
  });

  it('keeps a message that merely contains a colon intact', () => {
    expect(statusFromRpc('SUCCESS: placed at 1:2')).toMatchObject({ message: 'placed at 1:2' });
  });

  it('lets a transport/Postgres error win over the payload', () => {
    expect(statusFromRpc('SUCCESS: placed', { message: 'permission denied' })).toEqual({
      tone: 'error',
      message: 'permission denied',
    });
  });

  it('falls back to readable text when the server says nothing', () => {
    // An empty payload is a completed call with nothing to report (classifyRpcMessage's
    // rule), so it stays a success — but it still needs a sentence to show.
    expect(statusFromRpc(null)).toEqual({
      tone: 'success',
      message: 'The piece is on the board.',
    });
    expect(statusFromRpc('')).toMatchObject({ tone: 'success' });
  });

  it('treats an unrecognised string as an error rather than quietly succeeding', () => {
    expect(statusFromRpc('something went sideways')).toEqual({
      tone: 'error',
      message: 'something went sideways',
    });
  });
});
