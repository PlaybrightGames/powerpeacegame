/**
 * combatClock.ts — the game clock the Military screen reads, built from the `game_state` row the
 * same way the board builds it (`Board.tsx`), so "lands in" and "on the move" here agree with
 * what the board draws and with the server's `game_time()`.
 *
 * Pure: no React, no I/O.
 */
import type { gameStateData } from '../../types';
import type { GameClock } from '../../lib/gameClock';
import { resolveIntervalMs } from '../../lib/interval';

/** The clock fields of a `game_state` row; null (not loaded yet) gives a clock at 0. */
export function clockFromGameState(
  gameState: Pick<gameStateData, 'interval' | 'next_interval_time' | 'is_active' | 'paused_remaining_ms' | 'interval_length_ms'> | null | undefined,
): GameClock {
  return {
    interval: gameState?.interval ?? null,
    nextIntervalTime: gameState?.next_interval_time ?? null,
    isActive: gameState?.is_active ?? null,
    intervalMs: resolveIntervalMs(gameState?.interval_length_ms),
    pausedRemainingMs: gameState?.paused_remaining_ms ?? null,
  };
}
