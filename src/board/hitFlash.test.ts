/**
 * hitFlash.ts — which hits flash, for how long, and what the board draws for them (founder,
 * 2026-12-16 — R2-9: "the piece/cell should turn red for a few seconds, then if its damage is enough
 * to destroy it, it will disappear. If the cell that got hit has no piece, only the cell should turn
 * red for a few seconds.").
 */
import { describe, it, expect } from 'vitest';
import type { BoardHit, BoardHitPiece } from '../types';
import type { LivePiece } from './livePieces';
import {
  HIT_FLASH_MS,
  HIT_FRESH_MS,
  HIT_PULSE_MS,
  destroyedAt,
  flashIn,
  flashOpacity,
  flashingHits,
  ghostsAsDrawn,
  hitFlashPlan,
  hitPieces,
  hitSentence,
  nextFlashEnd,
  noteHits,
  rememberDestroyed,
  sameFlashing,
  withHits,
  type FlashingHit,
} from './hitFlash';

const T0 = Date.parse('2026-12-16T10:00:00.000Z');

const piece = (over: Partial<BoardHitPiece> = {}): BoardHitPiece => ({
  kind: 'unit', id: 70, piece_type: 'Tank', nation: 'B', layer: 0, facing: 0, destroyed: false, ...over,
});

const hit = (id: number, over: Partial<BoardHit> = {}): BoardHit => ({
  id,
  created_at: new Date(T0).toISOString(),
  planet_id: 'p1',
  q: 2,
  r: -1,
  cause: 'attack',
  pieces: [],
  ...over,
});

describe('hitPieces — the jsonb read defensively', () => {
  it('keeps well-formed entries, numbers that arrived as strings included', () => {
    expect(hitPieces([{ kind: 'facility', id: '30', piece_type: 'Tier I Factory', nation: 'B', layer: 0, facing: '90', destroyed: true }])).toEqual([
      { kind: 'facility', id: 30, piece_type: 'Tier I Factory', nation: 'B', layer: 0, facing: 90, destroyed: true },
    ]);
  });

  it('drops what it cannot draw honestly', () => {
    expect(hitPieces(null)).toEqual([]);
    expect(hitPieces('[]')).toEqual([]);
    expect(hitPieces([null, 7, { kind: 'shipment', id: 1 }, { kind: 'unit', id: 1.5 }, { kind: 'unit' }])).toEqual([]);
    expect(hitPieces([{ kind: 'unit', id: 4 }])).toEqual([
      { kind: 'unit', id: 4, piece_type: null, nation: null, layer: null, facing: null, destroyed: false },
    ]);
  });
});

describe('when a hit flashes', () => {
  it('starts when it is first SEEN, so a late read still gets the full few seconds', () => {
    const h = hit(1);
    const starts = noteHits(new Map(), [h], T0 + 1500);
    expect(starts.get(1)).toBe(T0 + 1500);
    expect(flashingHits([h], starts, T0 + 1500 + HIT_FLASH_MS - 1).map((f) => f.hit.id)).toEqual([1]);
    expect(flashingHits([h], starts, T0 + 1500 + HIT_FLASH_MS)).toEqual([]);
  });

  it('keeps the first sighting on every later read, and forgets hits no longer read', () => {
    const first = noteHits(new Map(), [hit(1)], T0);
    const again = noteHits(first, [hit(1), hit(2)], T0 + 1000);
    expect(again.get(1)).toBe(T0);
    expect(again.get(2)).toBe(T0 + 1000);
    expect(noteHits(again, [hit(2)], T0 + 2000).has(1)).toBe(false);
  });

  it('does not flash a hit that was already old when the board first saw it (opened afterwards)', () => {
    const old = hit(1);
    const starts = noteHits(new Map(), [old], T0 + HIT_FRESH_MS + 1);
    expect(starts.get(1)).toBe(-Infinity);
    expect(flashingHits([old], starts, T0 + HIT_FRESH_MS + 2)).toEqual([]);
  });

  it('flashes a hit whose time cannot be read rather than lose it', () => {
    const starts = noteHits(new Map(), [hit(1, { created_at: 'not a time' })], T0);
    expect(starts.get(1)).toBe(T0);
  });

  it('a hit "from the future" (this clock a little behind) still flashes', () => {
    const starts = noteHits(new Map(), [hit(1, { created_at: new Date(T0 + 4000).toISOString() })], T0);
    expect(starts.get(1)).toBe(T0);
  });

  it('says when to look next — the earliest end — and nothing when none is flashing', () => {
    const flashing: FlashingHit[] = [{ hit: hit(1), startedAt: T0 + 500 }, { hit: hit(2), startedAt: T0 }];
    expect(nextFlashEnd(flashing)).toBe(T0 + HIT_FLASH_MS);
    expect(nextFlashEnd([])).toBeNull();
  });

  it('orders flashes oldest first, and knows two lists that draw the same', () => {
    const starts = new Map([[1, T0 + 100], [2, T0]]);
    const a = flashingHits([hit(1), hit(2)], starts, T0 + 200);
    expect(a.map((f) => f.hit.id)).toEqual([2, 1]);
    // A refetch hands over new objects for the same rows: nothing to re-render for.
    expect(sameFlashing(a, flashingHits([hit(1), hit(2)], starts, T0 + 300))).toBe(true);
    expect(sameFlashing(a, a.slice(1))).toBe(false);
  });
});

