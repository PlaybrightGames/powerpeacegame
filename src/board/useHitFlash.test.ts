/**
 * useHitFlash — the clock behind the hit flash (R2-9): a new hit flashes for a few seconds from when
 * the board first sees it, then stops by itself, with no tick while nothing is flashing.
 * usePrefersReducedMotion — follows the viewer's system setting.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardHit } from '../types';
import { HIT_FLASH_MS, HIT_FRESH_MS } from './hitFlash';
import { useHitFlash, usePrefersReducedMotion } from './useHitFlash';

const T0 = Date.parse('2026-12-16T10:00:00.000Z');

const hit = (id: number, createdAt = T0): BoardHit => ({
  id, created_at: new Date(createdAt).toISOString(), planet_id: 'p1', q: 0, r: 0, cause: 'attack', pieces: [],
});

describe('useHitFlash', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => vi.useRealTimers());

  it('flashes a new hit for the few seconds, then lets it go by itself', () => {
    const { result, rerender } = renderHook(({ hits }) => useHitFlash(hits), { initialProps: { hits: [] as BoardHit[] } });
    expect(result.current).toEqual([]);

    rerender({ hits: [hit(1)] });
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.map((f) => f.hit.id)).toEqual([1]);

    act(() => vi.advanceTimersByTime(HIT_FLASH_MS - 100));
    expect(result.current.map((f) => f.hit.id)).toEqual([1]);

    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toEqual([]);
  });

  it('a refetch of the same rows does not restart a flash', () => {
    const { result, rerender } = renderHook(({ hits }) => useHitFlash(hits), { initialProps: { hits: [hit(1)] } });
    act(() => vi.advanceTimersByTime(1));
    const startedAt = result.current[0].startedAt;
    act(() => vi.advanceTimersByTime(2000));
    rerender({ hits: [hit(1), hit(2)] });
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.find((f) => f.hit.id === 1)?.startedAt).toBe(startedAt);
    act(() => vi.advanceTimersByTime(1100));
    // Hit 1 has had its few seconds; hit 2, seen two seconds later, still flashes.
    expect(result.current.map((f) => f.hit.id)).toEqual([2]);
  });

  it('does not flash a hit that was already old when first seen', () => {
    vi.setSystemTime(T0 + HIT_FRESH_MS + 5000);
    const { result } = renderHook(() => useHitFlash([hit(1)]));
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toEqual([]);
  });
});

describe('usePrefersReducedMotion', () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });

  const mockQuery = (initial: boolean) => {
    let matches = initial;
    const listeners = new Set<() => void>();
    window.matchMedia = vi.fn().mockImplementation(() => ({
      get matches() {
        return matches;
      },
      addEventListener: (_: string, cb: () => void) => listeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
    })) as unknown as typeof window.matchMedia;
    return (next: boolean) => {
      matches = next;
      listeners.forEach((cb) => cb());
    };
  };

  it('reads the system setting, and follows a change to it', () => {
    const set = mockQuery(false);
    const { result } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(false);
    act(() => set(true));
    expect(result.current).toBe(true);
  });

  it('is false where the browser cannot say', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    const { result } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(false);
  });
});
