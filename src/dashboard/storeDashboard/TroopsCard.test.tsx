// The Store's Troops card. Founder, 2026-12-16 (R2-8): Troops are a "Store item costing 1 Worker" —
// 1 Worker becomes 2 Troops, no money (rule 10: "getting 2 troops in exchange for 1 worker"). A free
// Worker is unassigned and never placed (D9); the card picks one (the first by default), says why it
// is disabled when none is free, and sends the Troops to a base or leaves them to place later.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: 'SUCCESS: Worker #1 became 2 Troops, ready to place.', error: null }) },
}));

import { TroopsCard, NO_FREE_WORKER } from './TroopsCard';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;
const rpc = supabase.rpc as unknown as Mock;

function worker(over: Record<string, unknown> = {}) {
  return {
    global_id: 1, type_id: 1, unit_type: 'Worker', nation_id: 'A', is_active: true, worked_facility: null,
    inactive_facility: null, hosting: null, host_unit: null, host_facility: null, planet_id: null, q: null, r: null,
    custom_name: null,
    ...over,
  };
}

const facilities = [
  { global_id: 10, type_id: 1, facility_type: 'Military Base', custom_name: 'Fort Ada', is_active: true, owner_nation: 'A' },
];

let refresh: Mock;
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'SUCCESS: Worker #1 became 2 Troops, ready to place.', error: null });
  refresh = vi.fn().mockResolvedValue(undefined);
  mockUseGameData.mockReturnValue({
    units: [
      worker({ global_id: 1, type_id: 1 }),
      worker({ global_id: 2, type_id: 2, custom_name: 'Ada' }),
      // Working at a facility, and on the board: not free.
      worker({ global_id: 3, type_id: 3, worked_facility: 40 }),
      worker({ global_id: 4, type_id: 4, planet_id: 'p1', q: 1, r: 1 }),
    ],
    facilities,
    refresh,
  });
});

const card = () => screen.getByRole('button', { name: /^Troops\b/ });

describe('TroopsCard', () => {
  it('says what it costs: one Worker, no money', () => {
    render(<TroopsCard />);
    expect(card()).toHaveTextContent('1 Worker → 2 Troops');
    expect(card()).toHaveTextContent('No money. 2 free Workers.');
    expect(card()).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('offers only free Workers, the first picked', async () => {
    const user = userEvent.setup();
    render(<TroopsCard />);
    await user.click(card());
    expect(screen.getByRole('dialog', { name: 'Convert a Worker to Troops' })).toBeInTheDocument();
    const picker = screen.getByLabelText('Worker to convert') as HTMLSelectElement;
    expect(Array.from(picker.options).map((o) => o.textContent)).toEqual(['Worker #1', 'Ada']);
    expect(picker).toHaveValue('1');
  });

  it('converts the first Worker, leaving the Troops to place later by default', async () => {
    const user = userEvent.setup();
    render(<TroopsCard />);
    await user.click(card());
    expect(screen.getByLabelText('Where the Troops go')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Convert to 2 Troops' }));

    // p_base_id is optional on the server and is left out when no base was picked.
    expect(rpc).toHaveBeenCalledWith('convert_worker_to_troops', { p_worker_id: 1 });
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Worker #1 became 2 Troops, ready to place.');
  });

  it('sends the Troops of the picked Worker to a picked base', async () => {
    const user = userEvent.setup();
    render(<TroopsCard />);
    await user.click(card());
    await user.selectOptions(screen.getByLabelText('Worker to convert'), '2');
    expect(screen.getByRole('option', { name: 'Send to base: Fort Ada (Military Base #1)' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Where the Troops go'), '10');
    await user.click(screen.getByRole('button', { name: 'Convert to 2 Troops' }));

    expect(rpc).toHaveBeenCalledWith('convert_worker_to_troops', { p_worker_id: 2, p_base_id: 10 });
  });

  it('shows the server’s refusal in the window, word for word', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'That Worker is working at a facility. Unassign it first.' } });
    render(<TroopsCard />);
    await user.click(card());
    await user.click(screen.getByRole('button', { name: 'Convert to 2 Troops' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That Worker is working at a facility. Unassign it first.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('is disabled, saying why, when no Worker is free', async () => {
    const user = userEvent.setup();
    mockUseGameData.mockReturnValue({ units: [worker({ worked_facility: 40 })], facilities, refresh });
    render(<TroopsCard />);
    expect(card()).toHaveAttribute('aria-disabled', 'true');
    expect(card()).toHaveTextContent(NO_FREE_WORKER);
    await user.click(card());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens from the keyboard and closes on Escape', async () => {
    const user = userEvent.setup();
    render(<TroopsCard />);
    card().focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('copes with game data that has not loaded', () => {
    mockUseGameData.mockReturnValue({ units: undefined, facilities: undefined, refresh });
    render(<TroopsCard />);
    expect(card()).toHaveAttribute('aria-disabled', 'true');
  });

  it('has no WCAG A/AA accessibility violations, closed, disabled, and open with a refusal', async () => {
    const user = userEvent.setup();
    const { container, unmount } = render(<TroopsCard />);
    expect(await axe(container)).toHaveNoViolations();
    unmount();

    mockUseGameData.mockReturnValue({ units: [], facilities, refresh });
    const disabled = render(<TroopsCard />);
    expect(await axe(disabled.container)).toHaveNoViolations();
    disabled.unmount();

    mockUseGameData.mockReturnValue({ units: [worker()], facilities, refresh });
    rpc.mockResolvedValue({ data: null, error: { message: 'Refused.' } });
    const open = render(<TroopsCard />);
    await user.click(card());
    await user.click(screen.getByRole('button', { name: 'Convert to 2 Troops' }));
    await screen.findByRole('alert');
    expect(await axe(open.container)).toHaveNoViolations();
  });
});
