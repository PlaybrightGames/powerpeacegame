// Groups of Troops and Space Fighters (founder, 2026-12-16 — MILITARY_DESIGN.md §8.1 R2-7):
// "Troops should be able to combine into a larger troups that can move as one and attack as one…
// Same with space fighters. Up to four pieces would be a good limit." — and the answer "All members'
// damage, one attack". Round 3 (§9 R3-1, R3-2): combine on the same or touching cells, split once per
// interval, and "Count ready members". These mirror combine_units / split_group / attack_cell for
// SHOWING options; the server re-checks everything.
import { describe, it, expect } from 'vitest';
import {
  COMBINE_TOUCHING,
  COMBINE_WHERE,
  GROUP_TYPES,
  MAX_GROUP_SIZE,
  canGroup,
  combinePartners,
  combineRefusal,
  groupDamage,
  groupDamageText,
  groupSizeOf,
  groupSuffix,
  pooledMaxHealth,
  readyDamage,
  readyDamageText,
  readyLabel,
  readyMembers,
  SPLIT_ONCE,
  splitCounts,
  splitRefusal,
  splitThisInterval,
  type GroupMember,
} from './unitGroups';

const NOW = 11;

const member = (id: number, extra: Partial<GroupMember> = {}): GroupMember => ({
  global_id: id,
  unit_type: 'Troops',
  nation_id: 'A',
  is_active: true,
  hosting: null,
  inactive_facility: null,
  planet_id: 'p1',
  q: 0,
  r: 0,
  arrives_interval: null,
  group_size: 1,
  ...extra,
});

describe('which types group, and how big', () => {
  it('names the two types the founder named, up to four', () => {
    expect(GROUP_TYPES).toEqual(['Troops', 'Space Fighter']);
    expect(MAX_GROUP_SIZE).toBe(4);
    expect(canGroup('Troops')).toBe(true);
    expect(canGroup('Space Fighter')).toBe(true);
    expect(canGroup('Tank')).toBe(false);
    expect(canGroup(null)).toBe(false);
  });

  it('reads a row’s size defensively: a missing or malformed size is one piece', () => {
    expect(groupSizeOf({ group_size: 3 })).toBe(3);
    expect(groupSizeOf({ group_size: '4' })).toBe(4);
    expect(groupSizeOf({})).toBe(1);
    expect(groupSizeOf({ group_size: null })).toBe(1);
    expect(groupSizeOf({ group_size: 0 })).toBe(1);
    expect(groupSizeOf({ group_size: 2.5 })).toBe(1);
    expect(groupSizeOf(null)).toBe(1);
  });

  it('says "×4" after a group, and nothing after a single unit', () => {
    expect(groupSuffix(4)).toBe(' ×4');
    expect(groupSuffix(1)).toBe('');
  });
});

describe('pooled health and group damage', () => {
  it('pools health: a group’s full health is size × the type’s', () => {
    expect(pooledMaxHealth(4, 15)).toBe(60);
    expect(pooledMaxHealth(1, 15)).toBe(15);
    expect(pooledMaxHealth(3, null)).toBe(0);
  });

  it('attacks once for every member’s damage ("4 Troops attack once for 40")', () => {
    expect(groupDamage(4, 10)).toBe(40);
    expect(groupDamage(1, 10)).toBe(10);
    expect(groupDamageText(4, 10)).toBe('40 (4 × 10)');
    expect(groupDamageText(1, 10)).toBe('10');
  });
});

