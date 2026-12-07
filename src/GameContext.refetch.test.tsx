// Read-path load tests for GameProvider — see SCALING_AUDIT.md §2.3 and §2.2.
//
// These pin two properties that are INVISIBLE in the UI. In both cases the screen shows exactly
// the right thing while the client quietly does many times the necessary work, so only a test
// that counts queries can catch a regression:
//
//   1. COALESCING. One interval advance writes across seven subsystems, so a player receives a
//      burst of postgres_changes messages within a few hundred milliseconds. Every handler used
//      to call fetchData() directly, and fetchData() is ~25 queries. At 100 players that is
//      ~30,000 queries a minute against an instance with 60 connections. The provider must
//      collapse a burst into ONE refetch.
//
//   2. THE FEED FILTER. The game_feed read must carry an explicit .eq('nation', …) for a player,
//      because the RLS policy `nation = my_nation() OR is_admin()` is only resolved at execution
//      time and so cannot drive an index on its own. Measured on the 26k-row production feed:
//      unfiltered is a Seq Scan + top-N sort with 21,858 rows discarded; filtered is an index
//      scan that stops after the limit. The Admin read stays unscoped on purpose — it is the
//      host's cross-nation view, and there is one of them.
import { act, render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getUser = vi.fn();
const channel = vi.fn();
const removeChannel = vi.fn();

/** Every `from(table)` call, in order — one `fetchData()` reads each table exactly once. */
let reads: string[] = [];
/** Builder calls recorded per table, so a test can assert HOW a table was queried. */
let calls: { table: string; method: string; args: unknown[] }[] = [];
/** The postgres_changes handlers the provider registers, so a test can fire them. */
let handlers: (() => void)[] = [];

let profileRow: { id: string; nation_id: string; role: string } | null = null;
/** Rows the mock serves per table. `game_feed` is served as a queue, one page per call. */
let feedPages: unknown[][] = [];

function makeQuery(table: string) {
  // Each `from('game_feed')` consumes the next queued page, so a test can script
  // "first page, then an older page" the way the real database would answer.
  const rows = table === 'game_feed' ? feedPages.shift() ?? [] : [];
  const result = { data: rows, error: null };
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'or', 'order', 'limit', 'lt', 'update', 'insert']) {
    q[m] = (...args: unknown[]) => {
      calls.push({ table, method: m, args });
      return q;
    };
  }
  // `profiles` is read with .single() during init and must yield a nation, or the provider
  // bails before it ever subscribes.
  q.single = () =>
    Promise.resolve(table === 'profiles' ? { data: profileRow, error: null } : result);
  q.maybeSingle = () => Promise.resolve({ data: null, error: null });
  q.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
  return q;
}

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: { getUser: (...a: unknown[]) => getUser(...a) },
    from: (table: string) => {
      reads.push(table);
      return makeQuery(table);
    },
    rpc: () => Promise.resolve({ data: [], error: null }),
    channel: (...a: unknown[]) => channel(...a),
    removeChannel: (...a: unknown[]) => removeChannel(...a),
    realtime: { setAuth: () => Promise.resolve() },
  },
}));

import { GameProvider, useGameData, GAME_FEED_PAGE } from './GameContext';

function Probe() {
  return <div />;
}

/** How many times the provider ran a FULL refetch: once per `from('units')`. */
const fullFetches = () => reads.filter((t) => t === 'units').length;

