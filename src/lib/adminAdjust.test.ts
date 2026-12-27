import { describe, it, expect } from 'vitest';
import {
  HEALTH_RULE,
  healthRuleFor,
  RESOURCE_RULE,
  TREASURY_RULE,
  formatChange,
  hostNationOrder,
  heldResources,
  parseChange,
  describeHostChange,
  groupAfterHealth,
  pieceLabel,
  timeAgo,
  type HostChange,
  previewChange,
  resourceColumn,
  resourceName,
} from './adminAdjust';

describe('parseChange', () => {
  it.each([
    ['5', 5],
    ['+5', 5],
    ['-12', -12],
    [' 1,000 ', 1000],
    ['-2 500', -2500],
  ])('reads %j as %i', (text, delta) => {
    expect(parseChange(text)).toEqual({ kind: 'ok', delta });
  });

  it('treats nothing typed (or a bare sign) as nothing to apply yet', () => {
    for (const t of ['', '  ', '+', '-']) expect(parseChange(t)).toEqual({ kind: 'empty' });
  });

  it('refuses decimals, words, zero and absurd numbers with a reason', () => {
    expect(parseChange('1.5').kind).toBe('invalid');
    expect(parseChange('ten').kind).toBe('invalid');
    expect(parseChange('0')).toEqual({ kind: 'invalid', message: 'A change of 0 would do nothing.' });
    expect(parseChange('99999999999999999999').kind).toBe('invalid');
  });
});

// Founder, 2026-12-26: Capital 350, City 250, Town 150 is a settlement's start and max.
describe('healthRuleFor', () => {
  const town = { kind: 'settlement', piece_type: 'Town', max_health: 150 };
  it('stops a settlement at its type\'s max, and says so', () => {
    expect(previewChange(140, '+10', healthRuleFor(town))).toMatchObject({ kind: 'ok', result: 150 });
    expect(previewChange(140, '+11', healthRuleFor(town))).toEqual({ kind: 'invalid', message: "A Town's health can be at most 150." });
  });
  it('leaves units and facilities uncapped, as before', () => {
    expect(healthRuleFor({ kind: 'unit', piece_type: 'Tank', max_health: 20 })).toBe(HEALTH_RULE);
    expect(healthRuleFor(null)).toBe(HEALTH_RULE);
  });
});

describe('previewChange', () => {
  it('shows the result of a change', () => {
    expect(previewChange(40, '-15', RESOURCE_RULE)).toEqual({ kind: 'ok', delta: -15, result: 25 });
    expect(previewChange(4, '+3', HEALTH_RULE)).toEqual({ kind: 'ok', delta: 3, result: 7 });
  });

  it('stops a resource going below zero and health below one, and says why', () => {
    expect(previewChange(40, '-41', RESOURCE_RULE)).toEqual({ kind: 'invalid', message: 'A resource cannot go below 0.' });
    expect(previewChange(40, '-40', RESOURCE_RULE)).toEqual({ kind: 'ok', delta: -40, result: 0 });
    expect(previewChange(5, '-5', HEALTH_RULE)).toMatchObject({ kind: 'invalid', message: expect.stringMatching(/delete it/) });
  });

  it('lets a treasury go into debt', () => {
    expect(previewChange(100, '-500', TREASURY_RULE)).toEqual({ kind: 'ok', delta: -500, result: -400 });
  });
});

describe('formatting and names', () => {
  it('signs every change', () => {
    expect(formatChange(1250)).toBe('+1,250');
    expect(formatChange(-30)).toBe('−30');
  });

  it('maps resource names to columns and back', () => {
    expect(resourceColumn('Copper Ore')).toBe('copper_ore');
    expect(resourceName('copper_ore')).toBe('Copper Ore');
    expect(resourceName('mystery')).toBe('mystery');
  });

  it('lists only the resources a piece can hold, in the game\'s order', () => {
    expect(heldResources({ iron_ore: 7, steel: 40, food: null })).toEqual([
      { column: 'food', name: 'Food', amount: 0 },
      { column: 'steel', name: 'Steel', amount: 40 },
      { column: 'iron_ore', name: 'Iron Ore', amount: 7 },
    ]);
    expect(heldResources(null)).toEqual([]);
  });
});

