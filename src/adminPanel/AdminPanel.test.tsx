// Component tests for the AdminPanel host controls — the surface that carries the
// pause bug fix: pause/resume route to dedicated RPCs, RPC "SUCCESS:"/"NOTICE:"
// payloads must NOT show as errors (the reported bug), real failures must, and the
// timer freezes while paused. Everything external is mocked (useGameData, the
// supabase client, router) so no DB/auth is touched.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../test/axe';

// --- mock GameContext: provider is a passthrough, hook is controllable ---
vi.mock('../GameContext', () => ({
  useGameData: vi.fn(),
  GameProvider: (props: { children?: unknown }) => props.children as never,
  // Declares that the host's feed is on screen; the provider is mocked away, so a no-op suffices.
  useLiveFeed: () => {},
}));

// --- mock the supabase client (auth + chainable query + rpc) ---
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

// --- mock router navigate (AdminPanel calls useNavigate) ---
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

import AdminPanel from './AdminPanel';
import { useGameData } from '../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

/** A thenable, chainable query stand-in covering .select/.update/.eq/.single. */
function query(resolved: unknown) {
  const q: Record<string, unknown> = {};
  q.select = vi.fn(() => q);
  q.update = vi.fn(() => q);
  q.eq = vi.fn(() => q);
  q.single = vi.fn(() => Promise.resolve(resolved));
  q.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
    Promise.resolve(resolved).then(onF, onR);
  return q;
}

function context(gameStateOverrides: Record<string, unknown> = {}) {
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
    unitTypes: [],
    facilityTypes: [],
    gameFeed: [],
    // The admin panel's feed is the CROSS-NATION list, separate from `gameFeed` (which is scoped
    // to the signed-in nation for every role). Paged, so the fixture carries its flags too.
    adminFeed: [],
    adminFeedHasMore: false,
    feedHasMore: false,
    feedLoadingMore: false,
    loadMoreFeed: vi.fn(),
    planets: [
      { planet_id: 'p0', slot: 0, name: 'Planet 0', asset_ref: null, is_frontier: false, spin_direction: 'clockwise' },
      // A row read before the column existed — must still render, as the default direction.
      { planet_id: 'p3', slot: 3, name: 'Moon', asset_ref: null, is_frontier: true },
    ],
    refresh: vi.fn(),
  };
}

describe('AdminPanel host controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    from.mockImplementation((table: string) =>
      query(table === 'profiles' ? { data: { role: 'Admin' } } : { data: null, error: null }));
    rpc.mockResolvedValue({ data: 'SUCCESS', error: null });
    mockUseGameData.mockReturnValue(context());
  });

  it('denies access when the profile role is not Admin', async () => {
    from.mockImplementation((table: string) =>
      query(table === 'profiles' ? { data: { role: 'Player' } } : { data: null }));
    render(<AdminPanel />);
    expect(await screen.findByText(/ACCESS DENIED/)).toBeInTheDocument();
  });

  it('renders host controls for an Admin', async () => {
    render(<AdminPanel />);
    expect(await screen.findByText('Pause')).toBeInTheDocument();
    expect(screen.getByText('Advance Interval')).toBeInTheDocument();
  });

  it('routes Pause to the pause_game() RPC', async () => {
    render(<AdminPanel />);
    fireEvent.click(await screen.findByText('Pause'));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('pause_game'));
  });

  it('routes Resume to the resume_game() RPC when paused', async () => {
    mockUseGameData.mockReturnValue(context({ is_active: false, paused_remaining_ms: 204000 }));
    render(<AdminPanel />);
    fireEvent.click(await screen.findByText('Resume'));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('resume_game'));
  });

  it('does NOT show a "SUCCESS: Game Paused" payload as an error (the reported bug)', async () => {
    rpc.mockResolvedValue({ data: 'SUCCESS: Game Paused', error: null });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByText('Pause'));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('pause_game'));
    expect(screen.queryByText('Error:')).not.toBeInTheDocument();
  });

  it('does NOT show a "NOTICE: ..." payload as an error', async () => {
    rpc.mockResolvedValue({ data: 'NOTICE: Game is currently paused.', error: null });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByText('Advance Interval'));
    // Must be the admin-checked wrapper, never the raw interval_update(): that one is
    // revoked from anon/authenticated because anyone with the publishable key could
    // otherwise loop it and advance the game at will.
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_advance_interval'));
    expect(rpc).not.toHaveBeenCalledWith('interval_update');
    expect(screen.queryByText('Error:')).not.toBeInTheDocument();
  });

  it('DOES surface a "CRITICAL ERROR: ..." payload in the error banner', async () => {
    rpc.mockResolvedValue({ data: 'CRITICAL ERROR: game_state empty.', error: null });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByText('Advance Interval'));
    expect(
      await screen.findByText('CRITICAL ERROR: game_state empty.', { exact: false }),
    ).toBeInTheDocument();
  });

  it('freezes the timer on paused_remaining_ms while paused', async () => {
    mockUseGameData.mockReturnValue(
      context({ is_active: false, paused_remaining_ms: 3 * 60 * 1000 + 24 * 1000 }),
    );
    render(<AdminPanel />);
    await screen.findByText('Resume'); // wait for the admin UI to mount
    expect(screen.getByText('03:24')).toBeInTheDocument();
  });

  it('shows each planet\'s spin direction, defaulting a row that predates the column', async () => {
    render(<AdminPanel />);
    expect(((await screen.findByLabelText('Planet 0 spin direction')) as HTMLSelectElement).value).toBe('clockwise');
    expect((screen.getByLabelText('Moon spin direction') as HTMLSelectElement).value).toBe('counterclockwise');
  });

  it('routes a spin change to the host-only set_planet_spin_direction() RPC', async () => {
    render(<AdminPanel />);
    fireEvent.change(await screen.findByLabelText('Moon spin direction'), { target: { value: 'clockwise' } });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith('set_planet_spin_direction', { p_planet_id: 'p3', p_direction: 'clockwise' }),
    );
  });

  it('surfaces a refused spin change in the error banner', async () => {
    rpc.mockResolvedValue({ data: 'CRITICAL ERROR: Only the host can change which way a planet spins.', error: null });
    render(<AdminPanel />);
    fireEvent.change(await screen.findByLabelText('Planet 0 spin direction'), { target: { value: 'counterclockwise' } });
    expect(await screen.findByText(/Only the host can change which way a planet spins/)).toBeTruthy();
  });

  it('has no WCAG A/AA accessibility violations (host controls)', async () => {
    const { container } = render(<AdminPanel />);
    await screen.findByText('Pause'); // wait for the admin UI to mount
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations with a modal form open', async () => {
    // Regression: modal inputs/selects must have accessible names (aria-label),
    // or axe's `label` rule fails when the form is open.
    const { container } = render(<AdminPanel />);
    fireEvent.click(await screen.findByText('+ Add Piece'));
    await screen.findByText('Add Piece'); // the modal heading
    expect(await axe(container)).toHaveNoViolations();
  });
});

