// Component tests for the dashboard shell: the nav countdown ("NEXT INTERVAL:" — the
// fourth surface carrying the pause-freeze logic), the tab set, the board tab, and the
// permanent operations rail. Heavy child panels and the 3D board are stubbed so only the
// shell renders; useGameData, supabase auth, and the router are mocked.
import { render, screen, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../test/axe';

vi.mock('../GameContext', () => ({
  useGameData: vi.fn(),
  GameProvider: (p: { children?: unknown }) => p.children as never,
}));

const getSession = vi.fn();
vi.mock('../supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: (...a: unknown[]) => getSession(...a),
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }),
    },
    from: vi.fn(),
  },
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn(), Navigate: () => null }));

// Stub the heavy children so the shell renders in isolation. These paths are the same
// modules PanelHost imports (vitest mocks by resolved path), so stubbing them here still
// applies now that the panel mapping lives in the shell.
vi.mock('./economyDashboard/EconomyDashboard', () => ({ default: () => <div>Economy panel</div> }));
vi.mock('./militaryDashboard/MilitaryDashboard', () => ({ default: () => <div>Military panel</div> }));
vi.mock('./storeDashboard/StoreDashboard', () => ({ default: () => <div>Store panel</div> }));
vi.mock('./standings/StandingsPanel', () => ({ default: () => <div>Standings panel</div> }));
vi.mock('./contracts/ContractsPanel', () => ({ default: () => <div>Contracts panel</div> }));
vi.mock('./NotificationWindow', () => ({ NotificationWindow: () => null }));
// The 3D board cannot render in jsdom; the shell only needs to prove it mounts it.
vi.mock('../board/Board', () => ({ default: () => <div data-testid="board">board</div> }));

import Dashboard from './Dashboard';
import { useGameData } from '../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const FIXED_NOW = 1_700_000_000_000;

function context(gameStateOverrides: Record<string, unknown> = {}) {
  return {
    loading: false,
    nationId: 'A',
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
    profile: { role: 'Player' },
    // Read by the permanent operations rail.
    shipments: [
      { shipment_id: 1, resource: 'Steel', amount: 12, destination: 'B', departed_at: null },
    ],
    orders: [{ order_id: 10, piece_type: 'Tank', build_intervals: 2, ready_at: 1e9, stalled_remaining: null, facility_id: 42 }],
    facilities: [{ global_id: 42, facility_type: 'Factory', type_id: 3 }],
  };
}

/** The dashboard renders after an async auth check; let it settle. */
async function renderDashboard() {
  const result = render(<Dashboard />);
  await act(async () => {});
  return result;
}

describe('Dashboard nav countdown (pause freeze)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    getSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockUseGameData.mockReturnValue(context());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('freezes on paused_remaining_ms while paused', async () => {
    mockUseGameData.mockReturnValue(context({ is_active: false, paused_remaining_ms: 204000 })); // 03:24
    render(<Dashboard />);
    await act(async () => {}); // let the auth-check effect resolve
    expect(screen.getByText('03:24')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('03:24')).toBeInTheDocument();
  });

  it('counts down from next_interval_time while active', async () => {
    mockUseGameData.mockReturnValue(
      context({ is_active: true, next_interval_time: new Date(FIXED_NOW + 90_000).toISOString() }),
    );
    render(<Dashboard />);
    await act(async () => {});
    expect(screen.getByText('01:30')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('01:29')).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations (nav)', async () => {
    vi.useRealTimers(); // axe runs on real async; paused state avoids a live interval
    mockUseGameData.mockReturnValue(context({ is_active: false, paused_remaining_ms: 204000 }));
    const { container } = render(<Dashboard />);
    await act(async () => {}); // let the auth-check effect resolve
    expect(await axe(container)).toHaveNoViolations();
  });

  // Founder, 2026-12-26: the host's nation switcher lists only the nations that are playing.
  it('offers the host only the playing nations to switch to', async () => {
    vi.useRealTimers();
    mockUseGameData.mockReturnValue({
      ...context(),
      profile: { role: 'Admin' },
      nationScores: [
        { id: 'A', isactive: true, total_points: 0 },
        { id: 'B', isactive: true, total_points: 0 },
        { id: 'Q', isactive: false, total_points: 0 },
      ],
    });
    render(<Dashboard />);
    await act(async () => {});
    const options = within(screen.getByRole('combobox', { name: 'Switch nation' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['A', 'B']);
  });

  // Founder, 2026-12-26: players get the guide where the host's ADMIN VIEW sits.
  it('gives a player a How to play link to the guide, opening in a new tab', async () => {
    vi.useRealTimers();
    render(<Dashboard />);
    await act(async () => {});
    const link = screen.getByRole('link', { name: 'How to play (opens in a new tab)' });
    expect(link).toHaveAttribute('href', `${import.meta.env.BASE_URL}guide/index.html`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.queryByRole('button', { name: 'ADMIN VIEW' })).not.toBeInTheDocument();
  });

  it('shows the host ADMIN VIEW in that spot instead of the guide link', async () => {
    vi.useRealTimers();
    mockUseGameData.mockReturnValue({ ...context(), profile: { role: 'Admin' } });
    render(<Dashboard />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'ADMIN VIEW' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /How to play/ })).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA violations for an admin (nation switcher + tabs present)', async () => {
    vi.useRealTimers();
    mockUseGameData.mockReturnValue({
      ...context({ is_active: false, paused_remaining_ms: 204000 }),
      profile: { role: 'Admin' }, // renders the nation <select> and ADMIN VIEW
    });
    const { container } = render(<Dashboard />);
    await act(async () => {});
    expect(await axe(container)).toHaveNoViolations();
  });
});

