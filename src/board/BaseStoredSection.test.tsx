// A Military Base's board card lists what it holds and lets its owner activate, deactivate, place
// outside, combine and split right there (founder, 2026-12-16).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../test/axe';

vi.mock('../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../supabaseClient', () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: 'SUCCESS: done', error: null }) },
}));

import { BaseStoredSection } from './BaseStoredSection';
import { PieceInspector } from './PieceInspector';
import { useGameData } from '../GameContext';
import { supabase } from '../supabaseClient';
const mockUseGameData = useGameData as unknown as Mock;
const rpc = supabase.rpc as unknown as Mock;

const unitTypes = [
  { unit_type: 'Tank', class: 'Army', max_health: 200 },
  { unit_type: 'Troops', class: 'Army', max_health: 10 },
  { unit_type: 'Battleship', class: 'Navy', max_health: 40 },
  { unit_type: 'Cruise Missile', class: 'Projectile', max_health: 0 },
];
const facilities = [
  { global_id: 10, type_id: 1, facility_type: 'Military Base', custom_name: null, is_active: true, owner_nation: 'A', planet_id: 'p1', q: 0, r: 0 },
  { global_id: 11, type_id: 2, facility_type: 'Military Base', custom_name: null, is_active: true, owner_nation: 'A', planet_id: 'p1', q: 6, r: 0 },
];
function unit(over: Record<string, unknown> = {}) {
  return {
    global_id: 1, type_id: 1, unit_type: 'Tank', health: 150, max_health: 200, nation_id: 'A',
    is_active: true, inactive_facility: null, hosting: null, host_unit: null, host_facility: null,
    planet_id: null, q: null, r: null, route: null, custom_name: null, group_size: 1,
    ...over,
  };
}
const units = [
  unit({ global_id: 1, type_id: 1, unit_type: 'Tank', inactive_facility: 10, is_active: false }),
  unit({ global_id: 2, type_id: 1, unit_type: 'Troops', inactive_facility: 10, is_active: false }),
  unit({ global_id: 3, type_id: 1, unit_type: 'Battleship', inactive_facility: 10 }),
  unit({ global_id: 4, type_id: 2, unit_type: 'Troops', inactive_facility: 10, is_active: false }),
  unit({ global_id: 5, type_id: 1, unit_type: 'Cruise Missile', hosting: 'attachment', host_unit: 3 }),
  // In ANOTHER base, and on the board: not listed.
  unit({ global_id: 6, type_id: 2, unit_type: 'Tank', inactive_facility: 11 }),
  unit({ global_id: 7, type_id: 3, unit_type: 'Tank', planet_id: 'p1', q: 1, r: 0 }),
];

let refresh: Mock;
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'SUCCESS: done', error: null });
  refresh = vi.fn().mockResolvedValue(undefined);
  mockUseGameData.mockReturnValue({ units, facilities, unitTypes, refresh, gameState: { interval: 5 } });
});

const row = (label: string) => screen.getByText(label).closest('li') as HTMLElement;
const renderSection = (over: Partial<React.ComponentProps<typeof BaseStoredSection>> = {}) => {
  const onPlaceOutside = vi.fn();
  render(<BaseStoredSection baseId={10} paused={false} resources={[]} canPlace={() => true} onPlaceOutside={onPlaceOutside} {...over} />);
  return { onPlaceOutside };
};

