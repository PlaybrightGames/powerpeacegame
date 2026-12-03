// Standings is the old World and Nation tabs merged. What these tests pin is the point of the
// merge: the leaderboard, your own points and your feed are all on screen at once, so comparing
// your score to everyone else's is no longer a tab change.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';
import { useGameData } from '../../GameContext';
import type { Mock } from 'vitest';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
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
    gameFeed: [
      { id: 1, nation: 'B', body: 'Truck #1 delivered', interval: 11, cycle: 5, point_value: 1, created_at: '2026-12-01T10:00:00Z' },
      { id: 2, nation: 'A', body: 'Someone else did a thing', interval: 11, cycle: 5, point_value: 1, created_at: '2026-12-01T11:00:00Z' },
    ],
  };
}

describe('StandingsPanel', () => {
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

  it('shows only your own events in the feed', () => {
    mockUseGameData.mockReturnValue(context());
    render(<StandingsPanel />);
    expect(screen.getByText('Truck #1 delivered')).toBeInTheDocument();
    expect(screen.queryByText('Someone else did a thing')).not.toBeInTheDocument();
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
});