// The host tools go through ADMIN-GATED WRAPPERS now (migration 20261212220000). `add_piece` and
// `add_game_event` are granted to no role at all, because eight interval-clock functions reach them
// as the owner and a plain is_admin() gate inside them would have broken construction and every
// scoring event. Calling the bare names from here would fail with "permission denied" in production
// while every mock in this file happily returns SUCCESS — so the RPC NAME is the thing worth pinning.
describe('AdminPanel — host tools call the gated wrappers, not the raw internals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    from.mockImplementation((table: string) =>
      query(table === 'profiles' ? { data: { role: 'Admin' } } : { data: null, error: null }));
    rpc.mockResolvedValue({ data: 'SUCCESS', error: null });
    mockUseGameData.mockReturnValue(context());
  });

  it('awards points through admin_add_game_event, never add_game_event', async () => {
    render(<AdminPanel />);
    fireEvent.click(await screen.findByText('Adjust Points'));
    fireEvent.change(screen.getByLabelText('Nation ID'), { target: { value: 'B' } });
    fireEvent.change(
      screen.getByLabelText('Adjustment Amount (Accepts negative values to deduct)'),
      { target: { value: '5' } },
    );
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'oil crisis' } });
    fireEvent.click(screen.getByText('Apply Adjustment'));

    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_add_game_event', expect.objectContaining({
      p_event_type: 'admin_decision', p_custom_pv: true, p_point_value: '5', p_nation: 'B',
    })));
    expect(rpc).not.toHaveBeenCalledWith('add_game_event', expect.anything());
  });

  it('adds pieces through admin_add_piece, never add_piece', async () => {
    mockUseGameData.mockReturnValue({ ...context(), unitTypes: [{ unit_type: 'Truck' }] });
    render(<AdminPanel />);
    fireEvent.click(await screen.findByText('+ Add Piece'));
    fireEvent.change(screen.getByLabelText('Piece Type'), { target: { value: 'Truck' } });
    fireEvent.change(screen.getByLabelText('Number of Pieces'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Nation ID'), { target: { value: 'B' } });
    fireEvent.click(screen.getByText('Confirm'));

    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_add_piece', expect.objectContaining({
      p_piece_type: 'Truck', p_nation_id: 'B',
    })));
    expect(rpc).not.toHaveBeenCalledWith('add_piece', expect.anything());
  });
});

