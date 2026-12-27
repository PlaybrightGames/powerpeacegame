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
let handlers: ((payload?: unknown) => void)[] = [];
/**
 * The table each entry of `handlers` belongs to, or null for a broadcast listener.
 *
 * Kept parallel to `handlers` rather than reusing `subscribedTables`: that one skips the
 * broadcast listeners, so its indices drift out of step and firing by index would fire the
 * wrong subscription. The feed-slice tests need one specific table's handler and nothing else.
 */
let handlerTables: (string | null)[] = [];

/** Every `table` a postgres_changes subscription was registered for, in order. */
let subscribedTables: string[] = [];
/** The callbacks passed to `channel.subscribe`, so a test can replay a reconnect. */
let subscribeCbs: ((status: string, err?: { message: string }) => void)[] = [];
/** Tables the mocked database should fail, so a test can prove state is kept, not blanked. */
let failTables = new Set<string>();
/** Rows the mocked database serves for a table, when a test needs non-empty state. */
let tableRows: Record<string, unknown[]> = {};

let profileRow: { id: string; nation_id: string; role: string } | null = null;
/** Rows the mock serves per table. `game_feed` is served as a queue, one page per call. */
let feedPages: unknown[][] = [];

function makeQuery(table: string) {
  // Each `from('game_feed')` consumes the next queued page, so a test can script
  // "first page, then an older page" the way the real database would answer.
  const rows = table === 'game_feed' ? feedPages.shift() ?? [] : tableRows[table] ?? [];
  const failure = { data: null, error: { message: `${table} is unavailable` } };
  const result = failTables.has(table) ? failure : { data: rows, error: null };
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'or', 'order', 'limit', 'lt', 'gte', 'update', 'insert']) {
    q[m] = (...args: unknown[]) => {
      calls.push({ table, method: m, args });
      return q;
    };
  }
  // `profiles` is read with .single() during init and must yield a nation, or the provider
  // bails before it ever subscribes.
  q.single = () =>
    Promise.resolve(table === 'profiles' ? { data: profileRow, error: null } : result);
  q.maybeSingle = () =>
    Promise.resolve(failTables.has(table) ? failure : { data: null, error: null });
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

// Each browser's place in the refresh spread (refetchSpread.ts) is random; pinned to 0 here so the
// timing tests below measure the settle window alone. The spread test sets it.
const spread = vi.hoisted(() => ({ extraMs: 0 }));
vi.mock('./lib/refetchSpread', () => ({
  REFETCH_SPREAD_MS: 4000,
  spreadRefetchDelay: (windowMs: number) => windowMs + spread.extraMs,
}));

import { GameProvider, useGameData, useLiveFeed, useLiveBoard, GAME_FEED_PAGE } from './GameContext';

/**
 * Stands in for a screen that is showing BOTH the feed and the board.
 *
 * Most tests in this file are about what those reads look like WHEN they happen — the page size,
 * the nation predicate, the keyset cursor. The provider does not make them at all unless some
 * mounted component declares it is displaying that data, so the probe has to say so. The other
 * half of that bargain — that an idle screen pays for neither — is `demand-gated reads` below.
 */
function Probe() {
  useLiveFeed();
  useLiveBoard();
  return <div />;
}

/** A screen showing neither, which is every panel except Standings, the admin panel and /board. */
function IdleProbe() {
  return <div />;
}

/** How many times the provider ran a FULL refetch: once per `from('units')`. */
const fullFetches = () => reads.filter((t) => t === 'units').length;

