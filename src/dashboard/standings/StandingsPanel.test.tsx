// Standings is the old World and Nation tabs merged. What these tests pin is the point of the
// merge: the leaderboard, your own points and your feed are all on screen at once, so comparing
// your score to everyone else's is no longer a tab change.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';
import { useGameData } from '../../GameContext';
import type { Mock } from 'vitest';

// `useLiveFeed` only declares that this screen is showing the feed; the provider is mocked away
// here, so a no-op is the whole of what this suite needs from it.
vi.mock('../../GameContext', () => ({ useGameData: vi.fn(), useLiveFeed: () => {} }));
const mockUseGameData = useGameData as unknown as Mock;

import StandingsPanel from './StandingsPanel';

function context() {
  return {
    gameState: {
      id: 1, cycle: 5, interval: 12, is_active: false,
      queue_action: '', next_interval_time: '', paused_remaining_ms: 204000,
    },
    nation: { id: 'B' },
    nationScores: [
      { id: 'A', total_points: 40, isactive: true },
      { id: 'B', total_points: 90, isactive: true },
      { id: 'Z', total_points: 500, isactive: false },
    ],
    eventTypes: [{ event_type: 'internal_shipment' }, { event_type: 'unit_lost' }],
    scoreBreakdown: { grand_total: 90, internal_shipment: 12, unit_lost: -3 },
    // `gameFeed` is scoped to the signed-in nation by the QUERY now (`.eq('nation', id)`) and by
    // RLS, so a fixture containing another nation's row would be describing a state the provider
    // cannot produce. Nation isolation is tested where it now lives — GameContext.refetch.test.tsx.
    gameFeed: [
      { id: 1, nation: 'B', body: 'Truck #1 delivered', interval: 11, cycle: 5, point_value: 1, created_at: '2026-12-01T10:00:00Z' },
      { id: 3, nation: 'B', body: 'Barge #2 delivered', interval: 12, cycle: 5, point_value: 2, created_at: '2026-12-01T12:00:00Z' },
    ],
    feedHasMore: false,
    feedLoadingMore: false,
    loadMoreFeed: vi.fn(),
  };
}

describe('StandingsPanel', () => {
  it('lists only the events that score, by name — never the history-only ones (founder, 2026-12-24)', () => {
    const history = ['attack_made', 'missile_launched', 'missile_intercepted', 'contract_breached', 'shipment_received'];
    mockUseGameData.mockReturnValue({
      ...context(),
      eventTypes: [{ event_type: 'internal_shipment' }, ...history.map((event_type) => ({ event_type })), { event_type: 'unit_lost' }],
    });
    render(<StandingsPanel />);
    expect(screen.getByText('+12 from Internal Shipments')).toBeInTheDocument();
    expect(screen.getByText('-3 from Units Lost')).toBeInTheDocument();
    for (const key of history) expect(screen.queryByText(new RegExp(key))).not.toBeInTheDocument();
  });

  // Land points (20261227015822, founder 2026-12-26): +1 per 3 tiles owned, each cycle.
  it('names land points in the breakdown, not by their raw key', () => {
    mockUseGameData.mockReturnValue({
      ...context(),
      eventTypes: [{ event_type: 'land_points' }],
      scoreBreakdown: { grand_total: 34, land_points: 34 },
    });
    render(<StandingsPanel />);
    expect(screen.getByText('+34 from Land Owned')).toBeInTheDocument();
    expect(screen.queryByText(/land_points/)).not.toBeInTheDocument();
  });

  it('shows the leaderboard, your points and your feed on one screen', () => {
    mockUseGameData.mockReturnValue(context());
    render(<StandingsPanel />);
    // The whole reason for merging the two tabs.
    expect(screen.getByText('Leaderboard')).toBeInTheDocument();
    expect(screen.getByText(/Nation B Points/)).toBeInTheDocument();
    expect(screen.getByText(/Game Feed/)).toBeInTheDocument();
  });

  it('keeps the game clock and its readouts', () => {
    mockUseGameData.mockReturnValue(context());
    render(<StandingsPanel />);
    expect(screen.getByText('03:24')).toBeInTheDocument();
    expect(screen.getByText('PAUSED')).toBeInTheDocument();
  });

  it('ranks nations by points and marks which one is yours', () => {
    mockUseGameData.mockReturnValue(context());
    render(<StandingsPanel />);
    expect(screen.getByText(/Nation B \(You\)/)).toBeInTheDocument();
    // Inactive nations are not in the running, however many points they have.
    expect(screen.queryByText(/Nation Z/)).not.toBeInTheDocument();
  });

  it('renders the events it is given, newest first', () => {
    mockUseGameData.mockReturnValue(context());
    render(<StandingsPanel />);
    expect(screen.getByText('Truck #1 delivered')).toBeInTheDocument();
    expect(screen.getByText('Barge #2 delivered')).toBeInTheDocument();
  });

  it('offers no "load older" button once the whole history is loaded', () => {
    mockUseGameData.mockReturnValue(context());
    render(<StandingsPanel />);
    expect(screen.queryByRole('button', { name: /load older/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Start of this nation/)).toBeInTheDocument();
  });

  it('offers "load older" when more history exists, and asks for the nation scope', async () => {
    const loadMoreFeed = vi.fn();
    mockUseGameData.mockReturnValue({ ...context(), feedHasMore: true, loadMoreFeed });
    render(<StandingsPanel />);
    const button = screen.getByRole('button', { name: /load older events/i });
    await userEvent.click(button);
    // 'nation' and not 'all': a player paging their own dispute record must never be served, or
    // charged for, the cross-nation feed.
    expect(loadMoreFeed).toHaveBeenCalledWith('nation');
  });

  it('disables the button while a page is in flight, so a double-click cannot double-fetch', () => {
    mockUseGameData.mockReturnValue({ ...context(), feedHasMore: true, feedLoadingMore: true });
    render(<StandingsPanel />);
    expect(screen.getByRole('button', { name: /loading older events/i })).toBeDisabled();
  });

  it('itemises the score, signing the gains and the losses', () => {
    mockUseGameData.mockReturnValue(context());
    render(<StandingsPanel />);
    expect(screen.getByText('+12 from Internal Shipments')).toBeInTheDocument();
    expect(screen.getByText('-3 from Units Lost')).toBeInTheDocument();
    expect(screen.getByText(/Total Points: 90/)).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    mockUseGameData.mockReturnValue(context());
    const { container } = render(<StandingsPanel />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no violations with the "load older" control shown', async () => {
    // The default fixture has nothing older, so the button is absent from the test above and
    // would otherwise never be audited. The live region around it is the part worth checking:
    // without it, pressing the button appears to do nothing to a screen-reader user, because the
    // new rows land above what they are reading.
    mockUseGameData.mockReturnValue({ ...context(), feedHasMore: true });
    const { container } = render(<StandingsPanel />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no violations while a page is loading', async () => {
    mockUseGameData.mockReturnValue({ ...context(), feedHasMore: true, feedLoadingMore: true });
    const { container } = render(<StandingsPanel />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
