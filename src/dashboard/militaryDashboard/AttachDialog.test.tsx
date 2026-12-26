// "Attach…" for a missile, ICBM or radar activated in a Military Base (founder's rules 2 and 4a,
// 2026-12-15): onto an activated host in the same base (path a), a Launcher linked to the base
// (path d), or — a radar — the base itself (path e). `attach_rider` decides; its refusal is shown
// word for word.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: 'SUCCESS: attached', error: null }) },
}));
const useLinksMock = vi.fn();
vi.mock('../../board/useLinks', () => ({ useLinks: () => useLinksMock() }));

import { AttachDialog } from './AttachDialog';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import type { Unit } from '../../types';
const mockUseGameData = useGameData as unknown as Mock;
const rpc = supabase.rpc as unknown as Mock;

const hostingCompat = [
  { rider_type: 'Cruise Missile', host_type: 'Battleship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'Cruise Missile', host_type: 'Launcher', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
  { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
];

const base = { global_id: 10, type_id: 1, facility_type: 'Military Base', custom_name: null, is_active: true, owner_nation: 'A', planet_id: 'p1', q: 0, r: 0 };
const linkedLauncher = { global_id: 30, type_id: 1, facility_type: 'Launcher', custom_name: null, is_active: true, owner_nation: 'A', planet_id: 'p1', q: 1, r: 0 };
const otherLauncher = { global_id: 31, type_id: 2, facility_type: 'Launcher', custom_name: null, is_active: true, owner_nation: 'A', planet_id: 'p1', q: 9, r: 0 };

function unit(over: Record<string, unknown> = {}) {
  return {
    global_id: 1, type_id: 1, unit_type: 'Cruise Missile', health: 0, max_health: 0, nation_id: 'A',
    is_active: false, inactive_facility: 10, hosting: null, host_unit: null, host_facility: null,
    planet_id: null, q: null, r: null, route: null, custom_name: null,
    ...over,
  } as unknown as Unit;
}

const missile = unit({ global_id: 3, type_id: 3 });
const storedShip = unit({ global_id: 2, type_id: 2, unit_type: 'Battleship' });

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'SUCCESS: attached', error: null });
  // Base #10 and Launcher #30 are in one trading Link; Launcher #31 is not.
  useLinksMock.mockReturnValue({
    links: [{ id: 1, planetId: 'p1', isContractLink: false, members: [{ kind: 'facility', pieceId: 10 }, { kind: 'facility', pieceId: 30 }] }],
  });
  mockUseGameData.mockReturnValue({
    units: [missile, storedShip],
    facilities: [base, linkedLauncher, otherLauncher],
    hostingCompat,
    nationId: 'A',
  });
});

describe('AttachDialog', () => {
  it('offers a Launcher linked to the base and a host in the same base, and explains the ones it cannot use', () => {
    render(<AttachDialog rider={missile} onClose={vi.fn()} onAttached={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Attach Cruise Missile #3' });

    expect(within(dialog).getByRole('radio', { name: 'Launcher #1' })).toBeEnabled();
    const unlinked = within(dialog).getByRole('radio', { name: 'Launcher #2' });
    expect(unlinked).toBeDisabled();
    expect(unlinked).toHaveAccessibleDescription('That Launcher is not linked to the base it is stored in.');
    // Everything stored is dormant, and a host in the same base still takes it (founder, 2026-12-25).
    expect(within(dialog).getByRole('radio', { name: 'Battleship #2' })).toBeEnabled();
  });

  it('does not read the links when no Launcher is a choice', () => {
    const radar = unit({ global_id: 4, type_id: 4, unit_type: 'Defense Radar' });
    mockUseGameData.mockReturnValue({ units: [radar], facilities: [base, linkedLauncher], hostingCompat, nationId: 'A' });
    render(<AttachDialog rider={radar} onClose={vi.fn()} onAttached={vi.fn()} />);
    expect(useLinksMock).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'Military Base #1 (this base)' })).toBeEnabled();
  });

  it('attaches to the picked host and reports back', async () => {
    const user = userEvent.setup();
    const onAttached = vi.fn();
    const onClose = vi.fn();
    render(<AttachDialog rider={missile} onClose={onClose} onAttached={onAttached} />);

    expect(screen.getByRole('button', { name: 'Attach' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Launcher #1' }));
    await user.click(screen.getByRole('button', { name: 'Attach' }));

    expect(rpc).toHaveBeenCalledWith('attach_rider', { p_rider_id: 3, p_host_kind: 'facility', p_host_id: 30 });
    expect(onAttached).toHaveBeenCalledWith({ tone: 'success', message: 'attached' });
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the server\'s refusal word for word and stays open', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'A Launcher can carry at most 2 Cruise Missile.' } });
    const onClose = vi.fn();
    render(<AttachDialog rider={missile} onClose={onClose} onAttached={vi.fn()} />);

    await user.click(screen.getByRole('radio', { name: 'Launcher #1' }));
    await user.click(screen.getByRole('button', { name: 'Attach' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('A Launcher can carry at most 2 Cruise Missile.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says what to do when nothing can take it', () => {
    mockUseGameData.mockReturnValue({ units: [missile], facilities: [base], hostingCompat, nationId: 'A' });
    render(<AttachDialog rider={missile} onClose={vi.fn()} onAttached={vi.fn()} />);
    expect(screen.getByText(/Nothing can take a Cruise Missile from this base yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Attach' })).toBeDisabled();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<AttachDialog rider={missile} onClose={onClose} onAttached={vi.fn()} />);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<AttachDialog rider={missile} onClose={vi.fn()} onAttached={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations with a refusal shown', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'Refused.' } });
    const { container } = render(<AttachDialog rider={missile} onClose={vi.fn()} onAttached={vi.fn()} />);
    await user.click(screen.getByRole('radio', { name: 'Launcher #1' }));
    await user.click(screen.getByRole('button', { name: 'Attach' }));
    await screen.findByRole('alert');
    expect(await axe(container)).toHaveNoViolations();
  });
});