describe('BaseStoredSection shows what the base holds', () => {
  it('lists only this base’s pieces, with counts, state and riders', () => {
    renderSection();
    expect(screen.getByRole('heading', { name: 'Storage' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Active pieces (1)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dormant pieces (3)' })).toBeInTheDocument();
    expect(within(row('Tank #1')).getByText('Dormant')).toBeInTheDocument();
    expect(within(row('Battleship #1')).getByText('Activated')).toBeInTheDocument();
    expect(within(row('Battleship #1')).getByText('Carrying: Cruise Missile')).toBeInTheDocument();
    expect(screen.queryByText('Tank #2')).not.toBeInTheDocument();
    expect(screen.queryByText('Tank #3')).not.toBeInTheDocument();
  });

  it('shows a group with its size', () => {
    mockUseGameData.mockReturnValue({
      units: [unit({ global_id: 2, unit_type: 'Troops', inactive_facility: 10, group_size: 4, health: 40 })],
      facilities, unitTypes, refresh, gameState: { interval: 5 },
    });
    renderSection();
    expect(screen.getByText('Troops #1 ×4')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Active pieces (1)' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Dormant pieces/ })).not.toBeInTheDocument();
  });

  it('says so when the base is empty', () => {
    mockUseGameData.mockReturnValue({ units: [], facilities, unitTypes, refresh, gameState: null });
    renderSection();
    expect(screen.getByText('Nothing')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  // Founder, 2026-12-17: "It should only be one section, list the active pieces first, then
  // deactivated pieces, then resources stored under that".
  it('is ONE section: active pieces, then dormant pieces, then resources', () => {
    renderSection({ resources: [{ resource: 'Steel', amount: 12 }] });
    const headings = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(headings).toEqual(['Storage', 'Active pieces (1)', 'Dormant pieces (3)', 'Resources']);
    expect(within(screen.getByRole('list', { name: 'Resources' })).getByText('12')).toBeInTheDocument();
  });

  it('takes the place of the card’s plain resource list, at the top of the card', () => {
    const report = {
      title: 'Military Base #1', subtitle: 'Yours', status: null, stockLabel: 'Storage',
      facts: [{ label: 'Health', value: '300 / 300' }], stock: [{ resource: 'Steel', amount: 12 }], note: null,
    };
    render(
      <PieceInspector report={report as never} onClose={() => {}}
        storage={<BaseStoredSection baseId={10} paused={false} resources={report.stock} canPlace={() => true} onPlaceOutside={() => {}} />}
      />,
    );
    expect(screen.getAllByRole('heading', { name: 'Storage' })).toHaveLength(1);
    const storage = screen.getByRole('heading', { name: 'Storage' });
    expect(storage.compareDocumentPosition(screen.getByText('300 / 300')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('BaseStoredSection actions', () => {
  it('Activate calls set_unit_active(true), shows the answer and refetches', async () => {
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: 'Activate Tank #1' }));
    expect(rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 1, p_active: true });
    expect(await screen.findByText('done')).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('Deactivate calls set_unit_active(false)', async () => {
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate Battleship #1' }));
    expect(rpc).toHaveBeenCalledWith('set_unit_active', { p_unit_id: 3, p_active: false });
  });

  it('a refusal is shown as an error and nothing is refetched', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'That base is not yours.' } });
    renderSection();
    await userEvent.click(screen.getByRole('button', { name: 'Activate Tank #1' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That base is not yours.');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('Place outside is offered only for an activated, placeable piece and hands it to the board', async () => {
    const { onPlaceOutside } = renderSection({ canPlace: (id) => id === 3 });
    expect(screen.queryByRole('button', { name: 'Place Tank #1 outside the base' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Place Battleship #1 outside the base' }));
    expect(onPlaceOutside).toHaveBeenCalledWith(expect.objectContaining({ global_id: 3 }));
    expect(rpc).not.toHaveBeenCalled();
  });

  it('Combine and Split appear only for an ACTIVATED group', () => {
    mockUseGameData.mockReturnValue({
      units: [
        unit({ global_id: 2, type_id: 1, unit_type: 'Troops', inactive_facility: 10, group_size: 2, health: 20 }),
        unit({ global_id: 4, type_id: 2, unit_type: 'Troops', inactive_facility: 10 }),
        unit({ global_id: 8, type_id: 3, unit_type: 'Troops', inactive_facility: 10, is_active: false }),
      ],
      facilities, unitTypes, refresh, gameState: { interval: 5 },
    });
    renderSection();
    expect(screen.getByRole('button', { name: 'Combine Troops #1 ×2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split Troops #1 ×2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Split Troops #2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Combine Troops #3/ })).not.toBeInTheDocument();
  });

  it('a paused game shows the list but offers no buttons', () => {
    renderSection({ paused: true });
    expect(screen.getByText('Tank #1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Activate|Deactivate|Place/ })).not.toBeInTheDocument();
  });
});

describe('BaseStoredSection accessibility', () => {
  it('has no WCAG 2.1 A/AA violations inside the piece card', async () => {
    const report = { title: 'Military Base #1', subtitle: 'Yours', status: null, facts: [], stock: [], stockLabel: null, note: null };
    const { container } = render(
      <PieceInspector report={report as never} onClose={() => {}}
        storage={<BaseStoredSection baseId={10} paused={false} resources={[{ resource: 'Steel', amount: 12 }]} canPlace={() => true} onPlaceOutside={() => {}} />}
      />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
