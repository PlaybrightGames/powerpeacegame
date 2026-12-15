// Component tests for the host's page (the "interval run-sheet", 2026-12-13). Everything external
// is mocked (useGameData, the supabase client, the router), so no database or auth is touched.
//
// Carried over: pause/resume route to dedicated RPCs, "SUCCESS:"/"NOTICE:" payloads are NOT errors
// (a reported bug) while real failures are, the timer freezes while paused, planet spin, restart
// asks first, and every host tool reaches a HOST-GATED function — never add_piece, add_game_event or
// interval_update. New: one "Make a change" box for every kind of change, the nation window, the
// nations table, and the host-only change log.
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../test/axe';

vi.mock('../GameContext', () => ({
  useGameData: vi.fn(),
  GameProvider: (props: { children?: unknown }) => props.children as never,
  // Declares that the host's feed is on screen; the provider is mocked away, so a no-op suffices.
  useLiveFeed: () => {},
}));

const rpc = vi.fn();
const getUser = vi.fn();
const from = vi.fn();
vi.mock('../supabaseClient', () => ({
  supabase: {
    auth: { getUser: (...a: unknown[]) => getUser(...a) },
    from: (...a: unknown[]) => from(...a),
    rpc: (...a: unknown[]) => rpc(...a),
  },
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

import AdminPanel from './AdminPanel';
import { useGameData } from '../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

/** A thenable, chainable query stand-in. */
function query(resolved: unknown) {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'update', 'eq', 'order', 'limit']) q[m] = vi.fn(() => q);
  q.single = vi.fn(() => Promise.resolve(resolved));
  q.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => Promise.resolve(resolved).then(onF, onR);
  return q;
}

function context(gameStateOverrides: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    gameState: {
      id: 1,
      cycle: 5,
      interval: 12,
      is_active: true,
      queue_action: '',
      next_interval_time: '',
      paused_remaining_ms: null,
      ...gameStateOverrides,
    },
    notifications: [],
    unitTypes: [{ unit_type: 'Truck' }],
    facilityTypes: [
      { facility_type: 'Factory' },
      { facility_type: 'Gold Mine', is_purchasable: false, is_available: true },
      { facility_type: 'Asteroid Miner', is_available: false },
    ],
    adminFeed: [],
    adminFeedHasMore: false,
    feedLoadingMore: false,
    loadMoreFeed: vi.fn(),
    planets: [
      { planet_id: 'p0', slot: 0, name: 'Planet 0', asset_ref: null, is_frontier: false, spin_direction: 'clockwise' },
      // A row read before the column existed — must still render, as the default direction.
      { planet_id: 'p3', slot: 3, name: 'Moon', asset_ref: null, is_frontier: true },
    ],
    refresh: vi.fn(),
    ...extra,
  };
}

const NATIONS = [
  { id: 'A', is_active: true, piece_color: null, treasury: 1000, interval_income: 50, points: 12, players: 2 },
  { id: 'B', is_active: false, piece_color: null, treasury: 200, interval_income: 0, points: 0, players: 0 },
  { id: 'C', is_active: true, piece_color: '#53bbfe', treasury: 300, interval_income: 10, points: 4, players: 1 },
];

const PIECES = [
  { kind: 'facility', global_id: 41, piece_type: 'Factory', type_id: 3, custom_name: null, health: 5, max_health: null, planet_id: 'p0', resources: { steel: 40, food: 0 } },
  { kind: 'unit', global_id: 77, piece_type: 'Truck', type_id: 9, custom_name: 'Old Betsy', health: 4, max_health: 10, planet_id: null, resources: null },
];

const LOG = [
  { id: 2, created_at: new Date().toISOString(), nation_id: 'C', kind: 'treasury', subject: null, resource: null, delta: -200, result: 1340, detail: null, reason: 'fine for the dispute' },
];

/** RPCs answered by name; anything else is a plain SUCCESS. */
function answer(overrides: Record<string, unknown> = {}) {
  rpc.mockImplementation(async (fn: string) => {
    if (fn in overrides) return overrides[fn];
    if (fn === 'admin_nation_overview') return { data: NATIONS, error: null };
    if (fn === 'admin_list_pieces') return { data: PIECES, error: null };
    if (fn === 'admin_change_resource') return { data: 25, error: null };
    if (fn === 'admin_change_health') return { data: 7, error: null };
    if (fn === 'admin_change_treasury') return { data: 950, error: null };
    return { data: 'SUCCESS', error: null };
  });
}