describe('combineRefusal', () => {
  it('combines two of your Troops standing on the same cell', () => {
    expect(combineRefusal(member(1), member(2), NOW)).toBeNull();
  });

  it('R3-1: combines two on touching cells again ("They should be on separate cells")', () => {
    expect(combineRefusal(member(1), member(2, { q: 1, r: 0 }), NOW)).toBeNull();
    expect(combineRefusal(member(1), member(2, { q: 0, r: 1 }), NOW)).toBeNull();
    expect(combineRefusal(member(1), member(2, { q: -1, r: 1 }), NOW)).toBeNull();
  });

  it('combines two stored in the same base, but not in different bases', () => {
    const stored = { planet_id: null, q: null, r: null, inactive_facility: 9, is_active: false };
    expect(combineRefusal(member(1, stored), member(2, stored), NOW)).toBeNull();
    expect(combineRefusal(member(1, stored), member(2, { ...stored, inactive_facility: 8 }), NOW)).toMatch(/different Military Bases/);
  });

  it('needs no activating: stored pieces are dormant and still combine (founder, 2026-12-25)', () => {
    const stored = { planet_id: null, q: null, r: null, inactive_facility: 9, is_active: false };
    expect(combineRefusal(member(1, stored), member(2, stored), NOW)).toBeNull();
    // A row still carrying the old activated flag combines with a dormant one just the same.
    expect(combineRefusal(member(1, { ...stored, is_active: true }), member(2, stored), NOW)).toBeNull();
  });

  it('refuses two cells apart, another planet, or open space against a planet', () => {
    expect(combineRefusal(member(1), member(2, { q: 2, r: 0 }), NOW)).toBe(COMBINE_TOUCHING);
    expect(combineRefusal(member(1), member(2, { q: 1, r: 1 }), NOW)).toBe(COMBINE_TOUCHING);
    expect(combineRefusal(member(1), member(2, { planet_id: 'p2' }), NOW)).toBe(COMBINE_TOUCHING);
    expect(combineRefusal(member(1, { planet_id: null }), member(2), NOW)).toBe(COMBINE_TOUCHING);
  });

  it('combines two Space Fighters on one cell or touching cells of open space, not further apart', () => {
    const space = { unit_type: 'Space Fighter', planet_id: null };
    expect(combineRefusal(member(1, space), member(2, space), NOW)).toBeNull();
    expect(combineRefusal(member(1, space), member(2, { ...space, q: 0, r: 1 }), NOW)).toBeNull();
    expect(combineRefusal(member(1, space), member(2, { ...space, q: 0, r: 2 }), NOW)).toBe(COMBINE_TOUCHING);
  });

  it('refuses a unit still on its way, but not one whose arrival has passed', () => {
    expect(combineRefusal(member(1), member(2, { arrives_interval: 12 }), NOW)).toMatch(/stopped moving/);
    expect(combineRefusal(member(1), member(2, { arrives_interval: 10 }), NOW)).toBeNull();
    // Without game time, only a unit with no arrival time stands — the cautious answer.
    expect(combineRefusal(member(1), member(2, { arrives_interval: 10 }), null)).toMatch(/stopped moving/);
  });

  it('refuses more than four together ("Up to four pieces")', () => {
    expect(combineRefusal(member(1, { group_size: 3 }), member(2), NOW)).toBeNull();
    expect(combineRefusal(member(1, { group_size: 3 }), member(2, { group_size: 2 }), NOW)).toBe(
      'A group holds at most 4. Together they would make 5.',
    );
  });

  it('refuses other types, mixed types, a rival’s unit, itself, and a rider', () => {
    expect(combineRefusal(member(1, { unit_type: 'Tank' }), member(2, { unit_type: 'Tank' }), NOW)).toMatch(/Only Troops and Space Fighters/);
    expect(combineRefusal(member(1), member(2, { unit_type: 'Space Fighter' }), NOW)).toMatch(/same type/);
    expect(combineRefusal(member(1), member(2, { nation_id: 'B' }), NOW)).toMatch(/your own/);
    expect(combineRefusal(member(1), member(1), NOW)).toMatch(/two different/);
    expect(combineRefusal(member(1), member(2, { hosting: 'cargo' }), NOW)).toMatch(/standing on their own/);
  });

  it('refuses one on the board with one in a base', () => {
    expect(combineRefusal(member(1), member(2, { planet_id: null, q: null, r: null, inactive_facility: 9 }), NOW)).toBe(COMBINE_WHERE);
  });
});

describe('combinePartners', () => {
  it('lists the units on its own or a touching cell this one could take in, in number order', () => {
    const me = member(5);
    const units = [member(9), me, member(3), member(7, { q: 0, r: 1 }), member(4, { q: 3, r: 0 }), member(6, { unit_type: 'Tank' })];
    expect(combinePartners(me, units, NOW).map((u) => u.global_id)).toEqual([3, 7, 9]);
  });
});

