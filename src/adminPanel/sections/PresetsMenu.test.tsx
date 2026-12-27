// The host's Presets card (founder, 2026-12-26): save the starting setup under a name, list the saved
// ones dated and described, and load / rename / delete them. Loading replaces every piece, so it only
// runs after the host types LOAD.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../../test/axe';

const rpc = vi.fn();
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { PresetsMenu } from './PresetsMenu';

const standard = {
  id: 7,
  name: 'Standard 12',
  note: 'Acra start',
  saved_at: '2026-12-27T12:00:00Z',
  saved_by: 'host',
  summary: { nations_playing: 12, settlements: 57, facilities: 330, units: 662, painted_cells: 3100 },
};

let listed: unknown[];
beforeEach(() => {
  listed = [standard];
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string) => {
    if (fn === 'admin_list_presets') return { data: listed, error: null };
    if (fn === 'admin_save_preset') return { data: { id: 8, name: 'Duel' }, error: null };
    if (fn === 'admin_load_preset') return { data: { name: 'Standard 12' }, error: null };
    if (fn === 'admin_rename_preset') return { data: 'SUCCESS: Saved "Standard twelve".', error: null };
    if (fn === 'admin_delete_preset') return { data: 'SUCCESS: Deleted the preset "Standard 12".', error: null };
    return { data: null, error: null };
  });
});

const setup = () => {
  const refresh = vi.fn();
  const report = vi.fn();
  const utils = render(<PresetsMenu refresh={refresh} report={report} />);
  return { ...utils, refresh, report, user: userEvent.setup() };
};

describe('PresetsMenu', () => {
  it('lists each preset with its date, who saved it, what it holds and its note', async () => {
    setup();
    const item = (await screen.findByText('Standard 12')).closest('li')!;
    expect(within(item).getByText(/^Saved .*2026.* by host$/)).toBeInTheDocument();
    expect(within(item).getByText('12 nations playing · 57 settlements · 330 facilities · 662 units · 3,100 painted cells')).toBeInTheDocument();
    expect(within(item).getByText('Acra start')).toBeInTheDocument();
  });

  it('saves the game under a tidied name, and refuses a name already used', async () => {
    const { user, report } = setup();
    await screen.findByText('Standard 12');
    await user.type(screen.getByLabelText('Preset name'), 'standard 12');
    await user.click(screen.getByRole('button', { name: 'Save game as a preset' }));
    expect(screen.getByText('A preset called "standard 12" already exists. Pick another name.')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith('admin_save_preset', expect.anything());

    await user.clear(screen.getByLabelText('Preset name'));
    await user.type(screen.getByLabelText('Preset name'), '  Duel   map ');
    await user.click(screen.getByRole('button', { name: 'Save game as a preset' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_save_preset', { p_name: 'Duel map', p_note: null }));
    expect(report).toHaveBeenCalledWith({ tone: 'success', message: 'Saved the game as the preset "Duel".' });
  });

  it('loads only after the host types LOAD, then refreshes the game', async () => {
    const { user, refresh, report } = setup();
    await user.click(await screen.findByRole('button', { name: 'Load Standard 12' }));
    await user.click(screen.getByRole('button', { name: 'Load "Standard 12"' }));
    expect(screen.getByText('Type LOAD to confirm.')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith('admin_load_preset', expect.anything());

    await user.type(screen.getByLabelText('Type LOAD to confirm'), 'LOAD');
    await user.click(screen.getByRole('button', { name: 'Load "Standard 12"' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_load_preset', { p_id: 7 }));
    expect(refresh).toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith({ tone: 'success', message: 'Loaded the preset "Standard 12". The game is paused.' });
  });

  it('renames and deletes', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Rename Standard 12' }));
    const nameBox = screen.getByLabelText('Name');
    await user.clear(nameBox);
    await user.type(nameBox, 'Standard twelve');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_rename_preset', { p_id: 7, p_name: 'Standard twelve', p_note: 'Acra start' }),
    );

    await user.click(await screen.findByRole('button', { name: 'Delete Standard 12' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_delete_preset', { p_id: 7 }));
  });

  it('says so when nothing is saved yet', async () => {
    listed = [];
    setup();
    expect(await screen.findByText('No presets saved yet.')).toBeInTheDocument();
  });

  it('has no accessibility violations, including with the load step open', async () => {
    const { container, user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Load Standard 12' }));
    expect(await axe(container)).toHaveNoViolations();
  });
});