describe('hitFlashPlan — what the board draws', () => {
  it('an empty cell flashes alone', () => {
    const plan = hitFlashPlan([{ hit: hit(1), startedAt: T0 }]);
    expect(plan.cells).toEqual([{ key: 'p1:2:-1:ground', planetId: 'p1', q: 2, r: -1, level: 'ground', startedAt: T0 }]);
    expect(plan.ghosts).toEqual([]);
    expect(plan.tinted.size).toBe(0);
  });

  it('tints a piece that was hit and stands, and leaves a ghost where a destroyed one stood', () => {
    const plan = hitFlashPlan([
      {
        hit: hit(1, {
          pieces: [
            piece({ kind: 'facility', id: 30, piece_type: 'Tier I Factory', facing: 90 }),
            piece({ kind: 'unit', id: 70, destroyed: true }),
          ],
        }),
        startedAt: T0,
      },
    ]);
    expect([...plan.tinted]).toEqual(['facility:30']);
    expect(plan.ghosts).toEqual([
      { key: 'unit:70', planetId: 'p1', q: 2, r: -1, kind: 'unit', level: 'ground', typeKey: 'Tank', facing: 0, startedAt: T0 },
    ]);
  });

  it('a cell hit twice flashes once, from its latest hit; a piece destroyed is never also tinted', () => {
    const plan = hitFlashPlan([
      { hit: hit(1, { pieces: [piece()] }), startedAt: T0 },
      { hit: hit(2, { pieces: [piece({ destroyed: true })], cause: 'missile' }), startedAt: T0 + 700 },
    ]);
    expect(plan.cells).toHaveLength(1);
    expect(plan.cells[0].startedAt).toBe(T0 + 700);
    expect(plan.tinted.has('unit:70')).toBe(false);
    expect(plan.ghosts.map((g) => g.key)).toEqual(['unit:70']);
  });

  it('draws no ghost for a piece of unknown type, but still flashes its cell', () => {
    const plan = hitFlashPlan([{ hit: hit(1, { pieces: [piece({ destroyed: true, piece_type: null })] }), startedAt: T0 }]);
    expect(plan.ghosts).toEqual([]);
    expect(plan.cells).toHaveLength(1);
  });

  it('splits by frame: a planet’s tile draws its own, open space draws the rest', () => {
    const plan = hitFlashPlan([
      { hit: hit(1, { pieces: [piece({ destroyed: true })] }), startedAt: T0 },
      { hit: hit(2, { planet_id: null, q: 5, r: -9, cause: 'blast', pieces: [piece({ id: 71, kind: 'unit', piece_type: 'Space Fighter', destroyed: true })] }), startedAt: T0 },
    ]);
    expect(flashIn(plan, 'p1').cells.map((c) => c.key)).toEqual(['p1:2:-1:ground']);
    expect(flashIn(plan, 'p1').ghosts.map((g) => g.key)).toEqual(['unit:70']);
    expect(flashIn(plan, null).cells.map((c) => c.key)).toEqual(['space:5:-9:air']);
    expect(flashIn(plan, null).ghosts.map((g) => g.typeKey)).toEqual(['Space Fighter']);
    expect(flashIn(plan, 'p0')).toEqual({ cells: [], ghosts: [] });
  });
});

