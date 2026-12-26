// The Military screen's list of incoming missiles. WHICH missiles are incoming is the board's own
// helper (`incomingStrikes`, src/lib/combat.ts — "same helper"); these tests pin how they are worded
// and which of the nation's pieces stand where one will land.
import { describe, it, expect } from 'vitest';
import type { Facility, MissileStrike, Settlement, Unit } from '../../types';
import type { RadarCoverage } from '../../lib/combat';
import {
  coverageLabel,
  coversAnything,
  incomingRows,
  landsInLabel,
  ownPiecesInReach,
  shootDownNote,
  strikeEffect,
  strikeTargetLabel,
} from './incomingList';

const planets = [
  { planet_id: 'p0', name: 'Acra' },
  { planet_id: 'p1', name: 'Magister' },
];

function strike(over: Partial<MissileStrike> = {}): MissileStrike {
  return {
    id: 1,
    nation_id: 'B',
    missile_type: 'Cruise Missile',
    kind: 'strike',
    target_strike_id: null,
    host_kind: 'facility',
    host_id: 30,
    host_type: 'Launcher',
    from_x: 0,
    from_z: 0,
    launched_interval: '10',
    impact_interval: '12.5',
    meet_interval: null,
    meet_x: null,
    meet_z: null,
    planet_id: 'p0',
    q: 2,
    r: -1,
    speed: 6,
    cost_cells: 15,
    damage: 25,
    splash_damage: 0,
    splash_radius: 0,
    status: 'flying',
    resolved_interval: null,
    created_at: '2026-12-15T10:00:00Z',
    ...over,
  };
}

const watching = (...ids: string[]): RadarCoverage => ({ everywhere: false, planets: new Set(ids) });
const everywhere: RadarCoverage = { everywhere: true, planets: new Set() };

const fac = (over: Record<string, unknown>) =>
  ({ global_id: 50, facility_type: 'Copper Mine', type_id: 1, custom_name: null, planet_id: 'p0', q: 2, r: -1, ...over }) as unknown as Facility;
const set = (over: Record<string, unknown>) =>
  ({ global_id: 60, settlement_type: 'City', type_id: 1, name: 'City #1', planet_id: 'p0', q: 9, r: 9, ...over }) as unknown as Settlement;
const unit = (over: Record<string, unknown>) =>
  ({
    global_id: 70, unit_type: 'Tank', type_id: 3, custom_name: null, planet_id: 'p0', q: 2, r: -1,
    hosting: null, inactive_facility: null, is_active: true, arrives_interval: null, ...over,
  }) as unknown as Unit;
const none = { units: [], facilities: [], settlements: [] };

describe('incomingRows', () => {
  it("lists another nation's strike on a planet the radar watches, soonest first, worded", () => {
    const rows = incomingRows(
      [strike({ id: 2, impact_interval: '13' }), strike({ id: 1, impact_interval: '11.5' })],
      'A',
      watching('p0'),
      10,
      planets,
      none,
    );
    expect(rows.map((r) => r.id)).toEqual([1, 2]);
    expect(rows[0]).toMatchObject({
      missile: 'Cruise Missile',
      from: 'Nation B',
      target: 'a cell on Acra',
      landsIn: 1.5,
      interceptable: true,
      effect: '25 damage',
      yoursThere: [],
    });
  });

  it('sees nothing the radar does not watch: another planet, or open space without a satellite', () => {
    const strikes = [strike({ id: 1, planet_id: 'p1' }), strike({ id: 2, planet_id: null })];
    expect(incomingRows(strikes, 'A', watching('p0'), 10, planets, none)).toEqual([]);
    // A radar on a Missile Satellite watches everywhere (rule 7).
    expect(incomingRows(strikes, 'A', everywhere, 10, planets, none).map((r) => r.id)).toEqual([1, 2]);
  });

  it("leaves out the nation's own launches, intercepts, and missiles that have landed", () => {
    const rows = incomingRows(
      [
        strike({ id: 1, nation_id: 'A' }),
        strike({ id: 2, kind: 'intercept' }),
        strike({ id: 3, status: 'landed' }),
        strike({ id: 4, impact_interval: '9' }),
      ],
      'A',
      everywhere,
      10,
      planets,
      none,
    );
    expect(rows).toEqual([]);
  });

  it('says an ICBM cannot be shot down, and what its blast does (rule 8, D14)', () => {
    const [row] = incomingRows(
      [strike({ missile_type: 'ICBM', damage: 100, splash_damage: 25, splash_radius: 1 })],
      'A',
      everywhere,
      10,
      planets,
      none,
    );
    expect(row.interceptable).toBe(false);
    expect(row.effect).toBe('100 damage on the cell, 25 to each piece in the cells touching it');
  });
});

