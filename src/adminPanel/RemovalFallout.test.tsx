// The list under a removal's confirmation of everything else it deletes (founder, 2026-12-26).
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../test/axe';

const rpc = vi.fn();
vi.mock('../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { RemovalFallout } from './RemovalFallout';

const BASE_ROWS = [
  { relation: 'stored', global_id: 15, piece_type: 'Cruise Missile', type_id: 1, custom_name: null, group_size: 1, via_global_id: null, detail: null },
  { relation: 'stored', global_id: 42, piece_type: 'Cruise Missile', type_id: 4, custom_name: null, group_size: 1, via_global_id: null, detail: null },
  { relation: 'attached', global_id: 39, piece_type: 'Defense Radar', type_id: 1, custom_name: null, group_size: 1, via_global_id: null, detail: null },
];

beforeEach(() => rpc.mockReset());

describe('RemovalFallout', () => {
  it('asks the server about this piece and lists what goes with it', async () => {
    rpc.mockResolvedValue({ data: BASE_ROWS, error: null });
    const { container } = render(<RemovalFallout piece={{ kind: 'facility', global_id: 15 }} />);
    expect(screen.getByText('Checking what else goes with it…')).toBeInTheDocument();
    expect(await screen.findByText('It also deletes 3 pieces:')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Cruise Missile #1, stored inside',
      'Cruise Missile #4, stored inside',
      'Defense Radar #1, attached to it',
    ]);
    expect(rpc).toHaveBeenCalledWith('admin_removal_fallout', { p_kind: 'facility', p_global_id: 15 });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('says so when nothing else goes', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    render(<RemovalFallout piece={{ kind: 'unit', global_id: 7 }} />);
    expect(await screen.findByText('Nothing else goes with it.')).toBeInTheDocument();
  });

  it('warns in general terms when it cannot check — never silence', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    render(<RemovalFallout piece={{ kind: 'facility', global_id: 15 }} />);
    expect(
      await screen.findByText(
        'This check needs the latest database update, which has not been pushed yet. Removing it also deletes anything stored in it, attached to it or carried aboard it.',
      ),
    ).toBeInTheDocument();
  });

  it('treats an answer that is not a list as a failed check', async () => {
    rpc.mockResolvedValue({ data: 'SUCCESS', error: null });
    render(<RemovalFallout piece={{ kind: 'facility', global_id: 15 }} />);
    expect(await screen.findByText(/^Could not check what goes with it\./)).toBeInTheDocument();
  });

  it('asks again for another piece, never showing the last one\'s list', async () => {
    let finish: (v: unknown) => void = () => {};
    rpc.mockResolvedValueOnce({ data: BASE_ROWS, error: null }).mockReturnValueOnce(new Promise((r) => (finish = r)));
    const { rerender } = render(<RemovalFallout piece={{ kind: 'facility', global_id: 15 }} />);
    await screen.findByText('It also deletes 3 pieces:');
    rerender(<RemovalFallout piece={{ kind: 'unit', global_id: 77 }} />);
    expect(screen.queryByText('It also deletes 3 pieces:')).not.toBeInTheDocument();
    expect(screen.getByText('Checking what else goes with it…')).toBeInTheDocument();
    finish({ data: [], error: null });
    expect(await screen.findByText('Nothing else goes with it.')).toBeInTheDocument();
    expect(rpc).toHaveBeenLastCalledWith('admin_removal_fallout', { p_kind: 'unit', p_global_id: 77 });
  });
});
