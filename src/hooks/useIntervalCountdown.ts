import { useEffect, useState } from 'react';
import { useGameData } from '../GameContext';
import { computeCountdown, formatRemainingMs } from '../lib/interval';

/**
 * Live "MM:SS" countdown to the current game interval, shared by every surface
 * that shows the interval clock (the admin panel, the world dashboard, the main
 * dashboard nav, and the 3D board HUD).
 *
 * Behavior — identical across all callers, so it lives here once instead of
 * being copy-pasted into four `useEffect`s:
 *   - **Active** (`is_active !== false`): ticks every `tickMs` from
 *     `gameState.next_interval_time` down to "00:00" via `computeCountdown`.
 *   - **Paused** (`is_active === false`): freezes on the server-stored
 *     `formatRemainingMs(gameState.paused_remaining_ms)` and does NOT tick, so
 *     the clock reflects the stopped game rather than running to zero.
 *   - **No interval time / no game state**: shows "00:00".
 *
 * Reads `gameState` itself via `useGameData()`, so callers just render the
 * returned string. The pure math stays in `src/lib/interval.ts` (unit-tested);
 * this hook only owns the React ticking + active/paused branch selection.
 *
 * @param tickMs  How often to recompute while active. Defaults to 1000 (the
 *   dashboards). The board HUD passes 250 for a smoother sub-second readout;
 *   the value only affects refresh rate, never the displayed math.
 */
export function useIntervalCountdown(tickMs: number = 1000): string {
  const { gameState } = useGameData();
  // Only the running clock needs state: it changes with the wall clock, which React cannot
  // see. The paused and no-interval labels follow straight from gameState, so they are
  // worked out during render rather than copied into state by the effect.
  const [tickLabel, setTickLabel] = useState('00:00');

  // Read the individual fields the effect depends on so the dependency array is
  // stable regardless of the surrounding `gameState` object identity.
  const isActive = gameState?.is_active;
  const nextIntervalTime = gameState?.next_interval_time;
  const pausedRemainingMs = gameState?.paused_remaining_ms;
  const paused = isActive === false;

  useEffect(() => {
    if (paused || !nextIntervalTime) return;
    const tick = () =>
      setTickLabel(computeCountdown(nextIntervalTime, Date.now()).label);
    tick(); // read the clock now, not one tick from now
    const id = setInterval(tick, tickMs);
    return () => clearInterval(id);
  }, [paused, nextIntervalTime, tickMs]);

  // Paused: freeze on the stored remaining time instead of ticking to zero.
  if (paused) return formatRemainingMs(pausedRemainingMs);
  if (!nextIntervalTime) return '00:00';
  return tickLabel;
}