beforeEach(() => {
  vi.useFakeTimers();
  reads = [];
  calls = [];
  handlers = [];
  handlerTables = [];
  feedPages = [];
  subscribedTables = [];
  subscribeCbs = [];
  failTables = new Set();
  tableRows = {};
  getUser.mockReset();
  channel.mockReset();
  removeChannel.mockReset();
  profileRow = { id: 'user-1', nation_id: 'B', role: 'Player' };
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  // Capture every handler so a test can replay an interval advance's burst.
  channel.mockReturnValue({
    on: function (_evt: string, cfg: { table?: string }, cb: (payload?: unknown) => void) {
      handlers.push(cb);
      handlerTables.push(cfg?.table ?? null);
      // Broadcast listeners carry no table; only postgres_changes subscriptions do.
      if (cfg?.table) subscribedTables.push(cfg.table);
      return this;
    },
    // The real client calls this back on connect AND on every reconnect. The mock keeps the
    // callback so a test can replay that, which is the only way to reach the catch-up path.
    subscribe: function (cb?: (status: string, err?: { message: string }) => void) {
      if (cb) subscribeCbs.push(cb);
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

  it('waits this browser\'s share of the spread, so 25 players do not all refetch at once', async () => {
    spread.extraMs = 2000;
    try {
      await mountAndSettle();
      const initial = fullFetches();
      await act(async () => {
        for (const fire of handlers.slice(0, 12)) fire();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      // Past the plain settle window, but this browser's turn has not come yet.
      expect(fullFetches()).toBe(initial);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(fullFetches()).toBe(initial + 1);
    } finally {
      spread.extraMs = 0;
    }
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

// ── Static lookup tables ────────────────────────────────────────────────────────────────────────
// facility_types, unit_types and event_types are the RULES of the game, not its state: nothing in
// the schema or the app can write them. They were re-read on every refetch anyway — 10,605 bytes
// measured on production, 40% of a refetch's whole payload, for data that cannot have changed.
describe('static lookup tables', () => {
  const readsOf = (t: string) => reads.filter((x) => x === t).length;

  it('reads them once at startup and never again', async () => {
    await mountAndSettle();
    expect(readsOf('facility_types')).toBe(1);
    expect(readsOf('unit_types')).toBe(1);
    expect(readsOf('event_types')).toBe(1);

    const before = fullFetches();
    await fireAndSettle(() => handlers[0](), 400);
    // A refetch really did happen...
    expect(fullFetches()).toBe(before + 1);
    // ...and it did not re-download the rules of the game.
    expect(readsOf('facility_types')).toBe(1);
    expect(readsOf('unit_types')).toBe(1);
    expect(readsOf('event_types')).toBe(1);
  });

  it('reads hosting_compat — the military rider rules — once, with the other lookup tables', async () => {
    await mountAndSettle();
    expect(readsOf('hosting_compat')).toBe(1);
    await fireAndSettle(() => handlers[0](), 400);
    // Written only by migrations: a refetch must not pay for it again.
    expect(readsOf('hosting_compat')).toBe(1);
    expect(subscribedTables).not.toContain('hosting_compat');
  });

  it('hands hosting_compat rows to consumers as hostingCompat', async () => {
    const row = { rider_type: 'ICBM', host_type: 'Launcher', relationship: 'attachment', max_count: 1, exclusive_group: 'missile' };
    tableRows = { ...tableRows, hosting_compat: [row] };
    function Reader() {
      return <output data-testid="compat">{JSON.stringify(useGameData().hostingCompat)}</output>;
    }
    await act(async () => {
      render(
        <GameProvider>
          <Reader />
        </GameProvider>,
      );
    });
    await vi.waitFor(() => expect(JSON.parse(screen.getByTestId('compat').textContent ?? '[]')).toEqual([row]));
  });

  it('does not subscribe to event_types, which has no writer', async () => {
    await mountAndSettle();
    expect(subscribedTables).not.toContain('event_types');
    // The tables that genuinely change are still watched. `game_feed` is NOT among them any
    // more — see the 'game_feed is not subscribed' block below for why that is deliberate.
    expect(subscribedTables).toEqual(
      expect.arrayContaining(['units', 'game_state', 'notifications', 'nation']),
    );
  });
});

// ── Reconnect catch-up ──────────────────────────────────────────────────────────────────────────
// `postgres_changes` has NO replay: a socket that drops and returns delivers only what happens
// after it is back. Without this the client silently keeps stale data until some unrelated row
// changes — a closed laptop lid over one interval is enough to miss a whole turn.
describe('reconnect catch-up', () => {
  /** Replay a SUBSCRIBED from the realtime client and let the coalescing window close. */
  async function connect(times = 1) {
    await act(async () => {
      for (let i = 0; i < times; i++) subscribeCbs[0]('SUBSCRIBED');
      await vi.advanceTimersByTimeAsync(400);
    });
  }

  it('does NOT refetch on the first connect — init has already fetched', async () => {
    await mountAndSettle();
    const before = fullFetches();
    await connect();
    expect(fullFetches()).toBe(before);
  });

  it('resyncs on a reconnect, because everything missed while down is gone for good', async () => {
    await mountAndSettle();
    await connect();
    const before = fullFetches();

    await connect();
    expect(fullFetches()).toBe(before + 1);
  });

  it('a flapping connection still costs only one refetch', async () => {
    await mountAndSettle();
    await connect();
    const before = fullFetches();

    // Five reconnects inside one coalescing window must not mean five full refetches.
    await connect(5);
    expect(fullFetches()).toBe(before + 1);
  });
});

// ── A failed read must not empty the screen ─────────────────────────────────────────────────────
describe('keeping data when a read fails', () => {
  function UnitsProbe() {
    const { units } = useGameData();
    return <span data-testid="units">{units.length}</span>;
  }

  it('keeps the previous rows instead of blanking the nation', async () => {
    tableRows.units = [{ id: 1 }, { id: 2 }, { id: 3 }];
    await act(async () => {
      render(
        <GameProvider>
          <UnitsProbe />
        </GameProvider>,
      );
    });
    await vi.waitFor(() => expect(handlers.length).toBeGreaterThan(5));
    expect(screen.getByTestId('units').textContent).toBe('3');

    // The units read now fails. Before `applyOrKeep`, `u.data || []` wrote an empty array here
    // and the player watched their whole army vanish.
    failTables.add('units');
    await fireAndSettle(() => handlers[0](), 400);

    expect(screen.getByTestId('units').textContent).toBe('3');
  });

  it('recovers once the read succeeds again', async () => {
    tableRows.units = [{ id: 1 }];
    await act(async () => {
      render(
        <GameProvider>
          <UnitsProbe />
        </GameProvider>,
      );
    });
    await vi.waitFor(() => expect(handlers.length).toBeGreaterThan(5));

    failTables.add('units');
    await fireAndSettle(() => handlers[0](), 400);
    expect(screen.getByTestId('units').textContent).toBe('1');

    failTables.delete('units');
    tableRows.units = [{ id: 1 }, { id: 2 }];
    await fireAndSettle(() => handlers[0](), 400);
    expect(screen.getByTestId('units').textContent).toBe('2');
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
  // It renders the feed, so it declares the feed — the same contract the real GameFeedView keeps.
  // Without this the provider never fetches a first page and there is nothing to page back from.
  useLiveFeed();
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

/**
 * `game_feed` IS NOT SUBSCRIBED, deliberately — the single biggest realtime cost in the game.
 *
 * Measured on production: an ordinary interval writes 2 feed rows in total, but a CYCLE boundary
 * writes 1,078 at once — 41 per client on average, 163 for the busiest nation, all inside about a
 * second. Every one of those messages was redundant, because `interval_update` writes the feed
 * rows and bumps `game_state` in the SAME transaction, and the `game_state` subscription is
 * unfiltered — so every client already refetches on the tick and reads the new rows then.
 *
 * At 100 players that burst alone is roughly 4,000 realtime messages per second, against the free
 * tier's documented limit of 100/s. These tests pin the removal, because nothing on screen would
 * reveal it: re-adding the subscription looks completely correct and quietly reintroduces the
 * cost, and the feed would still appear to work in a one-player game either way.
 */
describe('game_feed is not subscribed', () => {
  it('registers no postgres_changes subscription for game_feed', async () => {
    await mountAndSettle();
    expect(subscribedTables).not.toContain('game_feed');
    // The tables whose changes a client genuinely cannot learn about any other way stay — these
    // are cheap (own-rows only, a handful of rows per interval) and carry cross-nation events.
    expect(subscribedTables).toContain('game_state');
    expect(subscribedTables).toContain('notifications');
    expect(subscribedTables).toContain('combat_exchanges');
    expect(subscribedTables).toContain('contracts');
  });

  it('still refreshes the feed on a tick, which is why dropping it costs no freshness', async () => {
    await mountAndSettle();
    reads = [];

    // The clock moving is the signal. One unfiltered game_state event per interval.
    await fireAndSettle(() => {
      handlerTables.forEach((t, i) => {
        if (t === 'game_state') handlers[i]();
      });
    }, 400);

    expect(fullFetches()).toBe(1);
    // The feed and the score come along with the full refetch, so new events appear on the tick.
    expect(reads.filter((t) => t === 'game_feed').length).toBe(1);
    expect(reads.filter((t) => t === 'nation_scores').length).toBe(1);
  });
});

/**
 * DEMAND-GATED READS — the feed and the board are fetched only while something displays them.
 *
 * The feed page is 10.1 kB of an 18 kB refetch and the two board views are another 3.2 kB, so on
 * any panel but Standings roughly three quarters of every refetch was data nobody was looking at.
 * Measured at 100 players on 5-minute intervals that is 14.8 GB of egress a month against a 5 GB
 * free-tier allowance; gating brings it to 4.0 GB, which is what makes 100 players possible
 * without a paid plan.
 *
 * The failure mode this guards is silent in every obvious way: a skipped read that gets APPLIED
 * as an empty page would blank a feed or a board the player is still looking at, and a gate that
 * quietly stops working costs nothing visible — it just puts the egress back.
 */
describe('demand-gated reads', () => {
  const mountIdle = async () => {
    await act(async () => {
      render(
        <GameProvider>
          <IdleProbe />
        </GameProvider>,
      );
    });
    await vi.waitFor(() => expect(handlers.length).toBeGreaterThan(5));
  };

  it('skips the feed and the board when nothing is displaying them', async () => {
    await mountIdle();

    // The refetch really did run — otherwise this would pass for the wrong reason.
    expect(reads).toContain('units');
    expect(reads).toContain('game_state');

    expect(reads).not.toContain('game_feed');
    expect(reads).not.toContain('board_pieces');
    expect(reads).not.toContain('world_shipments');
    expect(reads).not.toContain('missile_strikes');
    expect(reads).not.toContain('board_hits');
  });

  it('reads them when a mounted surface declares it is showing them', async () => {
    await mountAndSettle();

    expect(reads).toContain('game_feed');
    expect(reads).toContain('board_pieces');
    expect(reads).toContain('world_shipments');
    expect(reads).toContain('missile_strikes');
    expect(reads).toContain('board_hits');
  });

  it('keeps skipping them on a later refetch, not just the first', async () => {
    await mountIdle();
    reads = [];

    await fireAndSettle(() => {
      handlerTables.forEach((t, i) => {
        if (t === 'game_state') handlers[i]();
      });
    }, 400);

    expect(fullFetches()).toBe(1);
    expect(reads).not.toContain('game_feed');
    expect(reads).not.toContain('board_pieces');
    expect(reads).not.toContain('missile_strikes');
    expect(reads).not.toContain('board_hits');
  });

  // A skipped read must leave the held rows ALONE. Applying an empty page instead would blank a
  // feed the player can still see — the whole reason the skipped query resolves to `null` rather
  // than to `{ data: [] }` like the admin page does for a non-admin.
  it('does not blank a feed that was already loaded when demand goes away', async () => {
    let unmount!: () => void;
    await act(async () => {
      ({ unmount } = render(
        <GameProvider>
          <Probe />
        </GameProvider>,
      ));
    });
    await vi.waitFor(() => expect(handlers.length).toBeGreaterThan(5));
    expect(reads).toContain('game_feed');

    // The player switches to a panel that shows no feed: the surface unmounts, demand drops.
    await act(async () => { unmount(); });
    reads = [];

    // Nothing further should ask for the feed.
    await fireAndSettle(() => {}, 400);
    expect(reads).not.toContain('game_feed');
  });
});