describe('withHits — marking pieces to draw red', () => {
  const pieces = [{ key: 'unit:70' }, { key: 'facility:30' }];

  it('marks the tinted ones, leaving the rest as they are', () => {
    const out = withHits(pieces, new Set(['unit:70']));
    expect(out).toEqual([{ key: 'unit:70', hit: true }, { key: 'facility:30' }]);
    expect(out[1]).toBe(pieces[1]);
  });

  it('hands back the SAME list when none of them is tinted, so nothing re-renders', () => {
    expect(withHits(pieces, new Set())).toBe(pieces);
    expect(withHits(pieces, new Set(['unit:1']))).toBe(pieces);
  });
});

// Review, 2026-12-16: the ghost of a destroyed FLYER was drawn on the ground at its cell, not where
// it was flying. The board now remembers the piece as it was drawn and draws its ghost from that.
describe('a ghost where the piece was drawn — destroyedAt / rememberDestroyed / ghostsAsDrawn', () => {
  const fighter: LivePiece = {
    key: 'unit:70', kind: 'unit', globalId: 70, slot: 1, q: 2, r: -1, layer: 2, nationId: 'B', typeKey: 'Space Fighter',
    planetId: 'p1', facing: 0, hover: 1.2,
  };
  const tank: LivePiece = { ...fighter, key: 'unit:71', globalId: 71, typeKey: 'Tank', layer: 0, hover: undefined };
  const killed = hit(9, { pieces: [piece({ id: 70, piece_type: 'Space Fighter', destroyed: true }), piece({ id: 71 })] });
  /** Game time as a straight function of the wall clock, for the test: 1 interval a minute from T0. */
  const toGame = (ms: number) => 100 + (ms - T0) / 60_000;

  it('reads when each destroyed piece was hit, as game time — the latest hit that destroyed it', () => {
    const later = hit(10, { created_at: new Date(T0 + 30_000).toISOString(), pieces: [piece({ id: 70, destroyed: true })] });
    const at = destroyedAt([killed, later], toGame);
    expect([...at]).toEqual([['unit:70', 100.5]]);
    expect(destroyedAt([hit(11, { created_at: 'not a time', pieces: [piece({ destroyed: true })] })], toGame).size).toBe(0);
  });

  it('REGRESSION: remembers a destroyed piece as it was DRAWN (its hover height kept), red, held at the moment it was hit', () => {
    const destroyed = destroyedAt([killed], toGame);
    const remembered = rememberDestroyed(new Map<string, LivePiece>(), [fighter, tank], [tank], destroyed);
    expect([...remembered.values()]).toEqual([{ ...fighter, hit: true, frozenAt: 100 }]);
  });

  it('remembers nothing for a piece that is still there, or one gone without a hit that destroyed it', () => {
    const destroyed = destroyedAt([killed], toGame);
    const none = new Map<string, LivePiece>();
    expect(rememberDestroyed(none, [fighter, tank], [fighter, tank], destroyed)).toBe(none);
    expect(rememberDestroyed(none, [fighter, tank], [fighter], destroyed)).toBe(none); // the tank only moved off the read
  });

  it('keeps a remembered piece while a hit names it destroyed, and forgets it after', () => {
    const destroyed = destroyedAt([killed], toGame);
    const once = rememberDestroyed(new Map<string, LivePiece>(), [fighter], [], destroyed);
    expect(rememberDestroyed(once, [], [], destroyed)).toBe(once);
    expect(rememberDestroyed(once, [], [], new Map()).size).toBe(0);
  });

  it('draws a remembered ghost as the piece, and leaves the others on their cells', () => {
    const flashing: FlashingHit[] = [{
      hit: hit(9, { pieces: [piece({ id: 70, piece_type: 'Space Fighter', destroyed: true }), piece({ id: 72, piece_type: 'Tank', destroyed: true })] }),
      startedAt: T0,
    }];
    const plan = hitFlashPlan(flashing);
    const remembered = new Map([['unit:70', { ...fighter, hit: true, frozenAt: 100 }]]);
    const split = ghostsAsDrawn(plan, remembered);
    expect(split.pieces).toEqual([{ ...fighter, hit: true, frozenAt: 100 }]);
    expect(split.plan.ghosts.map((g) => g.key)).toEqual(['unit:72']);
    expect(split.plan.cells).toBe(plan.cells);
    // Nothing remembered: the plan as it was.
    expect(ghostsAsDrawn(plan, new Map()).plan).toBe(plan);
  });
});

