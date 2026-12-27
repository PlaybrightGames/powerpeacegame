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

const RESET_COUNTS = {
  feed: 33711, notifications: 66, scoring_events: 12, contracts: 4, host_log: 46, wasteland: 0,
  facilities: 13, units: 16, settlements: 64, placed_settlements: 0, moving_units: 0, missiles_in_flight: 0, build_orders: 0, shipments: 1,
  cycle: 370, interval: 3705,
};

/** RPCs answered by name; anything else is a plain SUCCESS. */
function answer(overrides: Record<string, unknown> = {}) {
  rpc.mockImplementation(async (fn: string) => {
    if (fn in overrides) return overrides[fn];
    if (fn === 'admin_nation_overview') return { data: NATIONS, error: null };
    if (fn === 'admin_list_pieces') return { data: PIECES, error: null };
    if (fn === 'admin_change_resource') return { data: 25, error: null };
    if (fn === 'admin_change_health') return { data: 7, error: null };
    if (fn === 'admin_change_treasury') return { data: 950, error: null };
    if (fn === 'admin_removal_fallout') return { data: [], error: null };
    if (fn === 'admin_reset_counts') return { data: RESET_COUNTS, error: null };
    if (fn === 'admin_list_presets') return { data: [], error: null };
    if (fn === 'admin_settlement_suggestions') {
      return { data: { Capital: { max_health: 350, food_cr: 15 }, City: { max_health: 250 }, Town: { max_health: 150, food_cr: 10, treasury_cr: 25000 } }, error: null };
    }
    if (fn === 'admin_reset_game') return { data: { cleared: ['game history', 'points'] }, error: null };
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
      'Add a settlement',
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
      expect(rpc).toHaveBeenCalledWith('admin_add_pieces', { p_piece_type: 'Truck', p_nation_id: 'A', p_count: 2, p_base_id: null }),
    );
    expect(rpc).not.toHaveBeenCalledWith('add_piece', expect.anything());
  });

  // Founder, 2026-12-26: "a way for admin to add … settlements" — the host types every number,
  // starting from suggested ones.
  it('adds a settlement from the suggested numbers, with what the host changed', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add a settlement' }));
    const type = (await within(box).findByRole('option', { name: 'Town' })).closest('select') as HTMLSelectElement;
    fireEvent.change(type, { target: { value: 'Town' } });
    // Health is not typed: a new settlement starts at its type's max (founder, 2026-12-26).
    expect(within(box).queryByLabelText('Health')).not.toBeInTheDocument();
    expect(within(box).getByText(/Adds a Town to Nation A at full health \(150\)/)).toBeInTheDocument();
    expect((within(box).getByLabelText('Food') as HTMLInputElement).value).toBe('10');
    expect((within(box).getByLabelText('Gold') as HTMLInputElement).value).toBe('');
    expect(within(box).getByRole('button', { name: 'Add' })).toBeDisabled();   // no name yet
    expect(await axe(box)).toHaveNoViolations();
    fireEvent.change(within(box).getByLabelText('Name'), { target: { value: 'New Hope' } });
    fireEvent.change(within(box).getByLabelText('Energy'), { target: { value: '12000' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_add_settlement', {
        p_nation_id: 'A',
        p_settlement_type: 'Town',
        p_name: 'New Hope',
        p_rates: expect.objectContaining({ food_cr: 10, energy_cr: 12000, treasury_cr: 25000, gold_cr: 0 }),
      }),
    );
    expect(await screen.findByText('Gave Nation A a Town, “New Hope”. It is not on the board until placed.')).toBeInTheDocument();
  });

  it('a type with no settlements yet starts with empty rates, and says why', async () => {
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add a settlement' }));
    const type = (await within(box).findByRole('option', { name: 'City' })).closest('select') as HTMLSelectElement;
    fireEvent.change(type, { target: { value: 'City' } });
    expect((within(box).getByLabelText('Food') as HTMLInputElement).value).toBe('');
    expect(within(box).getByText(/at full health \(250\).*There is no City yet to suggest rates from/)).toBeInTheDocument();
  });

  it('can give single military units straight into a base that is not on the board yet', async () => {
    answer({ admin_list_pieces: { data: PIECES_WITH_BASES, error: null } });
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    fireEvent.change(within(box).getByLabelText('Piece type'), { target: { value: 'Convoy' } });
    fireEvent.change(within(box).getByLabelText('How many'), { target: { value: '3' } });
    const where = within(box).getByLabelText('Where it goes');
    await within(where).findByRole('option', { name: 'Stored in Military Base #3 (not on the board yet)' });
    fireEvent.change(where, { target: { value: '53' } });
    expect(within(box).getByText('Adds 3 × Convoy to Nation A, stored dormant in Military Base #3.')).toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_add_pieces', { p_piece_type: 'Convoy', p_nation_id: 'A', p_count: 3, p_base_id: 53 }),
    );
    expect(await screen.findByText('Gave Nation A 3 × Convoy, stored dormant in Military Base #3.')).toBeInTheDocument();
  });

  it('offers no base for a piece that cannot be stored (a Truck is not military)', async () => {
    answer({ admin_list_pieces: { data: PIECES_WITH_BASES, error: null } });
    render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Add pieces' }));
    fireEvent.change(within(box).getByLabelText('Piece type'), { target: { value: 'Truck' } });
    expect(within(box).queryByLabelText('Where it goes')).not.toBeInTheDocument();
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

  it('lists everything else a removal deletes before the host confirms (founder, 2026-12-26)', async () => {
    // Removing a Military Base took its radar and two stored Cruise Missiles, and nothing said so.
    const stored = (id: number, n: number) => ({ relation: 'stored', global_id: id, piece_type: 'Cruise Missile', type_id: n, custom_name: null, group_size: 1, via_global_id: null, detail: null });
    answer({
      admin_removal_fallout: {
        data: [stored(15, 1), stored(42, 4), { ...stored(39, 1), relation: 'attached', piece_type: 'Defense Radar' }],
        error: null,
      },
    });
    const { container } = render(<AdminPanel />);
    await ready();
    const box = makeChange();
    fireEvent.click(within(box).getByRole('radio', { name: 'Remove a piece' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_removal_fallout', { p_kind: 'facility', p_global_id: 41 }));
    expect(await within(box).findByText('It also deletes 3 pieces:')).toBeInTheDocument();
    expect(within(box).getByText('Defense Radar #1, attached to it')).toBeInTheDocument();
    expect(within(box).getByText('Cruise Missile #4, stored inside')).toBeInTheDocument();
    // The old wording claimed only "workers and shipments" went with it.
    expect(within(box).queryByText(/with its workers and shipments/)).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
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
    // Founder, 2026-12-26: the host may stock a base that is not on the board yet.
    const unplaced = within(where).getByRole('option', { name: 'Stored in Military Base #3 (not on the board yet)' });
    expect(unplaced).not.toBeDisabled();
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
      expect(rpc).toHaveBeenCalledWith('admin_add_pieces', { p_piece_type: 'Truck', p_nation_id: 'A', p_count: 1, p_base_id: null }),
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

  it('lists what else goes when removing from the window, before Yes, remove (founder, 2026-12-26)', async () => {
    answer({
      admin_removal_fallout: {
        data: [
          { relation: 'aboard', global_id: 90, piece_type: 'ICBM', type_id: 2, custom_name: null, group_size: 1, via_global_id: null, detail: null },
          { relation: 'shipment', global_id: 5, piece_type: 'Shipment', type_id: null, custom_name: null, group_size: 1, via_global_id: null, detail: '20 Steel to Nation B' },
        ],
        error: null,
      },
    });
    render(<AdminPanel />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Nation A/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Nation A' });
    fireEvent.click(await within(dialog).findByRole('tab', { name: 'Pieces (2)' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Truck #9/ }));
    const editor = within(dialog).getByRole('region', { name: 'Truck #9' });
    expect(rpc).not.toHaveBeenCalledWith('admin_removal_fallout', expect.anything());
    fireEvent.click(within(editor).getByRole('button', { name: 'Remove this piece…' }));
    const confirm = within(editor).getByRole('group', { name: 'Confirm removal' });
    expect(await within(confirm).findByText('It also deletes 1 piece and 1 shipment:')).toBeInTheDocument();
    expect(within(confirm).getByText('ICBM #2, carried aboard')).toBeInTheDocument();
    expect(within(confirm).getByText('The shipment it is carrying: 20 Steel to Nation B')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('admin_removal_fallout', { p_kind: 'unit', p_global_id: 77 });
    expect(rpc).not.toHaveBeenCalledWith('admin_remove_piece', expect.anything());
    fireEvent.click(within(confirm).getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_remove_piece', { p_kind: 'unit', p_global_id: 77 }));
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

  // Founder, 2026-12-26: the old "Restart game" only set the clock to 0 and un-paused the game.
  it('has no old Restart button: the reset menu replaced it', async () => {
    render(<AdminPanel />);
    await openSettings();
    expect(screen.queryByRole('button', { name: 'Restart game…' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reset the game' })).toBeInTheDocument();
  });

  it('shows real numbers, and a shortcut ticks the founder\'s restart that keeps every piece', async () => {
    render(<AdminPanel />);
    await openSettings();
    expect(await screen.findByText('Delete every unit (16)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restart, keep all pieces' }));
    expect(screen.getByRole('checkbox', { name: /^Game history/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Money: every nation/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Delete every facility/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Delete every unit/ })).not.toBeChecked();
    // Points come from the history, so they go with it and cannot be unticked on their own.
    expect(screen.getByRole('checkbox', { name: /^Points back to 0/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /^Points back to 0/ })).toBeChecked();
    const keeps = screen.getByRole('heading', { name: 'Stays as it is' }).parentElement as HTMLElement;
    expect(within(keeps).getByText('Settlements (not ticked)')).toBeInTheDocument();
    expect(within(keeps).getByText('Settlements where they stand (not ticked)')).toBeInTheDocument();
    expect(within(keeps).getByText('Units (not ticked)')).toBeInTheDocument();
  });

  // Founder, 2026-12-26: settlements in the reset menu — deleting them includes the other two.
  it('ticking Delete every settlement ticks and locks the other two settlement choices', async () => {
    render(<AdminPanel />);
    await openSettings();
    fireEvent.click(await screen.findByRole('checkbox', { name: /^Delete every settlement \(64\)/ }));
    for (const name of [/^Take every settlement off the board/, /^Empty what settlements store/]) {
      expect(screen.getByRole('checkbox', { name })).toBeChecked();
      expect(screen.getByRole('checkbox', { name })).toBeDisabled();
    }
  });

  it('runs nothing until RESET is typed, then sends exactly what is ticked', async () => {
    render(<AdminPanel />);
    await openSettings();
    fireEvent.click(await screen.findByRole('checkbox', { name: /^Game history/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset the game' }));
    expect(await screen.findByText('Type RESET to confirm.')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith('admin_reset_game', expect.anything());
    fireEvent.change(screen.getByLabelText('Type RESET to confirm'), { target: { value: 'RESET' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset the game' }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('admin_reset_game', {
        p_choices: {
          clock: false, history: true, points: true, contracts: false, host_log: false,
          wasteland: false, money: false, materials: false, facilities: false, units: false,
          settlements: false, settlements_off_board: false, settlement_stock: false,
        },
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Game reset: cleared game history, points. The game is paused.');
  });

  it('refuses to run with nothing ticked', async () => {
    render(<AdminPanel />);
    await openSettings();
    fireEvent.change(await screen.findByLabelText('Type RESET to confirm'), { target: { value: 'RESET' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset the game' }));
    expect(await screen.findByText('Tick at least one thing to reset.')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalledWith('admin_reset_game', expect.anything());
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<AdminPanel />);
    await openSettings();
    expect(await axe(container)).toHaveNoViolations();
  });
});
