// The Military screen reads game time the way the board does, so "lands in" and "on the move"
// agree with what the board draws and with the server's game_time().
import { describe, it, expect } from 'vitest';
import { clockFromGameState } from './combatClock';
import { DEFAULT_INTERVAL_MS } from '../../lib/interval';

describe('clockFromGameState', () => {
  it('maps the game_state row onto the shared clock', () => {
    expect(
      clockFromGameState({
        interval: 12,
        next_interval_time: '2026-12-15T12:04:00Z',
        is_active: true,
        paused_remaining_ms: null,
        interval_length_ms: 480_000,
      }),
    ).toEqual({ interval: 12, nextIntervalTime: '2026-12-15T12:04:00Z', isActive: true, intervalMs: 480_000, pausedRemainingMs: null });
  });

  it('falls back to the default interval length, and to a stopped clock before anything loads', () => {
    expect(clockFromGameState(null)).toEqual({
      interval: null,
      nextIntervalTime: null,
      isActive: null,
      intervalMs: DEFAULT_INTERVAL_MS,
      pausedRemainingMs: null,
    });
  });
});