function setup() {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
  from.mockImplementation((table: string) =>
    query(
      table === 'profiles'
        ? { data: { role: 'Admin' } }
        : table === 'host_changes'
          ? { data: LOG, error: null }
          : { data: null, error: null },
    ),
  );
  answer();
  mockUseGameData.mockReturnValue(context());
}

const makeChange = () => screen.getByRole('region', { name: 'Make a change' });
async function ready() {
  await screen.findByRole('region', { name: 'Make a change' });
  // The nations list has loaded once a nation shows in the table.
  await screen.findByRole('button', { name: /Nation A/ });
}

describe('AdminPanel — access and the clock', () => {
  beforeEach(setup);

  it('denies access when the profile role is not Admin', async () => {
    from.mockImplementation((table: string) => query(table === 'profiles' ? { data: { role: 'Player' } } : { data: null }));
    render(<AdminPanel />);
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
  });

  it('opens on Game, with the pause button first, then the clock tiles', async () => {
    render(<AdminPanel />);
    await ready();
    expect(screen.getByRole('button', { name: 'Game' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('#12')).toBeInTheDocument();
    const run = screen.getByRole('button', { name: 'Pause game' });
    expect(screen.getByRole('button', { name: 'Advance interval' })).toBeInTheDocument();
    // Before the clock tiles in the page order, so it is the first thing the host finds.
    expect(run.compareDocumentPosition(screen.getByText('#12')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('labels the button by its action — Pause game (green) while playing, Resume game (red) while paused', async () => {
    const { unmount } = render(<AdminPanel />);
    expect(await screen.findByRole('button', { name: 'Pause game' })).toHaveClass('ap-run-on');
    unmount();
    mockUseGameData.mockReturnValue(context({ is_active: false, paused_remaining_ms: 204000 }));
    render(<AdminPanel />);
    expect(await screen.findByRole('button', { name: 'Resume game' })).toHaveClass('ap-run-off');
  });

  it('routes Pause to pause_game() and Resume to resume_game()', async () => {
    const { unmount } = render(<AdminPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause game' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('pause_game'));
    unmount();
    mockUseGameData.mockReturnValue(context({ is_active: false, paused_remaining_ms: 204000 }));
    render(<AdminPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume game' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('resume_game'));
  });

  it('shows NO message when pausing works — not as an error (the reported bug), and not as a success', async () => {
    answer({ pause_game: { data: 'SUCCESS: Game Paused', error: null } });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause game' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('pause_game'));
    expect(screen.queryByText(/Game Paused|Paused\./)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('still shows a refused pause as an error', async () => {
    answer({ pause_game: { data: 'CRITICAL ERROR: Only the host can pause the game.', error: null } });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause game' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only the host can pause the game.');
  });

  it('advances through admin_advance_interval, and a NOTICE is not an error', async () => {
    answer({ admin_advance_interval: { data: 'NOTICE: Game is currently paused.', error: null } });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Advance interval' }));
    // Never the raw interval_update(): anyone with the publishable key could loop it.
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_advance_interval'));
    expect(rpc).not.toHaveBeenCalledWith('interval_update');
    expect(await screen.findByText('Game is currently paused.')).toBeInTheDocument();
    expect(screen.queryByText('Error:')).not.toBeInTheDocument();
  });

  it('DOES surface a "CRITICAL ERROR: ..." payload as an error', async () => {
    answer({ admin_advance_interval: { data: 'CRITICAL ERROR: game_state empty.', error: null } });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Advance interval' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('CRITICAL ERROR: game_state empty.');
  });

  it('freezes the timer on paused_remaining_ms while paused', async () => {
    mockUseGameData.mockReturnValue(context({ is_active: false, paused_remaining_ms: 3 * 60 * 1000 + 24 * 1000 }));
    render(<AdminPanel />);
    await screen.findByRole('button', { name: 'Resume game' });
    expect(screen.getByText('03:24')).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<AdminPanel />);
    await ready();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('AdminPanel — Make a change', () => {
  beforeEach(setup);

  it('changes a treasury by an amount, previewing the result first, and records it in the log', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    // Every kind is listed (a plain list of choices, not pill buttons), Treasury first.
    expect(within(box).getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'Treasury',
      'Points',
      'Piece storage',
      'Piece health',
      'Add pieces',
      'Remove a piece',
    ]);
    expect(within(box).getByRole('radio', { name: 'Treasury' })).toBeChecked();
    expect((within(box).getByLabelText('Nation') as HTMLSelectElement).value).toBe('A');
    fireEvent.change(within(box).getByLabelText('Change by'), { target: { value: '-50' } });
    expect(within(box).getByText(/Treasury 1,000 −50 →/)).toHaveTextContent('Treasury 1,000 −50 → 950');
    fireEvent.change(within(box).getByLabelText('Reason (optional)'), { target: { value: 'fine' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_change_treasury', { p_nation_id: 'A', p_delta: -50, p_reason: 'fine' }),
    );
    // The log is re-read after the change.
    await waitFor(() => expect(from.mock.calls.filter(([t]) => t === 'host_changes').length).toBeGreaterThan(1));
  });

  it('changes points through admin_change_points (never add_game_event), and needs a reason', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Points' }));
    fireEvent.change(within(box).getByLabelText('Nation'), { target: { value: 'C' } });
    fireEvent.change(within(box).getByLabelText('Change by'), { target: { value: '5' } });
    const apply = within(box).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    fireEvent.change(within(box).getByLabelText('Reason (shown in their feed)'), { target: { value: 'oil crisis' } });
    fireEvent.click(apply);
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_change_points', { p_nation_id: 'C', p_delta: 5, p_reason: 'oil crisis' }),
    );
    expect(rpc).not.toHaveBeenCalledWith('add_game_event', expect.anything());
    expect(rpc).not.toHaveBeenCalledWith('admin_add_game_event', expect.anything());
  });

  it('changes a piece\'s storage, picked from a list', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Piece storage' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_list_pieces', { p_nation_id: 'A' }));
    // Storage only offers pieces that hold resources.
    await waitFor(() => expect((within(box).getByLabelText('Piece') as HTMLSelectElement).value).toBe('facility:41'));
    expect(within(box).queryByRole('option', { name: /Truck/ })).not.toBeInTheDocument();
    expect((within(box).getByLabelText('Resource') as HTMLSelectElement).value).toBe('steel');
    fireEvent.change(within(box).getByLabelText('Change by'), { target: { value: '-15' } });
    expect(within(box).getByText(/Steel 40 −15 →/)).toHaveTextContent('Steel 40 −15 → 25');
    fireEvent.click(within(box).getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_change_resource', { p_kind: 'facility', p_global_id: 41, p_resource: 'steel', p_delta: -15 }),
    );
  });

  it('will not apply a change that takes a resource below zero', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Piece storage' }));
    await waitFor(() => expect((within(box).getByLabelText('Resource') as HTMLSelectElement).value).toBe('steel'));
    fireEvent.change(within(box).getByLabelText('Change by'), { target: { value: '-41' } });
    expect(within(box).getByText('A resource cannot go below 0.')).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('changes a unit\'s health', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Piece health' }));
    await waitFor(() => expect(within(box).getByRole('option', { name: /Truck #9/ })).toBeInTheDocument());
    fireEvent.change(within(box).getByLabelText('Piece'), { target: { value: 'unit:77' } });
    fireEvent.change(within(box).getByLabelText('Change by'), { target: { value: '+3' } });
    expect(within(box).getByText(/Health 4 \+3 →/)).toHaveTextContent('Health 4 +3 → 7 of 10');
    fireEvent.click(within(box).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_change_health', { p_kind: 'unit', p_global_id: 77, p_delta: 3 }));
  });

  it('adds pieces through admin_add_pieces, never add_piece', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    fireEvent.change(within(box).getByLabelText('Piece type'), { target: { value: 'Truck' } });
    fireEvent.change(within(box).getByLabelText('How many'), { target: { value: '2' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_add_pieces', { p_piece_type: 'Truck', p_nation_id: 'A', p_count: 2 }),
    );
    expect(rpc).not.toHaveBeenCalledWith('add_piece', expect.anything());
  });

  it('offers mines but not the facilities tabled for this game', async () => {
    // Founder, 2026-12-15: the host must be able to place mines (not for sale, but in the game),
    // and the Asteroid Miner is tabled for this playtest.
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    const picker = within(box).getByLabelText('Piece type');
    const options = within(picker).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('Gold Mine');
    expect(options).not.toContain('Asteroid Miner');
  });

  it('asks before removing a piece, then removes it by its id', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Remove a piece' }));
    await waitFor(() => expect((within(box).getByLabelText('Piece') as HTMLSelectElement).value).toBe('facility:41'));
    fireEvent.click(within(box).getByRole('button', { name: 'Remove…' }));
    expect(rpc).not.toHaveBeenCalledWith('admin_remove_piece', expect.anything());
    fireEvent.click(within(box).getByRole('button', { name: 'Yes, remove Factory #3' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_remove_piece', { p_kind: 'facility', p_global_id: 41 }));
    expect(rpc).not.toHaveBeenCalledWith('delete_piece', expect.anything());
  });
});

describe('AdminPanel — run-sheet', () => {
  beforeEach(setup);

  it('lists alerts and dismisses one in the real (lowercase) notifications table', async () => {
    mockUseGameData.mockReturnValue(
      context({}, { notifications: [{ id: 5, is_resolved: false, is_admin: true, header: 'Dispute', body: 'B disputes an attack', created_at: '2026-12-13T00:00:00Z' }] }),
    );
    render(<AdminPanel />);
    await ready();
    expect(screen.getByText('Alerts · 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(from).toHaveBeenCalledWith('notifications'));
    expect(from).not.toHaveBeenCalledWith('Notifications');
  });

  it('says "Nothing has changed." when the host has changed nothing this interval', async () => {
    from.mockImplementation((table: string) =>
      query(table === 'profiles' ? { data: { role: 'Admin' } } : { data: table === 'host_changes' ? [] : null, error: null }),
    );
    render(<AdminPanel />);
    await ready();
    expect(await screen.findByText('Nothing has changed.')).toBeInTheDocument();
  });

  it('says the database update is missing, instead of loading forever, when the log table is not there', async () => {
    from.mockImplementation((table: string) =>
      query(
        table === 'profiles'
          ? { data: { role: 'Admin' } }
          : table === 'host_changes'
            ? { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.host_changes' in the schema cache" } }
            : { data: null, error: null },
      ),
    );
    render(<AdminPanel />);
    await ready();
    expect(await screen.findByText(/needs the latest database update/)).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('shows this interval\'s changes from the host-only log', async () => {
    render(<AdminPanel />);
    await ready();
    expect(await screen.findByText('Nation C treasury −200 → $1,340')).toBeInTheDocument();
    expect(screen.getByText(/Reason: “fine for the dispute”/)).toBeInTheDocument();
  });
});

describe('AdminPanel — nations', () => {
  beforeEach(setup);

  it('lists playing nations first, each group alphabetical, with no switch in the table', async () => {
    // Returned out of order on purpose: the table sorts, it does not trust the server's order.
    answer({ admin_nation_overview: { data: [NATIONS[2], NATIONS[1], NATIONS[0]], error: null } });
    render(<AdminPanel />);
    await ready();
    const table = screen.getByRole('table');
    expect(within(table).getByText('2 of 3 playing. Click a nation for everything about it.')).toBeInTheDocument();
    expect(within(table).getAllByRole('button').map((b) => b.textContent)).toEqual(['Nation A', 'Nation C', 'Nation B']);
    expect(within(table).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('opens the nation from anywhere on its row, and switches it on in the window', async () => {
    render(<AdminPanel />);
    await ready();
    fireEvent.click(within(screen.getByRole('table')).getByText('$200')); // Nation B's treasury cell
    const dialog = await screen.findByRole('dialog', { name: 'Nation B' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Nation B playing' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_set_nation', { p_nation_id: 'B', p_is_active: true, p_piece_color: null }),
    );
  });

  it('warns when nobody is playing, because players then see an empty leaderboard', async () => {
    answer({ admin_nation_overview: { data: NATIONS.map((n) => ({ ...n, is_active: false })), error: null } });
    render(<AdminPanel />);
    expect(await screen.findByText(/No nation is playing yet/)).toBeInTheDocument();
  });

  it('opens a nation\'s window with its money, pieces and color', async () => {
    render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Nation A/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation A' });
    fireEvent.change(within(dialog).getByLabelText('Change treasury by'), { target: { value: '+500' } });
    expect(within(dialog).getByText(/1,000 \+500 →/)).toHaveTextContent('1,000 +500 → 1,500');
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Apply' })[0]);
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_change_treasury', { p_nation_id: 'A', p_delta: 500, p_reason: '' }),
    );

    fireEvent.click(within(dialog).getByRole('tab', { name: 'Color' }));
    // No "greyed-out" sentence any more: a taken color is crossed out instead.
    expect(within(dialog).queryByText(/Greyed-out/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole('radio', { name: 'Blue, used by Nation C' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Deep Rose' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_set_nation', { p_nation_id: 'A', p_is_active: true, p_piece_color: '#f1498d' }),
    );
  });

  it('lists the nation\'s pieces one per line, and opens one to change it', async () => {
    render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Nation A/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation A' });
    fireEvent.click(await within(dialog).findByRole('tab', { name: 'Pieces (2)' }));
    const row = within(dialog).getByRole('button', { name: /Truck #9/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(row);
    const editor = within(dialog).getByRole('region', { name: 'Truck #9' });
    fireEvent.change(within(editor).getByLabelText('Change health by'), { target: { value: '-2' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_change_health', { p_kind: 'unit', p_global_id: 77, p_delta: -2 }));
  });

  it('closes the window on Escape', async () => {
    render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Nation C/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation C' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('has no WCAG A/AA accessibility violations with a nation window open', async () => {
    const { container } = render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Nation C/ }));
    await screen.findByRole('dialog', { name: 'Nation C' });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the cross-nation feed in its own tab', async () => {
    mockUseGameData.mockReturnValue(
      context({}, { adminFeed: [{ id: 1, body: 'Nation C built a Factory', interval: 3, cycle: 1, point_value: 2, created_at: '2026-12-13T00:00:00Z' }] }),
    );
    render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: 'Game feed' }));
    expect(screen.getByText('Nation C built a Factory')).toBeInTheDocument();
  });
});

describe('AdminPanel — Game settings', () => {
  beforeEach(setup);

  async function openSettings() {
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
  }

  it('shows each planet\'s spin direction, defaulting a row that predates the column', async () => {
    render(<AdminPanel />);
    await openSettings();
    expect((screen.getByLabelText('Planet 0 spin direction') as HTMLSelectElement).value).toBe('clockwise');
    expect((screen.getByLabelText('Moon spin direction') as HTMLSelectElement).value).toBe('counterclockwise');
  });

  it('routes a spin change to the host-only set_planet_spin_direction() RPC', async () => {
    render(<AdminPanel />);
    await openSettings();
    fireEvent.change(screen.getByLabelText('Moon spin direction'), { target: { value: 'clockwise' } });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('set_planet_spin_direction', { p_planet_id: 'p3', p_direction: 'clockwise' }),
    );
  });

  it('surfaces a refused spin change as an error', async () => {
    answer({ set_planet_spin_direction: { data: 'CRITICAL ERROR: Only the host can change which way a planet spins.', error: null } });
    render(<AdminPanel />);
    await openSettings();
    fireEvent.change(screen.getByLabelText('Planet 0 spin direction'), { target: { value: 'counterclockwise' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Only the host can change which way a planet spins/);
  });

  it('asks before restarting, and restarts only on the second click', async () => {
    render(<AdminPanel />);
    await openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Restart game…' }));
    expect(rpc).not.toHaveBeenCalledWith('admin_advance_interval');
    fireEvent.click(screen.getByRole('button', { name: 'Yes, restart' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_advance_interval'));
    expect(from).toHaveBeenCalledWith('game_state');
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<AdminPanel />);
    await openSettings();
    expect(await axe(container)).toHaveNoViolations();
  });
});