describe('the host change log', () => {
  const row = (over: Partial<HostChange>): HostChange => ({
    id: 1, created_at: '2026-12-13T12:00:00Z', nation_id: 'G', kind: 'treasury', subject: null, resource: null,
    delta: null, result: null, detail: null, reason: null, ...over,
  });

  it.each([
    [row({ kind: 'treasury', delta: -200, result: 1340 }), 'Nation G treasury −200 → $1,340'],
    [row({ kind: 'points', delta: 5 }), 'Nation G points +5'],
    [row({ kind: 'health', subject: 'Truck #9', delta: 3, result: 7 }), 'Nation G · Truck #9 health +3 → 7'],
    [
      row({ kind: 'health', subject: 'Troops #1 ×4', delta: -50, result: 10, detail: '3 of its 4 members gone, 1 left' }),
      'Nation G · Troops #1 ×4 health −50 → 10 (3 of its 4 members gone, 1 left)',
    ],
    [row({ kind: 'resource', subject: 'Steel Mill #3', resource: 'iron_ore', delta: -15, result: 25 }), 'Nation G · Steel Mill #3 Iron Ore −15 → 25'],
    [row({ kind: 'playing', detail: 'on' }), 'Nation G switched on'],
    [row({ kind: 'playing', detail: 'off' }), 'Nation G switched off'],
    [row({ kind: 'colour', detail: '#f1498d' }), 'Nation G color → Deep Rose'],
    [row({ kind: 'colour', detail: 'default' }), 'Nation G color set back to its default'],
    [row({ kind: 'add', subject: 'Truck', delta: 2 }), 'Nation G given 2 × Truck'],
    [row({ kind: 'add', subject: 'Tank', delta: 2, detail: 'stored in Military Base #3' }), 'Nation G given 2 × Tank, stored in Military Base #3'],
    [row({ kind: 'remove', subject: 'Truck #9' }), 'Nation G · Truck #9 removed'],
    [
      row({ kind: 'off_board', subject: 'Mine #2', detail: 'its cell (3, -1) on p1 was deleted' }),
      'Nation G · Mine #2 taken off the board (its cell (3, -1) on p1 was deleted)',
    ],
    // A reset is for the whole game: no nation (20261227003319).
    [row({ kind: 'reset', nation_id: null, detail: 'game history, points, money' }), 'Game reset: cleared game history, points, money'],
    // Presets (20261227054844): game-wide, named by subject.
    [row({ kind: 'preset_saved', nation_id: null, subject: 'Standard 12' }), 'Saved the game as the preset "Standard 12"'],
    [row({ kind: 'preset_loaded', nation_id: null, subject: 'Standard 12' }), 'Loaded the preset "Standard 12"'],
    [row({ kind: 'preset_deleted', nation_id: null, subject: 'Standard 12' }), 'Deleted the preset "Standard 12"'],
  ])('words %o as one sentence', (change, text) => {
    expect(describeHostChange(change)).toBe(text);
  });

  it('labels a piece by the number players see', () => {
    expect(pieceLabel({ piece_type: 'Steel Mill', type_id: 3 })).toBe('Steel Mill #3');
  });

  it('labels a group with its size, as the server logs it (R2-7)', () => {
    expect(pieceLabel({ piece_type: 'Troops', type_id: 1, group_size: 4 })).toBe('Troops #1 ×4');
    expect(pieceLabel({ piece_type: 'Troops', type_id: 2, group_size: 1 })).toBe('Troops #2');
    expect(pieceLabel({ piece_type: 'Troops', type_id: 2, group_size: null })).toBe('Troops #2');
  });

  it('REGRESSION (review, 2026-12-16): knows a group keeps only the members its health holds', () => {
    // 4 Troops (60 of 60, 15 each) cut to 10: one member left.
    expect(groupAfterHealth({ group_size: 4, max_health: 60 }, 10)).toEqual({ size: 4, left: 1 });
    expect(groupAfterHealth({ group_size: 4, max_health: 60 }, 46)).toEqual({ size: 4, left: 4 });
    expect(groupAfterHealth({ group_size: 3, max_health: 45 }, 30)).toEqual({ size: 3, left: 2 });
    // A raise never adds members.
    expect(groupAfterHealth({ group_size: 2, max_health: 30 }, 100)).toEqual({ size: 2, left: 2 });
    expect(groupAfterHealth({ group_size: 1, max_health: 15 }, 5)).toBeNull();
    expect(groupAfterHealth({ group_size: 4, max_health: null }, 5)).toBeNull();
  });

  it('says how long ago', () => {
    const now = Date.parse('2026-12-13T12:00:00Z');
    expect(timeAgo('2026-12-13T11:59:40Z', now)).toBe('just now');
    expect(timeAgo('2026-12-13T11:56:00Z', now)).toBe('4 min ago');
    expect(timeAgo('2026-12-13T09:30:00Z', now)).toBe('2 h ago');
  });
});

describe('hostNationOrder', () => {
  it('puts playing nations first, then the rest, each alphabetical', () => {
    const list = [
      { id: 'D', is_active: false },
      { id: 'C', is_active: true },
      { id: 'B', is_active: false },
      { id: 'A', is_active: true },
    ];
    expect(hostNationOrder(list).map((n) => n.id)).toEqual(['A', 'C', 'B', 'D']);
  });

  it('does not change the list it was given', () => {
    const list = [
      { id: 'B', is_active: true },
      { id: 'A', is_active: true },
    ];
    hostNationOrder(list);
    expect(list.map((n) => n.id)).toEqual(['B', 'A']);
  });
});