// ── The app shell ────────────────────────────────────────────────────────────────────
describe('Dashboard shell', () => {
  beforeEach(() => {
    getSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockUseGameData.mockReturnValue(context({ is_active: false, paused_remaining_ms: 204000 }));
  });
  afterEach(() => vi.clearAllMocks());

  const EXISTING_TABS = ['Economy', 'Military', 'Construct', 'Contracts', 'Standings'];

  // Founder, 2026-12-17: "Rename 'store' to 'construct'".
  it('keeps every existing tab, with the Store renamed Construct', async () => {
    await renderDashboard();
    for (const tab of EXISTING_TABS) {
      expect(screen.getByRole('button', { name: tab })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Store' })).not.toBeInTheDocument();
  });

  it('leads with the Board and ends with Standings', async () => {
    await renderDashboard();
    const names = screen
      .getAllByRole('button')
      .map(b => b.textContent)
      .filter((t): t is string => !!t && ['Board', ...EXISTING_TABS].includes(t));
    // The board is the game; the scoreboard is something you check afterwards.
    expect(names[0]).toBe('Board');
    expect(names[names.length - 1]).toBe('Standings');
  });

  /**
   * The regression behind this: the nav was one flex row that could not wrap, so on a window
   * narrower than about 1,220px its right-hand end — Store, Contracts, Board, the bell — ran off
   * the edge, and `overflow-x: hidden` on <body> meant it could not even be scrolled to
   * ("I still need to be able to access all the options when the window is smaller, including
   * mobile", founder 2026-12-03).
   *
   * jsdom does no layout, so a test cannot see the wrap happen. What it CAN pin down is the two
   * properties that make it possible, either of which silently un-fixes this if someone tidies
   * the styles later.
   */
  describe('fitting a narrow window', () => {
    it('lets the nav bar wrap instead of running off the edge', async () => {
      await renderDashboard();
      expect(screen.getByRole('navigation')).toHaveStyle({ flexWrap: 'wrap' });
    });

    it('lets the tab row itself wrap, not just the bar around it', async () => {
      await renderDashboard();
      // The tabs are the part that overflows; a bar that wraps around a rigid tab row fixes
      // nothing, because the row stays one unbreakable block.
      const tabRow = screen.getByRole('button', { name: 'Economy' }).parentElement;
      expect(tabRow).toHaveStyle({ flexWrap: 'wrap' });
    });

    it('keeps every tab a tappable size once the padding shrinks', async () => {
      await renderDashboard();
      // WCAG 2.2 asks for 24x24 CSS px; these are tapped on a phone, so they hold at 32.
      for (const tab of EXISTING_TABS) {
        expect(screen.getByRole('button', { name: tab })).toHaveStyle({ minHeight: '32px' });
      }
    });
  });

  it('opens on the Economy panel', async () => {
    await renderDashboard();
    expect(screen.getByText('Economy panel')).toBeInTheDocument();
  });

  it('switches panels, marking only the new tab current', async () => {
    const user = userEvent.setup();
    await renderDashboard();

    await user.click(screen.getByRole('button', { name: 'Military' }));

    expect(screen.getByText('Military panel')).toBeInTheDocument();
    expect(screen.queryByText('Economy panel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Military' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Economy' })).not.toHaveAttribute('aria-current');
  });

  it('deactivating a tab actually repaints it (the sticky-highlight bug, twice fixed)', async () => {
    // Both the active and inactive styles must set `backgroundColor`; mixing in the
    // `background` shorthand leaves the old tab looking selected until a page reload.
    const user = userEvent.setup();
    await renderDashboard();

    const economy = screen.getByRole('button', { name: 'Economy' });
    expect(economy.style.backgroundColor).toBe('rgb(51, 51, 51)');

    await user.click(screen.getByRole('button', { name: 'Standings' }));

    expect(economy.style.backgroundColor).toBe('transparent');
    expect(screen.getByRole('button', { name: 'Standings' }).style.backgroundColor).toBe('rgb(51, 51, 51)');
  });

  describe('the board as a tab', () => {
    it('offers a Board tab', async () => {
      await renderDashboard();
      expect(screen.getByRole('button', { name: 'Board' })).toBeInTheDocument();
    });

    it('does not mount the 3D board until it is asked for', async () => {
      // The board is lazy-loaded; a player on the Economy tab should not be paying for
      // three.js, and nothing offscreen should be running a render loop.
      await renderDashboard();
      expect(screen.queryByTestId('board')).not.toBeInTheDocument();
    });

    it('mounts the board in the dashboard when the Board tab is selected', async () => {
      const user = userEvent.setup();
      await renderDashboard();

      await user.click(screen.getByRole('button', { name: 'Board' }));

      expect(await screen.findByTestId('board')).toBeInTheDocument(); // resolves the lazy import
      // Still the dashboard: the board does not own the page.
      expect(screen.getByRole('navigation')).toBeInTheDocument();
    });

    it('shows no panel while the board is the active view', async () => {
      const user = userEvent.setup();
      await renderDashboard();

      await user.click(screen.getByRole('button', { name: 'Board' }));
      await act(async () => {});

      expect(screen.queryByText('Economy panel')).not.toBeInTheDocument();
    });

    it('unmounts the board when leaving the tab (tabbed mode only)', async () => {
      // This is the behaviour the backdrop model will deliberately change — by flipping
      // shellMode, not by editing this call site.
      const user = userEvent.setup();
      await renderDashboard();

      await user.click(screen.getByRole('button', { name: 'Board' }));
      await screen.findByTestId('board'); // it really was mounted first
      await user.click(screen.getByRole('button', { name: 'Economy' }));

      expect(screen.queryByTestId('board')).not.toBeInTheDocument();
      expect(screen.getByText('Economy panel')).toBeInTheDocument();
    });
  });

  describe('the permanent operations rail', () => {
    it('is present on the dashboard', async () => {
      await renderDashboard();
      expect(screen.getByRole('complementary', { name: 'Operations' })).toBeInTheDocument();
    });

    it('stays visible on every panel, and on the board', async () => {
      const user = userEvent.setup();
      await renderDashboard();

      for (const tab of ['Military', 'Construct', 'Contracts', 'Board']) {
        await user.click(screen.getByRole('button', { name: tab }));
        await act(async () => {});
        expect(screen.getByRole('complementary', { name: 'Operations' })).toBeInTheDocument();
      }
    });

    it('links through to the full tables instead of managing anything', async () => {
      const user = userEvent.setup();
      await renderDashboard();
      // The rail starts shut, so its links are behind the toggle.
      await user.click(screen.getByRole('button', { name: /expand operations sidebar/i }));

      await user.click(screen.getByRole('button', { name: 'View all orders' }));
      expect(screen.getByText('Store panel')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'View all shipments' }));
      expect(screen.getByText('Economy panel')).toBeInTheDocument();
    });
  });

  it('has no WCAG A/AA accessibility violations with the board tab open', async () => {
    const user = userEvent.setup();
    const { container } = await renderDashboard();
    await user.click(screen.getByRole('button', { name: 'Board' }));
    await screen.findByTestId('board');
    expect(await axe(container)).toHaveNoViolations();
  });
});

// Founder, 2026-12-15 (Q2): "damage is done at once, but in the victims notification it can still
// show a dispute option". The full-screen Accept/Dispute overlay that held every attack until the
// victim answered (CombatAlert) is retired; the dispute lives in the notification window.
describe('Dashboard has no combat gate', () => {
  it('does not cover the screen when one of your pieces is attacked', async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
    mockUseGameData.mockReturnValue({
      ...context(),
      combat: [
        {
          id: 1, aggressor_nation: 'B', victim_nation: 'A', aggressor_piece: 70, victim_unit: 3,
          victim_facility: null, victim_settlement: null, is_resolved: false, is_disputed: false,
          aggressor_label: 'Bomber #2', damage: 25,
        },
      ],
    });
    await renderDashboard();
    expect(screen.queryByText(/INCOMING ATTACK/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /accept exchange/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /dispute exchange/i })).not.toBeInTheDocument();
    // The game itself is still there to use.
    expect(screen.getByRole('button', { name: 'Economy' })).toBeInTheDocument();
  });
});
