/**
 * useGameTick — the game time, re-read about once a second while `active`.
 *
 * For a part of the board that has to count down on its own (the incoming-missile countdowns, the
 * line ahead of a missile in the air) without re-rendering the whole board every second: every
 * player sees every missile (rule 12), so a tick in `BoardScene` itself would re-render the whole
 * scene on every screen for as long as anything was flying.
 *
 * `gameNow` is the board's game clock — frozen while paused, so a paused countdown holds still.
 * Nothing is set synchronously in the effect: the first read is a zero-delay timeout, so a panel
 * that appears after a long idle catches up at once instead of a second later.
 */
import { useEffect, useState } from 'react';

export function useGameTick(gameNow: () => number, active: boolean, everyMs = 1000): number {
  const [now, setNow] = useState(() => gameNow());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(gameNow());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, everyMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [active, gameNow, everyMs]);
  return now;
}
