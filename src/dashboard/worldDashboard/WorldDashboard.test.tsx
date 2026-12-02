// Component test for the pause-freeze fix (the behavior shared by all four
// countdown surfaces — admin, world, main-nav, board). WorldDashboard is the
// simplest carrier of that logic: it renders the timer straight from
// `useGameData()`, so we mock just that hook. Uses fake timers to prove the
// paused clock does NOT tick while a running one does.
import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';
import WorldDashboard from './WorldDashboard';
import { useGameData } from '../../GameContext';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
const mockUseGameData = useGameData as unknown as Mock;

const FIXED_NOW = 1_700_000_000_000;

// Minimal shape WorldDashboard reads; the rest of the context is unused here.
function gameData(gameStateOverrides: Record<string, unknown>) {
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
    nationScores: [],
    nation: null,
  };
}

describe('WorldDashboard countdown (pause freeze)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    mockUseGameData.mockReset();
  });

  it('freezes on paused_remaining_ms while paused and does not tick down', () => {
    mockUseGameData.mockReturnValue(
      gameData({
        is_active: false,
        paused_remaining_ms: 3 * 60 * 1000 + 24 * 1000, // 03:24
        // Deliberately stale/past — the frozen value must win over this.
        next_interval_time: new Date(FIXED_NOW - 60_000).toISOString(),
      }),
    );

    render(<WorldDashboard />);
    expect(screen.getByText('03:24')).toBeInTheDocument();

    // Five seconds pass. A running clock would tick; a paused one must not.
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('03:24')).toBeInTheDocument();
  });

  it('counts down from next_interval_time while active', () => {
    mockUseGameData.mockReturnValue(
      gameData({
        is_active: true,
        next_interval_time: new Date(FIXED_NOW + 90_000).toISOString(), // 01:30
      }),
    );

    render(<WorldDashboard />);
    expect(screen.getByText('01:30')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('01:29')).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    vi.useRealTimers(); // axe runs on real async; paused state avoids a live interval
    mockUseGameData.mockReturnValue(gameData({ is_active: false, paused_remaining_ms: 204000 }));
    const { container } = render(<WorldDashboard />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
