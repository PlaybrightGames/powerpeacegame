// "Combine…" and "Split…" for a group of Troops stored in a Military Base (founder, 2026-12-16 —
// R2-7: "Troops should be able to combine into a larger troups that can move as one and attack as
// one … Up to four pieces would be a good limit."). `combine_units` / `split_group` decide; their
// sentence is shown word for word.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../supabaseClient', () => ({
  supabase: { rpc: vi.fn().mockResolvedValue({ data: 'SUCCESS: done', error: null }) },
}));

import { GroupDialog } from './GroupDialog';
import { supabase } from '../../supabaseClient';
import type { Unit } from '../../types';
const rpc = supabase.rpc as unknown as Mock;

function troops(over: Record<string, unknown> = {}) {
  return {
    global_id: 1, type_id: 1, unit_type: 'Troops', health: 15, nation_id: 'A', group_size: 1,
    is_active: false, inactive_facility: 10, hosting: null, host_unit: null, host_facility: null,
    planet_id: null, q: null, r: null, route: null, custom_name: null,
    ...over,
  } as unknown as Unit;
}

const group = troops({ global_id: 1, type_id: 1, group_size: 3, health: 45 });
const single = troops({ global_id: 2, type_id: 2 });
const pair = troops({ global_id: 3, type_id: 3, group_size: 2, health: 30 });
const fourth = troops({ global_id: 4, type_id: 4 });
const elsewhere = troops({ global_id: 5, type_id: 5, inactive_facility: 11 });
const tank = troops({ global_id: 6, type_id: 1, unit_type: 'Tank' });
const units = [group, single, pair, fourth, elsewhere, tank];

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: 'SUCCESS: done', error: null });
});

describe('GroupDialog — combine in a base', () => {
  // Everything stored is dormant and still combines (founder, 2026-12-25).
  it('lists the units of the same type in the same base with room, the first picked', () => {
    render(<GroupDialog mode="combine" unit={single} units={units} typeMaxHealth={15} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Combine Troops #2' })).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual([
      'Troops #1 ×3 — together ×4',
      'Troops #3 ×2 — together ×3',
      'Troops #4 — together ×2',
    ]);
    expect(radios[0]).toBeChecked();
  });

  it('combines through combine_units, the unit whose row it is keeping its number', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    const onClose = vi.fn();
    render(<GroupDialog mode="combine" unit={single} units={units} typeMaxHealth={15} onClose={onClose} onDone={onDone} />);
    await user.click(screen.getByRole('radio', { name: /Troops #3 ×2/ }));
    await user.click(screen.getByRole('button', { name: 'Combine' }));
    expect(rpc).toHaveBeenCalledWith('combine_units', { p_unit_id: 2, p_other_id: 3 });
    expect(onDone).toHaveBeenCalledWith({ tone: 'success', message: 'done' });
    expect(onClose).toHaveBeenCalled();
  });

  it('says so when nothing can join it, with Combine disabled', () => {
    render(<GroupDialog mode="combine" unit={group} units={[group, pair]} typeMaxHealth={15} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByText(/No other Troops of yours is stored in this base with room to join it/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Combine' })).toBeDisabled();
  });

  it('shows the server’s refusal word for word and stays open', async () => {
    const user = userEvent.setup();
    rpc.mockResolvedValue({ data: null, error: { message: 'Troops #3 ×2 is offered in contract #7, which is still waiting for an answer.' } });
    const onClose = vi.fn();
    render(<GroupDialog mode="combine" unit={single} units={units} typeMaxHealth={15} onClose={onClose} onDone={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Combine' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Troops #3 ×2 is offered in contract #7, which is still waiting for an answer.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('has no WCAG A/AA violations', async () => {
    const { container } = render(<GroupDialog mode="combine" unit={single} units={units} typeMaxHealth={15} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('GroupDialog — split in a base', () => {
  it('asks how many come off, and calls split_group with no cell', async () => {
    const user = userEvent.setup();
    render(<GroupDialog mode="split" unit={group} units={units} typeMaxHealth={15} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Split Troops #1 ×3' })).toBeInTheDocument();
    const select = screen.getByLabelText('How many split off');
    expect(Array.from((select as HTMLSelectElement).options).map((o) => o.value)).toEqual(['1', '2']);
    await user.selectOptions(select, '2');
    await user.click(screen.getByRole('button', { name: 'Split off 2' }));
    expect(rpc).toHaveBeenCalledWith('split_group', { p_unit_id: 1, p_count: 2 });
  });

  it('offers only the counts that leave the group some health', () => {
    const hurt = troops({ global_id: 1, type_id: 1, group_size: 3, health: 20 });
    render(<GroupDialog mode="split" unit={hurt} units={[hurt]} typeMaxHealth={15} onClose={vi.fn()} onDone={vi.fn()} />);
    const select = screen.getByLabelText('How many split off') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['1']);
  });

  it('says why when its wounds are too deep to split any off', () => {
    const wounded = troops({ global_id: 1, type_id: 1, group_size: 2, health: 15 });
    render(<GroupDialog mode="split" unit={wounded} units={[wounded]} typeMaxHealth={15} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByText(/wounds are too deep/)).toBeInTheDocument();
    expect(screen.queryByLabelText('How many split off')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split off 1' })).toBeDisabled();
  });

  // Founder, 2026-12-16 (R3-1): "they can only split once per interval".
  it('says a group that already split this interval must wait, with Split disabled; next interval it may', async () => {
    const marked = troops({ global_id: 1, type_id: 1, group_size: 3, health: 45, last_split_interval: 5000 });
    const { container, unmount } = render(
      <GroupDialog mode="split" unit={marked} units={[marked]} typeMaxHealth={15} currentInterval={5000} onClose={vi.fn()} onDone={vi.fn()} />,
    );
    expect(screen.getByText('This group already split this interval. It can split again next interval.')).toBeInTheDocument();
    expect(screen.queryByLabelText('How many split off')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split off 1' })).toBeDisabled();
    expect(await axe(container)).toHaveNoViolations();
    unmount();
    render(<GroupDialog mode="split" unit={marked} units={[marked]} typeMaxHealth={15} currentInterval={5001} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByLabelText('How many split off')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split off 1' })).toBeEnabled();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<GroupDialog mode="split" unit={group} units={units} typeMaxHealth={15} onClose={onClose} onDone={vi.fn()} />);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('has no WCAG A/AA violations', async () => {
    const { container } = render(<GroupDialog mode="split" unit={group} units={units} typeMaxHealth={15} onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
