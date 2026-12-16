/**
 * useHitFlash — the hits the board is flashing right now, re-read only when one starts or ends.
 *
 * The rules are `hitFlash.ts` (pure); this is the clock. A flash starts when the board first sees a
 * hit (`noteHits`) and ends {@link HIT_FLASH_MS} later; one timer is set for the next end, so a
 * board with nothing flashing does nothing at all, and one that is flashing re-renders twice per
 * hit (in and out) rather than every frame — the pulse itself is animated in `useFrame`, outside
 * React. Nothing is set synchronously in the effect: the first read is a zero-delay timeout, like
 * `useGameTick`.
 *
 * Also {@link usePrefersReducedMotion}: the flash's other shape (a steady outline, no pulse).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BoardHit } from '../types';
import { HIT_FLASH_MS, flashingHits, nextFlashEnd, noteHits, sameFlashing, type FlashingHit } from './hitFlash';

/** The hits flashing now, for `hits` as the provider holds them (`boardHits`). */
export function useHitFlash(hits: readonly BoardHit[]): FlashingHit[] {
  const starts = useRef<Map<number, number>>(new Map());
  const [flashing, setFlashing] = useState<FlashingHit[]>([]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = () => {
      const now = Date.now();
      starts.current = noteHits(starts.current, hits, now);
      const next = flashingHits(hits, starts.current, now);
      setFlashing((prev) => (sameFlashing(prev, next) ? prev : next));
      const end = nextFlashEnd(next, HIT_FLASH_MS);
      // A beat past the end, so the look that follows finds it over rather than a hair short.
      timer = end === null ? null : setTimeout(look, Math.max(0, end - now) + 25);
    };
    timer = setTimeout(look, 0);
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [hits]);

  return flashing;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}

function readReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;
}

/** True while the viewer's system asks for reduced motion — followed live, should they change it. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, readReducedMotion, () => false);
}