beforeEach(() => {
  vi.useFakeTimers();
  reads = [];
  calls = [];
  handlers = [];
  feedPages = [];
  getUser.mockReset();
  channel.mockReset();
  removeChannel.mockReset();
  profileRow = { id: 'user-1', nation_id: 'B', role: 'Player' };
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  // Capture every handler so a test can replay an interval advance's burst.
  channel.mockReturnValue({
    on: function (_evt: string, _cfg: unknown, cb: () => void) {
      handlers.push(cb);
      return this;
    },
    subscribe: function () {
      return this;
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** Mount, and wait until init() has finished its first fetch and subscribed. */
async function mountAndSettle() {
  await act(async () => {
    render(
      <GameProvider>
        <Probe />
      </GameProvider>,
    );
  });
  await vi.waitFor(() => expect(handlers.length).toBeGreaterThan(5));
}

/** Fire realtime handlers and let the coalescing window elapse, inside act(). */
async function fireAndSettle(fire: () => void, ms: number) {
  await act(async () => {
    fire();
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('refetch coalescing', () => {
  it('collapses a burst of realtime messages into ONE refetch', async () => {
    await mountAndSettle();
    const initial = fullFetches();

    // An interval advance: the player's nation, units, facilities, feed, notifications and the
    // global game_state row all change inside a few hundred ms of each other.
    await act(async () => {
      for (const fire of handlers.slice(0, 12)) fire();
    });

    // Nothing should have gone out yet — the window is still open.
    expect(fullFetches()).toBe(initial);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    // Exactly one refetch for the whole burst. Before coalescing this was 12.
    expect(fullFetches()).toBe(initial + 1);
  });

  it('a steady trickle still refetches — a burst can delay a refresh, never starve it', async () => {
    await mountAndSettle();
    const initial = fullFetches();

    // coalesce() caps the delay at 5x the window, so a change every 200ms (which keeps
    // re-arming the 300ms debounce) must still flush rather than being postponed forever.
    for (let i = 0; i < 12; i++) {
      await fireAndSettle(() => handlers[0](), 200);
    }

    expect(fullFetches()).toBeGreaterThan(initial);
  });

  it('cancels a pending refetch on unmount', async () => {
    let unmount!: () => void;
    await act(async () => {
      ({ unmount } = render(
        <GameProvider>
          <Probe />
        </GameProvider>,
      ));
    });
    await vi.waitFor(() => expect(handlers.length).toBeGreaterThan(5));
    const initial = fullFetches();

    await act(async () => {
      handlers[0]();
      unmount();
      await vi.advanceTimersByTimeAsync(1000);
    });

    // A refetch that lands after unmount is a wasted 25 queries and a React state update on a
    // dead tree.
    expect(fullFetches()).toBe(initial);
  });
});

describe('game_feed read shape', () => {
  const feedCalls = () => calls.filter((c) => c.table === 'game_feed');
  const feedReads = () => reads.filter((t) => t === 'game_feed').length;
  const nationFilters = () =>
    feedCalls().filter((c) => c.method === 'eq' && c.args[0] === 'nation');

  it('a PLAYER asks for their own nation only, so the planner can use an index', async () => {
    profileRow = { id: 'user-1', nation_id: 'B', role: 'Player' };
    await mountAndSettle();

    expect(nationFilters()).toEqual([
      { table: 'game_feed', method: 'eq', args: ['nation', 'B'] },
    ]);
  });

  it('a PLAYER does NOT pay for the cross-nation admin read', async () => {
    profileRow = { id: 'user-1', nation_id: 'B', role: 'Player' };
    await mountAndSettle();

    // One read: their own feed. RLS would return nothing from the global one anyway, so a player
    // must not be charged a query for it.
    expect(feedReads()).toBe(1);
  });

  it("an ADMIN gets BOTH their own nation's feed and the unscoped one", async () => {
    // The regression this pins: the Admin used to get ONLY the unscoped read, and the dashboard
    // filtered it to their own nation in JS. With 26 nations writing events that left 11 rows of
    // 50 on a surface whose whole purpose is to be a complete dispute record.
    profileRow = { id: 'user-1', nation_id: 'A', role: 'Admin' };
    await mountAndSettle();

    expect(feedReads()).toBe(2);
    expect(nationFilters()).toEqual([
      { table: 'game_feed', method: 'eq', args: ['nation', 'A'] },
    ]);
  });

  it('asks for one PAGE, not the old hardcoded 999', async () => {
    await mountAndSettle();

    expect(feedCalls()).toEqual(
      expect.arrayContaining([{ table: 'game_feed', method: 'limit', args: [GAME_FEED_PAGE] }]),
    );
    // The first page is paid by every player on every refresh, so this must stay small.
    expect(GAME_FEED_PAGE).toBeLessThanOrEqual(100);
  });
});

// ── Lazy history ────────────────────────────────────────────────────────────────────────────────
// The feed is a dispute record, so "how far back can you see" is a correctness property. The
// first page is small because every player pays for it on every refresh; everything older is
// fetched only when a player asks. These pin the two parts that are easy to get wrong.

/** A page of feed rows, newest first, ending at `oldest`. */
function page(startId: number, count: number, day: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: startId + i,
    nation: 'B',
    body: `event ${startId + i}`,
    interval: 1,
    cycle: 1,
    point_value: 1,
    created_at: `2026-12-${String(day).padStart(2, '0')}T10:${String(59 - i).padStart(2, '0')}:00Z`,
  }));
}

function FeedProbe() {
  const { gameFeed, feedHasMore, loadMoreFeed } = useGameData();
  return (
    <div>
      <span data-testid="count">{gameFeed.length}</span>
      <span data-testid="more">{String(feedHasMore)}</span>
      <button onClick={() => void loadMoreFeed('nation')}>more</button>
    </div>
  );
}

async function mountFeedProbe() {
  await act(async () => {
    render(
      <GameProvider>
        <FeedProbe />
      </GameProvider>,
    );
  });
  await vi.waitFor(() => expect(handlers.length).toBeGreaterThan(5));
}

describe('lazy feed history', () => {
  it('pages older events with a KEYSET cursor, not OFFSET', async () => {
    const first = page(100, GAME_FEED_PAGE, 2);
    feedPages = [first, page(50, GAME_FEED_PAGE, 1)];
    await mountFeedProbe();

    expect(screen.getByTestId('count').textContent).toBe(String(GAME_FEED_PAGE));
    expect(screen.getByTestId('more').textContent).toBe('true');

    calls = [];
    await act(async () => {
      fireEvent.click(screen.getByText('more'));
    });

    const feedCalls = calls.filter((c) => c.table === 'game_feed');
    const oldest = first[first.length - 1].created_at;
    // Keyset: "older than the oldest row I hold". Flat cost at any depth, where OFFSET has to
    // walk and discard everything it skips.
    expect(feedCalls).toEqual(
      expect.arrayContaining([{ table: 'game_feed', method: 'lt', args: ['created_at', oldest] }]),
    );
    expect(feedCalls.some((c) => c.method === 'offset')).toBe(false);
    // Still scoped to the nation, and still one page at a time.
    expect(feedCalls).toEqual(
      expect.arrayContaining([
        { table: 'game_feed', method: 'eq', args: ['nation', 'B'] },
        { table: 'game_feed', method: 'limit', args: [GAME_FEED_PAGE] },
      ]),
    );
    await vi.waitFor(() =>
      expect(screen.getByTestId('count').textContent).toBe(String(GAME_FEED_PAGE * 2)),
    );
  });

  it('stops offering more once a short page comes back', async () => {
    feedPages = [page(100, GAME_FEED_PAGE, 2), page(50, 3, 1)];
    await mountFeedProbe();

    await act(async () => {
      fireEvent.click(screen.getByText('more'));
    });

    await vi.waitFor(() => expect(screen.getByTestId('more').textContent).toBe('false'));
    expect(screen.getByTestId('count').textContent).toBe(String(GAME_FEED_PAGE + 3));
  });

  it('a REFRESH does not throw away history the player already paged in', async () => {
    // The trap: fetchData runs on every realtime burst, so a naive setGameFeed(page) would yank a
    // player who had scrolled back through five pages right back to the newest 50 the moment
    // anything in the game changed.
    const first = page(100, GAME_FEED_PAGE, 2);
    feedPages = [first, page(50, GAME_FEED_PAGE, 1)];
    await mountFeedProbe();
    await act(async () => {
      fireEvent.click(screen.getByText('more'));
    });
    await vi.waitFor(() =>
      expect(screen.getByTestId('count').textContent).toBe(String(GAME_FEED_PAGE * 2)),
    );

    // An interval advance: the refetch returns the same newest page, overlapping what is held.
    feedPages = [first];
    await act(async () => {
      handlers[0]();
      await vi.advanceTimersByTimeAsync(400);
    });

    await vi.waitFor(() =>
      expect(screen.getByTestId('count').textContent).toBe(String(GAME_FEED_PAGE * 2)),
    );
  });

  it('resets rather than stitching a gap when a refresh does not overlap', async () => {
    // More than a page of events since the last refresh means there is a hole between the new
    // rows and the held ones. Showing them as continuous history would be a lie in a record
    // people use to settle arguments, so the fresh page replaces what was there.
    feedPages = [page(100, GAME_FEED_PAGE, 2), page(50, GAME_FEED_PAGE, 1)];
    await mountFeedProbe();
    await act(async () => {
      fireEvent.click(screen.getByText('more'));
    });
    await vi.waitFor(() =>
      expect(screen.getByTestId('count').textContent).toBe(String(GAME_FEED_PAGE * 2)),
    );

    feedPages = [page(900, GAME_FEED_PAGE, 3)]; // entirely different ids
    await act(async () => {
      handlers[0]();
      await vi.advanceTimersByTimeAsync(400);
    });

    await vi.waitFor(() =>
      expect(screen.getByTestId('count').textContent).toBe(String(GAME_FEED_PAGE)),
    );
    expect(screen.getByTestId('more').textContent).toBe('true');
  });
});
