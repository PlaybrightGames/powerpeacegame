// Founder, 2026-12-17: the Reassign dialog gets dropdowns instead of typed type + number.
import { describe, expect, it } from 'vitest';
import { reassignChoices, type AssignableFacility } from './workerAssignment';

const types = [
  { facility_type: 'Copper Mine', needs_workers: true },
  { facility_type: 'Tier I Factory', needs_workers: true },
  { facility_type: 'Solar Power Plant', needs_workers: false },
];
const fac = (global_id: number, facility_type: string, type_id: number, over: Partial<AssignableFacility> = {}): AssignableFacility => ({
  global_id, facility_type, type_id, owner_nation: 'A', custom_name: null, workers_assigned: 0, ...over,
});

describe('reassignChoices', () => {
  it('offers only the worker’s own facilities that take workers, grouped by type in order', () => {
    const choices = reassignChoices(
      [
        fac(1, 'Tier I Factory', 2),
        fac(2, 'Copper Mine', 1, { workers_assigned: '2' }),
        fac(3, 'Solar Power Plant', 1), // takes no workers
        fac(4, 'Tier I Factory', 1),
        fac(5, 'Copper Mine', 3, { owner_nation: 'B' }), // another nation's
      ],
      types,
      { nation_id: 'A', worked_facility: null },
    );
    expect([...choices.keys()]).toEqual(['Copper Mine', 'Tier I Factory']);
    expect(choices.get('Copper Mine')).toEqual([{ typeId: 1, label: 'Copper Mine #1 — 2 working' }]);
    expect(choices.get('Tier I Factory')?.map((c) => c.typeId)).toEqual([1, 2]);
  });

  it('leaves out the facility the worker is already at, and names a renamed one', () => {
    const choices = reassignChoices(
      [fac(1, 'Copper Mine', 1), fac(2, 'Copper Mine', 2, { custom_name: 'Big Dig' })],
      types,
      { nation_id: 'A', worked_facility: 1 },
    );
    expect(choices.get('Copper Mine')).toEqual([{ typeId: 2, label: 'Big Dig (Copper Mine #2) — nobody working' }]);
  });

  it('offers nothing when no other facility takes workers', () => {
    expect(reassignChoices([fac(1, 'Solar Power Plant', 1)], types, { nation_id: 'A' }).size).toBe(0);
  });
});