describe('flashOpacity — a pulse, or under reduced motion a steady outline', () => {
  it('pulses the fill under a steady outline, slower than three flashes a second (WCAG 2.3.1)', () => {
    expect(HIT_PULSE_MS).toBeGreaterThan(1000 / 3);
    const peak = flashOpacity(0, false);
    const trough = flashOpacity(HIT_PULSE_MS / 2, false);
    expect(peak.fill).toBeGreaterThan(trough.fill);
    expect(trough.fill).toBeGreaterThan(0);
    expect(peak.ring).toBe(trough.ring);
  });

  it('reduced motion: the steady red outline alone, no pulse', () => {
    const a = flashOpacity(0, true);
    const b = flashOpacity(HIT_PULSE_MS / 2, true);
    expect(a).toEqual(b);
    expect(a.fill).toBe(0);
    expect(a.ring).toBeGreaterThan(0);
  });

  it('nothing before it starts or once it is over', () => {
    expect(flashOpacity(-1, false)).toEqual({ fill: 0, ring: 0 });
    expect(flashOpacity(HIT_FLASH_MS, true)).toEqual({ fill: 0, ring: 0 });
  });
});

describe('hitFlashPlan — the ground and the air above a cell (R3-6)', () => {
  it('flashes the air apart from the ground, and draws a flyer’s ghost at the air', () => {
    const plan = hitFlashPlan([
        { hit: hit(1), startedAt: T0 },
        { hit: hit(2, { level: 'air', pieces: [piece({ id: 72, piece_type: 'Bomber', destroyed: true, level: 'air' })] }), startedAt: T0 },
    ]);
    expect(plan.cells.map((c) => [c.key, c.level])).toEqual([
      ['p1:2:-1:ground', 'ground'],
      ['p1:2:-1:air', 'air'],
    ]);
    expect(plan.ghosts.map((g) => [g.key, g.level])).toEqual([['unit:72', 'air']]);
  });
});

describe('hitSentence — the hit in words, never coordinates', () => {
  const ctx = { planets: [{ planet_id: 'p1', name: 'Magister' }], nationId: 'A' };

  it('says where, how, and what became of each piece', () => {
    const h = hit(1, {
      cause: 'missile',
      pieces: [piece({ destroyed: true }), piece({ kind: 'facility', id: 30, piece_type: 'Tier I Factory', nation: 'A' })],
    });
    expect(hitSentence(h, ctx)).toBe('A cell on Magister was struck by a missile: Tank (Nation B) destroyed; Tier I Factory (yours) hit.');
  });

  it('an empty cell, and a cell of open space', () => {
    expect(hitSentence(hit(1), ctx)).toBe('A cell on Magister was attacked: nothing was standing there.');
    expect(hitSentence(hit(2, { planet_id: null, cause: 'blast' }), ctx)).toBe('A cell of open space was caught in a missile’s blast: nothing was standing there.');
    // R3-6: a hit on the AIR above a planet cell says so; the ground and the air flash apart.
    expect(hitSentence(hit(3, { level: 'air' }), ctx)).toBe('The air above a cell on Magister was attacked: nothing was flying there.');
  });

  it('never names the cell by its coordinates', () => {
    expect(hitSentence(hit(1, { q: 7, r: -3 }), ctx)).not.toMatch(/7|-3/);
  });
});
