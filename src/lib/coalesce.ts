/**
 * coalesce.ts — collapse a burst of calls into one.
 *
 * The board's "something changed" broadcast arrives in bursts — one interval advance moves trucks,
 * bills treasuries and refreshes attacks in a handful of statements — and each would otherwise
 * trigger its own refetch of the shared board. `call()` waits `waitMs` for the burst to settle and
 * then runs `fn` once. A stream that never settles still runs at least every `maxWaitMs`, so a
 * steady trickle of changes can delay a refresh but never starve it.
 *
 * Pure apart from timers; no React.
 */
export interface Coalesced {
  call(): void;
  cancel(): void;
}

export function coalesce(fn: () => void, waitMs: number, maxWaitMs: number = waitMs * 5): Coalesced {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstAt: number | null = null;

  const fire = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    firstAt = null;
    fn();
  };

  return {
    call() {
      const now = Date.now();
      if (firstAt === null) firstAt = now;
      if (now - firstAt >= maxWaitMs) {
        fire();
        return;
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(fire, waitMs);
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      firstAt = null;
    },
  };
}
