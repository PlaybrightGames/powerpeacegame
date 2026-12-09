import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { coalesce } from './coalesce';

describe('coalesce', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('turns a burst into one call, once the burst settles', () => {
    const fn = vi.fn();
    const c = coalesce(fn, 300);
    c.call(); c.call(); c.call();
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(299);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('separate bursts each get their call', () => {
    const fn = vi.fn();
    const c = coalesce(fn, 300);
    c.call();
    vi.advanceTimersByTime(400);
    c.call();
    vi.advanceTimersByTime(400);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('a stream that never settles is not starved — it still runs by maxWait', () => {
    const fn = vi.fn();
    const c = coalesce(fn, 300, 1000);
    for (let t = 0; t <= 1000; t += 200) {
      c.call();
      vi.advanceTimersByTime(200);
    }
    expect(fn).toHaveBeenCalled();
  });

  it('cancel drops a pending call — nothing runs after unmount', () => {
    const fn = vi.fn();
    const c = coalesce(fn, 300);
    c.call();
    c.cancel();
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
  });

});
