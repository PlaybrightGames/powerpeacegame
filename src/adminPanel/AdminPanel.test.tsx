// Component tests for the host's page (the "interval run-sheet", 2026-12-13). Everything external
// is mocked (useGameData, the supabase client, the router), so no database or auth is touched.
//
// Carried over: pause/resume route to dedicated RPCs, "SUCCESS:"/"NOTICE:" payloads are NOT errors
// (a reported bug) while real failures are, the timer freezes while paused, planet spin, restart
// asks first, and every host tool reaches a HOST-GATED function — never add_piece, add_game_event or
// interval_update. New: one "Make a change" box for every kind of change, the nation window, the
// nations table, and the host-only change log. Military rules (2026-12-15): Add pieces also hands
// out pre-attached combinations from the art pack's manifest, through admin_add_combo; and the
// disputed attacks are listed (founder Q2: damage lands at once, the victim may dispute it), each
// opening the nation hit on the piece hit.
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
    unitTypes: [
      { unit_type: 'Truck', class: 'Trade' },
      { unit_type: 'Battleship', class: 'Navy' },
      { unit_type: 'Convoy', class: 'Army' },
      { unit_type: 'Cruise Missile', class: 'Projectile' },
      { unit_type: 'Defense Radar', class: 'Projectile' },
      // Tabled for this game (default D10): never offered, alone or in a combination.
      { unit_type: 'Nuclear Warhead', class: 'Projectile', is_available: false },
    ],
    facilityTypes: [
      { facility_type: 'Factory' },
      { facility_type: 'Gold Mine', is_purchasable: false, is_available: true },
      { facility_type: 'Asteroid Miner', is_available: false },
      { facility_type: 'Military Base', is_available: true },
    ],
    hostingCompat: [
      { rider_type: 'Cruise Missile', host_type: 'Battleship', relationship: 'attachment', max_count: 2, exclusive_group: 'missile' },
      { rider_type: 'Cruise Missile', host_type: 'Convoy', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' },
      { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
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

/** A Military Base on the board, and one not placed yet — where a combination may be stored. */
const PIECES_WITH_BASES = [
  ...PIECES,
  { kind: 'facility', global_id: 52, piece_type: 'Military Base', type_id: 2, custom_name: 'North', health: 300, max_health: null, planet_id: 'p0', resources: {} },
  { kind: 'facility', global_id: 53, piece_type: 'Military Base', type_id: 3, custom_name: null, health: 300, max_health: null, planet_id: null, resources: {} },
];

/** The art pack's manifest, as `public/packs/base/manifest.json` declares combinations. */
const MANIFEST = {
  pack_id: 'base',
  loadouts: [
    { key: 'Battleship + 2 Cruise Missiles', asset_ref: 'pieces/a', display_name: 'Battleship + 2 Cruise Missiles', host: 'Battleship', riders: [{ type: 'Cruise Missile', count: 2 }] },
    { key: 'Military Base + Defense Radar', asset_ref: 'pieces/b', display_name: 'Military Base + Defense Radar', host: 'Military Base', riders: [{ type: 'Defense Radar', count: 1 }] },
    // Refused by hosting_compat (a Convoy carries at most 1 Cruise Missile): never offered.
    { key: 'Convoy + 2 Cruise Missiles', asset_ref: 'pieces/c', display_name: 'Convoy + 2 Cruise Missiles', host: 'Convoy', riders: [{ type: 'Cruise Missile', count: 2 }] },
  ],
};
const fetchManifest = vi.fn();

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
  fetchManifest.mockResolvedValue({ ok: true, json: async () => MANIFEST });
  vi.stubGlobal('fetch', fetchManifest);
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
    // Opening Add pieces reads the art pack's combinations too; let that settle first.
    await within(box).findByRole('group', { name: 'Pre-attached combinations' });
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

  it('never offers a tabled unit type (Nuclear Warhead) to add', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    await within(box).findByRole('group', { name: 'Pre-attached combinations' });
    const options = within(within(box).getByLabelText('Piece type')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('Battleship');
    expect(options).not.toContain('Nuclear Warhead');
  });
});

describe('AdminPanel — pre-attached combinations (rule 1)', () => {
  beforeEach(setup);

  /** Open Add pieces and pick a combination by the name the host reads. */
  async function pickCombo(name: string) {
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    const option = (await within(box).findByRole('option', { name })) as HTMLOptionElement;
    fireEvent.change(within(box).getByLabelText('Piece type'), { target: { value: option.value } });
    return box;
  }

  it('lists the manifest\'s combinations by display name, only those the rules allow, and only when asked', async () => {
    render(<AdminPanel />);
    await ready();
    // The manifest is read when the host opens Add pieces, not on every load of the page.
    expect(fetchManifest).not.toHaveBeenCalled();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    const group = await within(box).findByRole('group', { name: 'Pre-attached combinations' });
    expect(within(group).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Battleship + 2 Cruise Missiles',
      'Military Base + Defense Radar',
    ]);
    // Under the app's base path, like every other pack file (the live site is not at the root).
    expect(fetchManifest).toHaveBeenCalledWith(`${import.meta.env.BASE_URL}packs/base/manifest.json`, { cache: 'no-cache' });
  });

  it('adds a combination through admin_add_combo — host and riders — unplaced by default', async () => {
    render(<AdminPanel />);
    await ready();
    const box = await pickCombo('Battleship + 2 Cruise Missiles');
    // One combination per Add: no count, but a choice of where it goes.
    expect(within(box).queryByLabelText('How many')).not.toBeInTheDocument();
    expect((within(box).getByLabelText('Where it goes') as HTMLSelectElement).value).toBe('');
    expect(
      within(box).getByText('Adds 1 × Battleship with 2 × Cruise Missile attached to Nation A. It is not on the board until placed.'),
    ).toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_add_combo', {
        p_nation_id: 'A',
        p_host_type: 'Battleship',
        p_riders: [{ type: 'Cruise Missile', count: 2 }],
        p_base_id: null,
      }),
    );
    expect(await screen.findByText('Gave Nation A Battleship + 2 Cruise Missiles. It is not on the board until placed.')).toBeInTheDocument();
    // Never the internal builder, and never as separate pieces.
    expect(rpc).not.toHaveBeenCalledWith('add_piece', expect.anything());
    expect(rpc).not.toHaveBeenCalledWith('admin_add_pieces', expect.anything());
  });

  it('can store a unit-hosted combination dormant in one of the nation\'s Military Bases', async () => {
    answer({ admin_list_pieces: { data: PIECES_WITH_BASES, error: null } });
    render(<AdminPanel />);
    await ready();
    const box = await pickCombo('Battleship + 2 Cruise Missiles');
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_list_pieces', { p_nation_id: 'A' }));
    const where = within(box).getByLabelText('Where it goes');
    expect(await within(where).findByRole('option', { name: 'Stored in Military Base #2 “North”' })).toBeInTheDocument();
    // A base not on the board yet is offered, and says so.
    expect(within(where).getByRole('option', { name: 'Stored in Military Base #3 (not placed)' })).toBeInTheDocument();
    fireEvent.change(where, { target: { value: '52' } });
    expect(
      within(box).getByText('Adds 1 × Battleship with 2 × Cruise Missile attached to Nation A, stored dormant in Military Base #2. It is not on the board.'),
    ).toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_add_combo', {
        p_nation_id: 'A',
        p_host_type: 'Battleship',
        p_riders: [{ type: 'Cruise Missile', count: 2 }],
        p_base_id: 52,
      }),
    );
    expect(await screen.findByText('Gave Nation A Battleship + 2 Cruise Missiles, stored dormant in Military Base #2.')).toBeInTheDocument();
  });

  it('forgets the picked base when the nation changes — a base belongs to one nation', async () => {
    answer({ admin_list_pieces: { data: PIECES_WITH_BASES, error: null } });
    render(<AdminPanel />);
    await ready();
    const box = await pickCombo('Battleship + 2 Cruise Missiles');
    const where = within(box).getByLabelText('Where it goes');
    await within(where).findByRole('option', { name: 'Stored in Military Base #2 “North”' });
    fireEvent.change(where, { target: { value: '52' } });
    fireEvent.change(within(box).getByLabelText('Nation'), { target: { value: 'C' } });
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_list_pieces', { p_nation_id: 'C' }));
    expect((within(box).getByLabelText('Where it goes') as HTMLSelectElement).value).toBe('');
  });

  it('says when the nation has no Military Base to store it in', async () => {
    render(<AdminPanel />);
    await ready();
    const box = await pickCombo('Battleship + 2 Cruise Missiles');
    const where = within(box).getByLabelText('Where it goes');
    expect(await within(where).findByRole('option', { name: 'No Military Base yet' })).toBeDisabled();
  });

  it('offers no base for a facility-hosted combination (a radar on a Military Base)', async () => {
    render(<AdminPanel />);
    await ready();
    const box = await pickCombo('Military Base + Defense Radar');
    expect(within(box).queryByLabelText('Where it goes')).not.toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_add_combo', {
        p_nation_id: 'A',
        p_host_type: 'Military Base',
        p_riders: [{ type: 'Defense Radar', count: 1 }],
        p_base_id: null,
      }),
    );
  });

  it('shows the server\'s refusal word for word', async () => {
    answer({ admin_add_combo: { data: null, error: { message: 'Nation A cannot hold more than 2 Cruise Missile on one Battleship.' } } });
    render(<AdminPanel />);
    await ready();
    const box = await pickCombo('Battleship + 2 Cruise Missiles');
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nation A cannot hold more than 2 Cruise Missile on one Battleship.');
  });

  it('still adds single pieces when the combinations cannot be loaded, and says why they are missing', async () => {
    fetchManifest.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    expect(await within(box).findByText(/The pre-attached combinations could not be loaded\./)).toBeInTheDocument();
    expect(within(box).queryByRole('group', { name: 'Pre-attached combinations' })).not.toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_add_pieces', { p_piece_type: 'Truck', p_nation_id: 'A', p_count: 1 }),
    );
  });

  it('has no WCAG A/AA accessibility violations with a combination and its base choice shown', async () => {
    answer({ admin_list_pieces: { data: PIECES_WITH_BASES, error: null } });
    const { container } = render(<AdminPanel />);
    await ready();
    const box = await pickCombo('Battleship + 2 Cruise Missiles');
    await within(within(box).getByLabelText('Where it goes')).findByRole('option', { name: 'Stored in Military Base #2 “North”' });
    expect(await axe(container)).toHaveNoViolations();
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

  it('shows a group\'s size in the window, and warns that a cut removes members (R2-7, review 2026-12-16)', async () => {
    const group = { kind: 'unit', global_id: 88, piece_type: 'Troops', type_id: 1, custom_name: null, health: 60, max_health: 60, planet_id: 'p0', resources: null, group_size: 4 };
    answer({ admin_list_pieces: { data: [...PIECES, group], error: null } });
    const { container } = render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Nation A/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation A' });
    fireEvent.click(await within(dialog).findByRole('tab', { name: 'Pieces (3)' }));
    const row = within(dialog).getByRole('button', { name: /Troops #1 ×4/ });
    fireEvent.click(row);
    const editor = within(dialog).getByRole('region', { name: 'Troops #1 ×4' });
    expect(within(editor).getByText(/A group of 4: it keeps only the members its health holds \(15 health each\)/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('previews how many of a group\'s members a health cut removes', async () => {
    const group = { kind: 'unit', global_id: 88, piece_type: 'Troops', type_id: 1, custom_name: null, health: 60, max_health: 60, planet_id: 'p0', resources: null, group_size: 4 };
    answer({ admin_list_pieces: { data: [...PIECES, group], error: null } });
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Piece health' }));
    await waitFor(() => expect(within(box).getByRole('option', { name: /Troops #1 ×4/ })).toBeInTheDocument());
    fireEvent.change(within(box).getByLabelText('Piece'), { target: { value: 'unit:88' } });
    fireEvent.change(within(box).getByLabelText('Change by'), { target: { value: '-50' } });
    expect(within(box).getByText(/Health 60/)).toHaveTextContent('Health 60 −50 → 10 of 60 · 3 of its 4 members go');
  });

  it('offers only types in this game in the window\'s add list too', async () => {
    render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Nation A/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation A' });
    fireEvent.click(await within(dialog).findByRole('tab', { name: 'Pieces (2)' }));
    const options = within(within(dialog).getByLabelText('Piece type to add'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toContain('Gold Mine');
    expect(options).not.toContain('Asteroid Miner');
    expect(options).not.toContain('Nuclear Warhead');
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

describe('AdminPanel — disputed attacks (founder Q2)', () => {
  beforeEach(setup);

  /** Nation A's tank hit Nation B's Factory #3 (global id 41, in PIECES); C's missile destroyed a piece. */
  const DISPUTES = [
    {
      id: 7,
      created_at: new Date().toISOString(),
      aggressor_nation: 'A',
      victim_nation: 'B',
      aggressor_label: 'Tank (ID: 3)',
      damage: 25,
      victim_unit: null,
      victim_facility: 41,
      victim_settlement: null,
      is_disputed: true,
      is_resolved: true,
      dispute_reason: 'the tank was 5 cells away',
    },
    {
      id: 6,
      created_at: new Date().toISOString(),
      aggressor_nation: 'C',
      victim_nation: 'B',
      aggressor_label: 'Cruise Missile',
      damage: 25,
      victim_unit: null,
      victim_facility: null,
      victim_settlement: null,
      is_disputed: true,
      is_resolved: true,
      dispute_reason: null,
    },
  ];

  /** Every `combat_exchanges` query the page builds, to check how it was filtered. */
  let disputeQueries: Record<string, Mock>[] = [];

  function serveDisputes(result: unknown) {
    disputeQueries = [];
    from.mockImplementation((table: string) => {
      const q = query(
        table === 'profiles'
          ? { data: { role: 'Admin' } }
          : table === 'host_changes'
            ? { data: LOG, error: null }
            : table === 'combat_exchanges'
              ? result
              : { data: null, error: null },
      );
      if (table === 'combat_exchanges') disputeQueries.push(q as Record<string, Mock>);
      return q;
    });
  }

  const disputesPanel = () => screen.getByRole('region', { name: /Disputed attacks/ });

  /** The page is ready, and the disputes have been read and drawn. */
  async function disputesShown() {
    await screen.findByRole('table'); // the nations have loaded
    await screen.findByText('Nation A attacked Nation B');
  }

  it('reads only the disputed attacks, newest first, and lists who, with what, what was hit, damage and reason', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    render(<AdminPanel />);
    await disputesShown();
    const [q] = disputeQueries;
    expect(q.eq).toHaveBeenCalledWith('is_disputed', true);
    expect(q.order).toHaveBeenCalledWith('id', { ascending: false });
    expect(q.limit).toHaveBeenCalledWith(50);

    const panel = disputesPanel();
    expect(within(panel).getByRole('heading', { name: 'Disputed attacks · 2' })).toBeInTheDocument();
    const [tank, missile] = within(panel).getAllByRole('listitem');
    expect(within(tank).getByText('Tank (ID: 3)')).toBeInTheDocument();
    expect(within(tank).getByText('25 damage')).toBeInTheDocument();
    expect(within(tank).getByText('“the tank was 5 cells away”')).toBeInTheDocument();
    // How the piece hit stands NOW — read from the nation's pieces, once for Nation B.
    await waitFor(() => expect(within(tank).getByText('Factory #3 · health now 5')).toBeInTheDocument());
    expect(rpc.mock.calls.filter(([fn]) => fn === 'admin_list_pieces')).toEqual([['admin_list_pieces', { p_nation_id: 'B' }]]);
    expect(within(missile).getByText('Nation C attacked Nation B')).toBeInTheDocument();
    expect(within(missile).getByText('A piece, no longer on the board')).toBeInTheDocument();
    expect(within(missile).getByText('None given')).toBeInTheDocument();
  });

  it('says when nothing has been disputed', async () => {
    render(<AdminPanel />);
    await ready();
    expect(await within(disputesPanel()).findByText('No disputed attacks.')).toBeInTheDocument();
  });

  it('shows a failed read where the list goes, not as the status line\'s error', async () => {
    serveDisputes({ data: null, error: { message: 'permission denied for table combat_exchanges' } });
    render(<AdminPanel />);
    await ready();
    expect(await within(disputesPanel()).findByText('permission denied for table combat_exchanges')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens the nation hit on its Pieces tab with the piece hit open, ready to put its health back', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    render(<AdminPanel />);
    await disputesShown();
    const [tank] = within(disputesPanel()).getAllByRole('listitem');
    fireEvent.click(within(tank).getByRole('button', { name: 'Open Nation B (hit)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation B' });
    expect(within(dialog).getByRole('tab', { name: /Pieces/ })).toHaveAttribute('aria-selected', 'true');
    const editor = await within(dialog).findByRole('region', { name: 'Factory #3' });
    expect(within(dialog).getByRole('button', { name: /Factory #3/ })).toHaveAttribute('aria-expanded', 'true');
    const health = within(editor).getByLabelText('Change health by');
    fireEvent.change(health, { target: { value: '+25' } });
    fireEvent.click(within(health.closest('form') as HTMLFormElement).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_change_health', { p_kind: 'facility', p_global_id: 41, p_delta: 25 }));
    // The disputes are read again after the change, so the piece's health reads as put right.
    await waitFor(() => expect(disputeQueries.length).toBeGreaterThan(1));
  });

  it('opens the attacker on its money and points', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    render(<AdminPanel />);
    await disputesShown();
    const [tank] = within(disputesPanel()).getAllByRole('listitem');
    fireEvent.click(within(tank).getByRole('button', { name: 'Open Nation A (attacker)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation A' });
    expect(within(dialog).getByRole('tab', { name: 'Money & points' })).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the nation hit on its money when the piece hit is gone — there is no health to put back', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    render(<AdminPanel />);
    await disputesShown();
    const [, missile] = within(disputesPanel()).getAllByRole('listitem');
    fireEvent.click(within(missile).getByRole('button', { name: 'Open Nation B (hit)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation B' });
    expect(within(dialog).getByRole('tab', { name: 'Money & points' })).toHaveAttribute('aria-selected', 'true');
  });

  it('says so in the window when the piece hit has gone since the list was read', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    render(<AdminPanel />);
    await disputesShown();
    await waitFor(() => expect(screen.getByText('Factory #3 · health now 5')).toBeInTheDocument());
    // Destroyed between the list being read and the window opening.
    answer({ admin_list_pieces: { data: [PIECES[1]], error: null } });
    const [tank] = within(disputesPanel()).getAllByRole('listitem');
    fireEvent.click(within(tank).getByRole('button', { name: 'Open Nation B (hit)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation B' });
    expect(await within(dialog).findByText(/The piece that was hit is no longer on the board/)).toBeInTheDocument();
  });

  it('reads them again when a host alert arrives (a dispute alerts the host), and not on every refresh', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    const { rerender } = render(<AdminPanel />);
    await disputesShown();
    const before = disputeQueries.length;

    // A refresh that brings no new alert: the same list, re-read for nothing, would be waste.
    mockUseGameData.mockReturnValue(context({}, { notifications: [] }));
    rerender(<AdminPanel />);
    await screen.findByText('Nation A attacked Nation B');
    expect(disputeQueries.length).toBe(before);

    mockUseGameData.mockReturnValue(
      context({}, { notifications: [{ id: 9, is_resolved: false, is_admin: true, header: 'Disputed attack', body: 'Nation B disputes an attack', created_at: '2026-12-15T00:00:00Z' }] }),
    );
    rerender(<AdminPanel />);
    await waitFor(() => expect(disputeQueries.length).toBe(before + 1));
  });

  it('has no WCAG A/AA accessibility violations with disputes listed', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    const { container } = render(<AdminPanel />);
    await disputesShown();
    await waitFor(() => expect(screen.getByText('Factory #3 · health now 5')).toBeInTheDocument());
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations with the nation window opened on the piece hit', async () => {
    serveDisputes({ data: DISPUTES, error: null });
    const { container } = render(<AdminPanel />);
    await disputesShown();
    const [tank] = within(disputesPanel()).getAllByRole('listitem');
    fireEvent.click(within(tank).getByRole('button', { name: 'Open Nation B (hit)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation B' });
    await within(dialog).findByRole('region', { name: 'Factory #3' });
    expect(await axe(container)).toHaveNoViolations();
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
