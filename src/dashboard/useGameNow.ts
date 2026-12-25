/**
 * useGameNow — the game's current time (`gameTime()`: the interval counter with its fraction),
 * re-read every second while the game runs, so a countdown on the game clock moves.
 *
 * Paused, the game clock is frozen and so is this: no timer runs. Pass `enabled = false` when
 * nothing on screen counts down, and no timer runs either.
 */
import { useEffect, useState } from 'react';
import { useGameData } from '../GameContext';
import { gameTime } from '../lib/gameClock';
import { clockFromGameState } from './militaryDashboard/combatClock';

const TICK_MS = 1000;

export function useGameNow(enabled = true): number {
  const { gameState } = useGameData();
  const clock = clockFromGameState(gameState);
  const running = clock.isActive === true;
  const [wallNow, setWallNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running || !enabled) return;
    const id = setInterval(() => setWallNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [running, enabled]);

  return gameTime(clock, wallNow);
}
