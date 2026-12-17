// The Reassign dialog (founder, 2026-12-17: "needs help with dropdowns"): pick a type, then one of
// your facilities of that type, from lists — never typed by hand.
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: null }) } }));

import { WorkersTable } from './WorkerTable';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';

const mockUseGameData = useGameData as unknown as Mock;
const rpc = supabase.rpc as unknown as Mock;

beforeEach(() => {
  rpc.mockClear();
  mockUseGameData.mockReturnValue({
    units: [{ global_id: 50, unit_type: 'Worker', type_id: 1, nation_id: 'A', worked_facility: 10 }],
    facilities: [
      { global_id: 10, facility_type: 'Copper Mine', type_id: 1, owner_nation: 'A', workers_assigned: 1 },
      { global_id: 11, facility_type: 'Copper Mine', type_id: 2, owner_nation: 'A', workers_assigned: 0 },
      { global_id: 12, facility_type: 'Tier I Factory', type_id: 1, owner_nation: 'A', workers_assigned: 0 },
      { global_id: 13, facility_type: 'Tier I Factory', type_id: 2, owner_nation: 'A', workers_assigned: 3 },
      { global_id: 14, facility_type: 'Solar Power Plant', type_id: 1, owner_nation: 'A', workers_assigned: 0 },
    ],
    facilityTypes: [
      { facility_type: 'Copper Mine', needs_workers: true },
      { facility_type: 'Tier I Factory', needs_workers: true },
      { facility_type: 'Solar Power Plant', needs_workers: false },
    ],
  });
});

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Reassign' }));

describe('Reassign dialog', () => {
  it('offers types as a dropdown, and the facility list waits for a type', () => {
    render(<WorkersTable />);
    open();
    const type = screen.getByLabelText('Facility type') as HTMLSelectElement;
    expect([...type.options].map((o) => o.text)).toEqual(['Choose a type…', 'Copper Mine', 'Tier I Factory']);
    expect(screen.getByLabelText('Facility')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('picks the only facility of a type for you, leaving out the one it works at', () => {
    render(<WorkersTable />);
    open();
    fireEvent.change(screen.getByLabelText('Facility type'), { target: { value: 'Copper Mine' } });
    const facility = screen.getByLabelText('Facility') as HTMLSelectElement;
    expect([...facility.options].map((o) => o.text)).toEqual(['Choose a facility…', 'Copper Mine #2 — nobody working']);
    expect(facility.value).toBe('2');
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  });

  it('sends the chosen type and number to the server', () => {
    render(<WorkersTable />);
    open();
    fireEvent.change(screen.getByLabelText('Facility type'), { target: { value: 'Tier I Factory' } });
    expect((screen.getByLabelText('Facility') as HTMLSelectElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Facility'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(rpc).toHaveBeenCalledWith('reassign_workers', {
      p_worker_id: 1,
      p_nation_id: 'A',
      p_new_facility_type: 'Tier I Factory',
      p_new_facility_id: 2,
      p_unit_type: 'Worker',
    });
  });

  it('has no detectable accessibility violations with the dialog open', async () => {
    const { container } = render(<WorkersTable />);
    open();
    fireEvent.change(screen.getByLabelText('Facility type'), { target: { value: 'Tier I Factory' } });
    expect(await axe(container)).toHaveNoViolations();
  });
});
