import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { enablePlan, toggleFacility } from './facilityToggle';
import type { Facility, FacilityType, Unit } from '../../types';

const factory = { global_id: 4, type_id: 2, facility_type: 'Tier I Factory', owner_nation: 'A', is_active: false, workers_assigned: 0 } as unknown as Facility;
const types = [{ facility_type: 'Tier I Factory', needs_workers: true }] as unknown as FacilityType[];
const worker = { global_id: 30, type_id: 3, unit_type: 'Worker', nation_id: 'A', worked_facility: null } as unknown as Unit;

describe('toggleFacility — one Enable/Disable for the Economy tab and the board', () => {
  beforeEach(() => {
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: null });
  });

  it('disables with a plain toggle', async () => {
    expect(await toggleFacility({ ...factory, is_active: true }, types, [])).toBeNull();
    expect(rpc).toHaveBeenCalledWith('toggle_facility', { p_global_id: 4 });
  });

  it('enables a staffed facility with a plain toggle', async () => {
    await toggleFacility({ ...factory, workers_assigned: '1' } as unknown as Facility, types, []);
    expect(rpc).toHaveBeenCalledWith('toggle_facility', { p_global_id: 4 });
  });

  it('enables an unstaffed one by assigning a free worker — by type AND type_id', async () => {
    expect(await toggleFacility(factory, types, [worker])).toBeNull();
    expect(rpc).toHaveBeenCalledWith('reassign_workers', {
      p_worker_id: 3, p_nation_id: 'A', p_new_facility_type: 'Tier I Factory', p_new_facility_id: 2, p_unit_type: 'Worker',
    });
  });

  it('says why when there is no free worker, and calls nothing', async () => {
    expect(await toggleFacility(factory, types, [{ ...worker, worked_facility: 9 } as unknown as Unit])).toMatch(/No free worker/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reports a server failure in words', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'nope' } });
    expect(await toggleFacility({ ...factory, is_active: true }, types, [])).toBe('Toggle failed: nope');
  });
});

// Founder, 2026-12-17: on the board, Enable assigns a free worker — and does not appear without one.
describe('enablePlan — what Enable would do, so the board can hide it', () => {
  it('just switches on a facility that needs no workers, or already has one', () => {
    expect(enablePlan(factory, [{ facility_type: 'Tier I Factory', needs_workers: false }] as unknown as FacilityType[], [])).toEqual({ kind: 'switch-on' });
    expect(enablePlan({ ...factory, workers_assigned: '1' } as unknown as Facility, types, [])).toEqual({ kind: 'switch-on' });
  });

  it('assigns a free worker of the same nation', () => {
    const other = { ...worker, global_id: 31, nation_id: 'B' } as unknown as Unit;
    expect(enablePlan(factory, types, [other, worker])).toEqual({ kind: 'assign-worker', worker });
  });

  it('says no-worker when every worker is busy or belongs to another nation', () => {
    const busy = { ...worker, worked_facility: 9 } as unknown as Unit;
    const foreign = { ...worker, global_id: 31, nation_id: 'B' } as unknown as Unit;
    expect(enablePlan(factory, types, [busy, foreign])).toEqual({ kind: 'no-worker' });
  });
});
