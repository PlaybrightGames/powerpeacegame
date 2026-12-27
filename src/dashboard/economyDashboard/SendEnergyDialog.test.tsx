// Send Energy (founder, 2026-12-26): energy moves at once to any settlement or facility on the same
// planet; only Snow Cell energy crosses planets. The dialog offers only what the server would allow,
// sends the exact ids, and shows the server's refusal as-is.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../../test/axe';

const mockUseLiveBoard = vi.fn();
vi.mock('../../GameContext', () => ({ useGameData: vi.fn(), useLiveBoard: () => mockUseLiveBoard() }));
const mockRpc = vi.fn();
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));

import { SendEnergyDialog } from './SendEnergyDialog';
import { useGameData } from '../../GameContext';
import type { Mock } from 'vitest';
const mockUseGameData = useGameData as unknown as Mock;

const refresh = vi.fn(async () => {});
function data(over: Record<string, unknown> = {}) {
  return {
    profile: { nation_id: 'A' },
    refresh,
    planets: [{ planet_id: 'acra', name: 'Acra' }, { planet_id: 'mag', name: 'Magister' }],
    facilityTypes: [{ facility_type: 'Launcher', holds_resources: false }],
    settlements: [{ global_id: 1, owner_nation: 'A', name: 'Astra', settlement_type: 'Capital', planet_id: 'acra', energy: 5000 }],
    facilities: [],
    boardPieces: [
      { kind: 'settlement', id: 1, nation: 'A', type_key: 'Capital', type_id: 1, planet_id: 'acra' },
      { kind: 'settlement', id: 4, nation: 'B', type_key: 'Town', type_id: 7, planet_id: 'acra' },
      { kind: 'settlement', id: 5, nation: 'C', type_key: 'City', type_id: 2, planet_id: 'mag' },
    ],
    ...over,
  };
}

beforeEach(() => {
  mockRpc.mockReset();
  refresh.mockClear();
  mockUseLiveBoard.mockClear();
  mockUseGameData.mockReturnValue(data());
});

describe('SendEnergyDialog', () => {
  it('declares the board, so other nations\' pieces are fetched only while it is open', () => {
    render(<SendEnergyDialog onClose={() => {}} />);
    expect(mockUseLiveBoard).toHaveBeenCalled();
  });

  it('offers only pieces on the same planet, and sends the chosen ids', async () => {
    const onClose = vi.fn();
    mockRpc.mockResolvedValue({ data: 'SUCCESS: Sent 300 energy from Astra to Nation B\'s Town #7.', error: null });
    render(<SendEnergyDialog onClose={onClose} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('From'), 'settlement:1');
    const to = screen.getByLabelText('To');
    expect(within(to).queryByText(/City #2/)).not.toBeInTheDocument(); // another planet
    expect(within(to).queryByText(/Capital #1/)).not.toBeInTheDocument(); // itself
    await user.selectOptions(to, 'settlement:4');
    await user.type(screen.getByLabelText('Amount'), '300');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(mockRpc).toHaveBeenCalledWith('send_energy', {
      p_from_kind: 'settlement', p_from_id: 1, p_to_kind: 'settlement', p_to_id: 4, p_amount: 300,
    });
    expect(refresh).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('refuses more than the piece holds before asking the server', async () => {
    render(<SendEnergyDialog onClose={() => {}} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('From'), 'settlement:1');
    await user.selectOptions(screen.getByLabelText('To'), 'settlement:4');
    await user.type(screen.getByLabelText('Amount'), '9000');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Astra has only 5,000 energy.');
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('shows the server\'s refusal in its own words', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'The game is paused. You can look at everything, but nothing can be changed until the host resumes it.' } });
    render(<SendEnergyDialog onClose={() => {}} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('From'), 'settlement:1');
    await user.selectOptions(screen.getByLabelText('To'), 'settlement:4');
    await user.type(screen.getByLabelText('Amount'), '10');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/The game is paused/);
  });

  it('lets Snow Cell energy reach another planet', async () => {
    mockUseGameData.mockReturnValue(data({
      facilities: [{ global_id: 11, owner_nation: 'A', facility_type: 'Snow Cell Power Plant', type_id: 1, planet_id: 'acra', energy: 400 }],
    }));
    render(<SendEnergyDialog onClose={() => {}} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('From'), 'facility:11');
    expect(within(screen.getByLabelText('To')).getByText('Nation C · City #2 · Magister')).toBeInTheDocument();
  });

  it('says so when nothing has energy to send', () => {
    mockUseGameData.mockReturnValue(data({ settlements: [] }));
    render(<SendEnergyDialog onClose={() => {}} />);
    expect(screen.getByText(/has any energy to send/)).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<SendEnergyDialog onClose={() => {}} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