describe('ownPiecesInReach', () => {
  it('names the pieces standing on the target cell', () => {
    const own = {
      units: [unit({}), unit({ global_id: 71, type_id: 4, q: 0, r: 0 })],
      facilities: [fac({})],
      settlements: [set({ q: 2, r: -1, name: 'Port Ada' })],
    };
    expect(ownPiecesInReach(strike(), own, 10)).toEqual(['Port Ada (City #1)', 'Copper Mine #1', 'Tank #3']);
  });

  it('for an ICBM, also the cells touching the target — but only in the same frame', () => {
    const own = {
      units: [],
      facilities: [fac({ q: 3, r: -1 }), fac({ global_id: 51, type_id: 2, q: 4, r: -1 }), fac({ global_id: 52, type_id: 3, planet_id: 'p1', q: 2, r: -1 })],
      settlements: [],
    };
    const icbm = strike({ splash_damage: 25, splash_radius: 1 });
    expect(ownPiecesInReach(icbm, own, 10)).toEqual(['Copper Mine #1']);
    // A cruise missile hits its cell only.
    expect(ownPiecesInReach(strike(), own, 10)).toEqual([]);
  });

  it('matches open space to open space', () => {
    const own = { units: [unit({ planet_id: null, q: 2, r: -1 })], facilities: [], settlements: [] };
    expect(ownPiecesInReach(strike({ planet_id: null }), own, 10)).toEqual(['Tank #3']);
    expect(ownPiecesInReach(strike(), own, 10)).toEqual([]);
  });

  it('leaves out units on the move, stored, or riding — they are not standing there (Q4)', () => {
    const own = {
      units: [
        unit({ global_id: 1, type_id: 1, arrives_interval: '11' }),
        unit({ global_id: 2, type_id: 2, inactive_facility: 10, q: null, r: null, planet_id: null }),
        unit({ global_id: 3, type_id: 3, hosting: 'attachment', q: null, r: null, planet_id: null }),
        unit({ global_id: 4, type_id: 4, arrives_interval: '9.5' }),
      ],
      facilities: [],
      settlements: [],
    };
    expect(ownPiecesInReach(strike(), own, 10)).toEqual(['Tank #4']);
  });
});

// R3-7 (founder, 2026-12-16): "If its target was the ground, then only hit the ground level. If its
// target was something flying, it only hits the air level. Never both at the same time."
describe('ownPiecesInReach — one level only (R3-7)', () => {
  const hovering = unit({ global_id: 72, unit_type: 'Bomber', type_id: 5, route: [{ p: 'p0', q: 2, r: -1, a: true }, { p: 'p0', q: 3, r: -1 }] });
  const own = { units: [unit({}), hovering], facilities: [fac({})], settlements: [set({ q: 2, r: -1, name: 'Port Ada' })] };

  it('a ground strike names what stands on the ground, never a flyer held in the air there', () => {
    expect(ownPiecesInReach(strike(), own, 10)).toEqual(['Port Ada (City #1)', 'Copper Mine #1', 'Tank #3']);
  });

  it('an air strike names only the flyers held in the air there', () => {
    expect(ownPiecesInReach(strike({ level: 'air' }), own, 10)).toEqual(['Bomber #5']);
  });

  it('says the air in the target words', () => {
    expect(strikeTargetLabel({ planet_id: 'p1', level: 'air' }, planets)).toBe('the air above a cell on Magister');
    expect(strikeTargetLabel({ planet_id: null, level: 'ground' }, planets)).toBe('a cell of open space');
  });
});

