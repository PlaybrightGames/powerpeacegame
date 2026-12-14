// Unit test for the shared countdown hook — the single source of the ticking +
// active/paused branch selection that the four countdown surfaces (admin, world,
// main nav, board HUD) render. The pure MM:SS math is covered in
// `lib/interval.test.ts`; here we prove the hook picks the right branch and that
// the paused branch does NOT tick while the active branch does. `useGameData` is
// mocked so no context/provider is needed, and fake timers keep it deterministic.
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { useIntervalCountdown } from './useIntervalCountdown';
import { useGameData } from '../GameContext';

vi.mock('../GameContext', () => ({ useGameData: vi.fn() }));
const mockUseGameData = useGameData as unknown as Mock;

const FIXED_NOW = 1_700_000_000_000;

// Only `gameState` matters to the hook; the rest of the context is irrelevant.
function gameData(gameStateOverrides: Record<string, unknown> | null) {
  return {
    gameState:
      gameStateOverrides === null
        ? null
        : {
            id: 1,
            cycle: 5,
            interval: 12,
            is_active: true,
            queue_action: '',
            next_interval_time: '',
            paused_remaining_ms: null,
            ...gameStateOverrides,
          },
  };
}

describe('useIntervalCountdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    mockUseGameData.mockReset();
  });

  it('counts down from next_interval_time while active, and ticks every second', () => {
    mockUseGameData.mockReturnValue(
      gameData({ is_active: true, next_interval_time: new Date(FIXED_NOW + 90_000).toISOString() }),
    );

    const { result } = renderHook(() => useIntervalCountdown());
    expect(result.current).toBe('01:30');

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBe('01:29');
  });

  it('freezes on paused_remaining_ms while paused and does NOT tick', () => {
    mockUseGameData.mockReturnValue(
      gameData({
        is_active: false,
        paused_remaining_ms: 3 * 60 * 1000 + 24 * 1000, // 03:24
        // Deliberately stale/past — the frozen value must win over next_interval_time.
        next_interval_time: new Date(FIXED_NOW - 60_000).toISOString(),
      }),
    );

    const { result } = renderHook(() => useIntervalCountdown());
    expect(result.current).toBe('03:24');

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current).toBe('03:24'); // still frozen, no tick
  });

  it('shows 00:00 when active with no next_interval_time', () => {
    mockUseGameData.mockReturnValue(gameData({ is_active: true, next_interval_time: '' }));
    const { result } = renderHook(() => useIntervalCountdown());
    expect(result.current).toBe('00:00');
  });

  it('shows 00:00 when there is no game state yet', () => {
    mockUseGameData.mockReturnValue(gameData(null));
    const { result } = renderHook(() => useIntervalCountdown());
    expect(result.current).toBe('00:00');
  });

  it('honors a custom tick interval (board HUD passes 250ms)', () => {
    mockUseGameData.mockReturnValue(
      gameData({ is_active: true, next_interval_time: new Date(FIXED_NOW + 90_000).toISOString() }),
    );

    const { result } = renderHook(() => useIntervalCountdown(250));
    expect(result.current).toBe('01:30');

    // 1s of wall-clock passes; at 250ms the hook has recomputed within the second.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBe('01:29');
  });

  // The paused label is now worked out during render while only the running clock is state.
  // Resuming must show the new countdown straight away, not the label from before the pause.
  it('picks the countdown back up from the new next_interval_time on resume', () => {
    mockUseGameData.mockReturnValue(
      gameData({ is_active: true, next_interval_time: new Date(FIXED_NOW + 90_000).toISOString() }),
    );
    const { result, rerender } = renderHook(() => useIntervalCountdown());
    expect(result.current).toBe('01:30');

    mockUseGameData.mockReturnValue(gameData({ is_active: false, paused_remaining_ms: 45_000 }));
    rerender();
    expect(result.current).toBe('00:45');

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    mockUseGameData.mockReturnValue(
      gameData({ is_active: true, next_interval_time: new Date(FIXED_NOW + 10_000 + 45_000).toISOString() }),
    );
    rerender();
    expect(result.current).toBe('00:45');

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBe('00:44');
  });
});
