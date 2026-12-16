// useGameTick: re-reads the game clock about once a second, only while active.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameTick } from './useGameTick';

describe('useGameTick', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reads the clock at once, then every second while active', () => {
    let t = 10;
    const gameNow = () => t;
    const { result } = renderHook(() => useGameTick(gameNow, true));
    expect(result.current).toBe(10);
    t = 10.5;
    act(() => vi.advanceTimersByTime(0));
    expect(result.current).toBe(10.5);
    t = 11;
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toBe(11);
  });

  it('holds still while inactive', () => {
    let t = 3;
    const gameNow = () => t;
    const { result } = renderHook(() => useGameTick(gameNow, false));
    t = 4;
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current).toBe(3);
  });

  it('stops ticking when unmounted', () => {
    const gameNow = vi.fn(() => 1);
    const { unmount } = renderHook(() => useGameTick(gameNow, true));
    act(() => vi.advanceTimersByTime(1000));
    const calls = gameNow.mock.calls.length;
    unmount();
    act(() => vi.advanceTimersByTime(5000));
    expect(gameNow.mock.calls.length).toBe(calls);
  });
});