describe('labels', () => {
  // REGRESSION (review 2026-12-15, F6): it named the cell's coordinates, which players never see.
  it('words the target by its planet, never by the cell’s coordinates', () => {
    expect(strikeTargetLabel({ planet_id: 'p1' }, planets)).toBe('a cell on Magister');
    expect(strikeTargetLabel({ planet_id: null }, planets)).toBe('a cell of open space');
    expect(strikeTargetLabel({ planet_id: 'p9' }, planets)).toBe('a cell on p9');
  });

  it('words the effect', () => {
    expect(strikeEffect({ damage: 25, splash_damage: 0, splash_radius: 0 })).toBe('25 damage');
    expect(strikeEffect({ damage: 100, splash_damage: 25, splash_radius: 2 })).toBe('100 damage on the cell, 25 to each piece in the cells within 2 of it');
  });

  it('words the coverage', () => {
    expect(coversAnything(watching())).toBe(false);
    expect(coversAnything(watching('p0'))).toBe(true);
    expect(coversAnything(everywhere)).toBe(true);
    expect(coverageLabel(everywhere, planets)).toBe('every planet and open space');
    expect(coverageLabel(watching('p1', 'p0'), planets)).toBe('Acra and Magister');
    expect(coverageLabel(watching('p0'), planets)).toBe('Acra');
    expect(coverageLabel(watching('p0', 'p1', 'p3'), planets)).toBe('Acra, Magister and p3');
  });

  it('counts down in intervals, with minutes while the clock runs', () => {
    expect(landsInLabel(1.5, 480_000, true)).toBe('Lands in 1.5 intervals (about 12 min)');
    expect(landsInLabel(0.1, 480_000, true)).toBe('Lands in under an interval (under a minute)');
    expect(landsInLabel(0.5, 480_000, true)).toBe('Lands in under an interval (about 4 min)');
    expect(landsInLabel(2, 480_000, false)).toBe('Lands in 2 intervals (game paused)');
    expect(landsInLabel(0, 480_000, true)).toBe('Landing now');
  });
});

// Founder, 2026-12-16 (R2-1, R2-2): "only cruise missiles can shoot down other cruise missiles. ICBM
// cannot shoot down or be shot down." — and "any combat even if 'defensive' still counts as attack".
describe('shootDownNote', () => {
  it('a Cruise Missile: shot down by a Cruise Missile of yours, for one of its host’s attacks', () => {
    expect(shootDownNote(true)).toBe(
      'Can be shot down by one of your Cruise Missiles in range; it uses one of its host’s attacks this interval. Use Incoming missiles on the board.',
    );
  });

  it('an ICBM: never', () => {
    expect(shootDownNote(false)).toBe('An ICBM cannot be shot down.');
  });

  it('a Nuclear Warhead: never, and named as what it is (2026-12-25)', () => {
    expect(shootDownNote(false, 'Nuclear Warhead')).toBe('A Nuclear Warhead cannot be shot down.');
  });
});

// Founder, 2026-12-25: a Nuclear Warhead's 7 cells each take 99999, and aimed at a planet's ground
// they become nuclear wasteland for the rest of the game — the one thing worth knowing before it lands.
describe('strikeEffect — a Nuclear Warhead', () => {
  const warhead = { damage: 99999, splash_damage: 99999, splash_radius: 1, missile_type: 'Nuclear Warhead' };

  it('on a planet\'s ground: its blast, and the wasteland it leaves', () => {
    expect(strikeEffect({ ...warhead, planet_id: 'p1', level: 'ground' })).toBe(
      '99999 damage on the cell, 99999 to each piece in the cells touching it; that ground becomes nuclear wasteland for the rest of the game',
    );
  });

  it('at the air, or in open space: its blast, and no wasteland', () => {
    const blastOnly = '99999 damage on the cell, 99999 to each piece in the cells touching it';
    expect(strikeEffect({ ...warhead, planet_id: 'p1', level: 'air' })).toBe(blastOnly);
    expect(strikeEffect({ ...warhead, planet_id: null, level: 'ground' })).toBe(blastOnly);
  });
});