describe('splitCounts / splitRefusal', () => {
  const group = (size: number, health: number) => ({ group_size: size, health, hosting: null });

  it('offers 1 up to size − 1 for a group at full health', () => {
    expect(splitCounts(group(4, 60), 15)).toEqual([1, 2, 3]);
    expect(splitRefusal(group(4, 60), 15)).toBeNull();
  });

  it('keeps the wound with the group left: only counts that leave it some health', () => {
    // 4 Troops at 40 of 60: splitting off 2 (30) leaves 10; splitting off 3 (45) would leave none.
    expect(splitCounts(group(4, 40), 15)).toEqual([1, 2]);
    expect(splitCounts(group(2, 15), 15)).toEqual([]);
    expect(splitRefusal(group(2, 15), 15)).toMatch(/wounds are too deep/);
  });

  it('has nothing to split off a single unit, or a rider', () => {
    expect(splitCounts(group(1, 15), 15)).toEqual([]);
    expect(splitRefusal(group(1, 15), 15)).toBe('A single unit has nothing to split off.');
    expect(splitRefusal({ ...group(3, 45), hosting: 'cargo' as const }, 15)).toMatch(/standing on their own/);
  });

  it('leaves it to the server when the type has no health or the health is unknown', () => {
    expect(splitCounts(group(3, 0), 0)).toEqual([1, 2]);
    expect(splitCounts({ group_size: 3, health: Number.NaN, hosting: null }, 15)).toEqual([1, 2]);
  });

  it('R3-1: refuses a second split in the same interval, and allows one the next', () => {
    const split = { ...group(3, 45), last_split_interval: 5000 };
    expect(splitThisInterval(split, 5000)).toBe(true);
    expect(splitRefusal(split, 15, 5000)).toBe(SPLIT_ONCE);
    expect(splitThisInterval(split, 5001)).toBe(false);
    expect(splitRefusal(split, 15, 5001)).toBeNull();
  });

  it('never split, or the interval unknown: not refused here (the server decides)', () => {
    expect(splitThisInterval(group(3, 45), 5000)).toBe(false);
    expect(splitThisInterval({ last_split_interval: null }, 5000)).toBe(false);
    expect(splitThisInterval({ last_split_interval: 5000 }, null)).toBe(false);
    expect(splitThisInterval({ last_split_interval: 5000 }, undefined)).toBe(false);
    expect(splitRefusal({ ...group(3, 45), last_split_interval: 5000 }, 15)).toBeNull();
  });

  it('a single unit is still "nothing to split", whatever its mark', () => {
    expect(splitRefusal({ ...group(1, 15), last_split_interval: 5000 }, 15, 5000)).toBe('A single unit has nothing to split off.');
  });
});

describe('ready members (R3-2, "Count ready members")', () => {
  it('fires every member still ready: least(size, attacks left)', () => {
    expect(readyMembers(4, 4)).toBe(4);
    expect(readyMembers(4, 2)).toBe(2);
    expect(readyMembers(4, 0)).toBe(0);
    expect(readyMembers(3, 6)).toBe(3);
  });

  it('counts every member ready when the refill has not run (null), and never below 0', () => {
    expect(readyMembers(3, null)).toBe(3);
    expect(readyMembers(3, undefined)).toBe(3);
    expect(readyMembers(3, -2)).toBe(0);
    expect(readyMembers(3, Number.NaN)).toBe(3);
  });

  it('a single unit: one attack while it has any left — exactly as before', () => {
    expect(readyMembers(1, 1)).toBe(1);
    expect(readyMembers(1, 2)).toBe(1);
    expect(readyMembers(1, 0)).toBe(0);
    expect(readyDamage(1, 2, 15)).toBe(15);
    expect(readyDamageText(1, 1, 15)).toBe('15');
    expect(readyLabel(1, 1)).toBeNull();
  });

  it('deals the ready members × the type’s damage, and says so', () => {
    expect(readyDamage(4, 2, 10)).toBe(20);
    expect(readyDamage(4, null, 10)).toBe(40);
    expect(readyDamageText(4, 4, 10)).toBe('40 (4 × 10)');
    expect(readyDamageText(4, 2, 10)).toBe('20 (2 of 4 ready × 10)');
    expect(readyDamageText(4, 0, 10)).toBe('0 (0 of 4 ready × 10)');
    expect(readyLabel(4, 3)).toBe('3 of 4 ready');
    expect(readyLabel(2, null)).toBe('2 of 2 ready');
  });
});
