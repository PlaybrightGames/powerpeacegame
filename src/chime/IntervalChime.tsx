import { useEffect, useRef } from 'react';
import { useGameData } from '../GameContext';
import { chimeFor, type ClockReading } from './chimeRules';
import { chimeEnabled } from './chimePreference';
import { playChime, unlockChimeAudio } from './chimeSound';

/**
 * Listens to the game clock and chimes when an interval ends. Mounted once inside the game data
 * provider, so it runs on every page that has the game open (dashboard, board, admin panel) for
 * every signed-in person. Renders nothing.
 */
export function IntervalChime() {
  const { gameState, profile } = useGameData();
  const last = useRef<ClockReading | null>(null);
  const signedIn = !!profile;

  // Sound needs a user gesture first; listen for the first one on the page.
  useEffect(() => {
    const unlock = () => unlockChimeAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const cycle = gameState?.cycle;
  const interval = gameState?.interval;
  useEffect(() => {
    if (cycle == null || interval == null) return;
    const next = { cycle: Number(cycle), interval: Number(interval) };
    const kind = chimeFor(last.current, next);
    last.current = next;
    if (kind && signedIn && chimeEnabled()) playChime(kind);
  }, [cycle, interval, signedIn]);

  return null;
}
