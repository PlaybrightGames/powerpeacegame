// Every nation's board, live — the client half of migration 20260911160000.
//
// A signed-in provider joins the PRIVATE Realtime topic `board`, and a "board_changed" broadcast
// re-reads ONLY the shared board reads — the two board views and the missiles in the air — never
// the twenty-odd queries of a full nation fetch, because this fires whenever ANY nation moves a
// piece. Bursts collapse into one re-read.
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useGameData, useLiveBoard } from './GameContext';
import type { BoardHit, MissileStrike } from './types';

const tables: string[] = [];
/** Every `.eq(column, value)` asked of each table, so a test can see what was filtered. */
const filters: Record<string, [string, unknown][]> = {};
/** What `missile_strikes` answers: rows, or an error. */
let strikesResult: { data: unknown; error: { message: string } | null } = { data: [], error: null };
/** What `board_hits` answers: rows, or an error. */
let hitsResult: { data: unknown; error: { message: string } | null } = { data: [], error: null };
/** What `nuclear_wasteland` answers: rows, or an error. */
let wasteResult: { data: unknown; error: { message: string } | null } = { data: [], error: null };
/** Every builder call asked of `board_hits`, in order: `[method, ...args]`. */
const hitCalls: unknown[][] = [];
const channelCalls: unknown[][] = [];
const handlers: Record<string, () => void> = {};
const setAuth = vi.fn(() => Promise.resolve());

function makeQuery(table: string) {
  tables.push(table);
  const result =
    table === 'profiles'
      ? { data: { id: 'u1', nation_id: 'A', role: 'Player' }, error: null }
      : table === 'missile_strikes'
        ? strikesResult
        : table === 'board_hits'
          ? hitsResult
          : table === 'nuclear_wasteland'
            ? wasteResult
            : { data: [], error: null };
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'or', 'order', 'limit', 'gte']) {
    q[m] = (...args: unknown[]) => {
      if (table === 'board_hits') hitCalls.push([m, ...args]);
      return q;
    };
  }
  q.eq = (column: string, value: unknown) => {
    (filters[table] ??= []).push([column, value]);
    return q;
  };
  q.single = () => Promise.resolve(result);
  q.maybeSingle = () => Promise.resolve({ data: null, error: null });
  q.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej);
  return q;
}

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u1' } } }) },
    from: (table: string) => makeQuery(table),
    rpc: () => Promise.resolve({ data: [], error: null }),
    realtime: { setAuth: () => setAuth() },
    channel: (...args: unknown[]) => {
      channelCalls.push(args);
      const ch = {
        on: (type: string, filter: { event?: string }, cb: () => void) => {
          if (type === 'broadcast' && filter.event) handlers[filter.event] = cb;
          return ch;
        },
        subscribe: () => ch,
      };
      return ch;
    },
    removeChannel: () => {},
  },
}));

// Pin this browser's place in the refresh spread (refetchSpread.ts) to 0 so the timings below
// measure the settle window alone.
vi.mock('./lib/refetchSpread', () => ({
  REFETCH_SPREAD_MS: 4000,
  spreadRefetchDelay: (windowMs: number) => windowMs,
}));

import { GameProvider } from './GameContext';

beforeEach(() => {
  tables.length = 0;
  for (const k of Object.keys(filters)) delete filters[k];
  strikesResult = { data: [], error: null };
  wasteResult = { data: [], error: null };
  hitsResult = { data: [], error: null };
  hitCalls.length = 0;
  channelCalls.length = 0;
  for (const k of Object.keys(handlers)) delete handlers[k];
  setAuth.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('the live board broadcast', () => {
  it('a signed-in player joins the PRIVATE board channel, after handing Realtime their session', async () => {
    render(<GameProvider><div /></GameProvider>);
    await waitFor(() =>
      expect(channelCalls.some(([name, opts]) =>
        name === 'board' && (opts as { config?: { private?: boolean } })?.config?.private === true)).toBe(true),
    );
    expect(setAuth).toHaveBeenCalled();
  });

  it('a burst of board_changed messages re-reads ONLY the shared board views, once', async () => {
    render(<GameProvider><div /></GameProvider>);
    await waitFor(() => expect(handlers.board_changed).toBeDefined());
    tables.length = 0;
    vi.useFakeTimers();
    handlers.board_changed();
    handlers.board_changed();
    handlers.board_changed();
    vi.advanceTimersByTime(300);
    expect(tables).toEqual(['board_pieces', 'world_shipments', 'missile_strikes', 'board_hits', 'nuclear_wasteland']);
  });
});

describe('missiles in the air (MILITARY_DESIGN.md §5.2 E0)', () => {
  const strike = { id: 7, kind: 'strike', status: 'flying', missile_type: 'Cruise Missile' } as MissileStrike;
  let held: MissileStrike[] = [];
  function BoardProbe() {
    useLiveBoard();
    held = useGameData().missileStrikes;
    return null;
  }

  it('reads only the ones flying, and hands them to the board', async () => {
    strikesResult = { data: [strike], error: null };
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(held).toEqual([strike]));
    // Every read of the table carries the filter, and nothing else: never the whole history.
    expect(filters.missile_strikes.length).toBeGreaterThan(0);
    for (const filter of filters.missile_strikes) expect(filter).toEqual(['status', 'flying']);
  });

  it('re-reads them on the board broadcast', async () => {
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(handlers.board_changed).toBeDefined());
    strikesResult = { data: [strike], error: null };
    handlers.board_changed();
    await waitFor(() => expect(held).toEqual([strike]));
  });

  it('keeps what it holds when a re-read fails — a missile does not vanish on a dropped read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    strikesResult = { data: [strike], error: null };
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(held).toEqual([strike]));
    await waitFor(() => expect(handlers.board_changed).toBeDefined());
    strikesResult = { data: null, error: { message: 'relation "missile_strikes" does not exist' } };
    tables.length = 0;
    handlers.board_changed();
    await waitFor(() => expect(tables).toContain('missile_strikes'));
    await new Promise((r) => setTimeout(r, 50));
    expect(held).toEqual([strike]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('cells just hit (MILITARY_DESIGN.md §8.1 R2-9)', () => {
  const hit: BoardHit = {
    id: 3, created_at: '2026-12-16T10:00:00+00:00', planet_id: 'p1', q: 2, r: -1, cause: 'attack',
    pieces: [{ kind: 'unit', id: 70, piece_type: 'Tank', nation: 'B', layer: 0, facing: 0, destroyed: true }],
  };
  let held: BoardHit[] = [];
  function BoardProbe() {
    useLiveBoard();
    held = useGameData().boardHits;
    return null;
  }

  it('reads the last half-minute of them, newest first and capped, and hands them to the board', async () => {
    hitsResult = { data: [hit], error: null };
    const before = Date.now();
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(held).toEqual([hit]));
    const gte = hitCalls.find(([m]) => m === 'gte') as [string, string, string];
    expect(gte[1]).toBe('created_at');
    const since = Date.parse(gte[2]);
    expect(before - since).toBeGreaterThanOrEqual(29_000);
    expect(before - since).toBeLessThanOrEqual(31_000);
    expect(hitCalls).toContainEqual(['order', 'created_at', { ascending: false }]);
    expect(hitCalls.some(([m, n]) => m === 'limit' && typeof n === 'number' && n > 0 && n <= 100)).toBe(true);
  });

  it('re-reads them on the board broadcast', async () => {
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(handlers.board_changed).toBeDefined());
    hitsResult = { data: [hit], error: null };
    handlers.board_changed();
    await waitFor(() => expect(held).toEqual([hit]));
  });

  it('keeps what it holds when a re-read fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    hitsResult = { data: [hit], error: null };
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(held).toEqual([hit]));
    await waitFor(() => expect(handlers.board_changed).toBeDefined());
    hitsResult = { data: null, error: { message: 'relation "board_hits" does not exist' } };
    tables.length = 0;
    handlers.board_changed();
    await waitFor(() => expect(tables).toContain('board_hits'));
    await new Promise((r) => setTimeout(r, 50));
    expect(held).toEqual([hit]);
    warn.mockRestore();
  });
});

describe('nuclear wasteland (Nuclear Warhead, 2026-12-25)', () => {
  const cell = { planet_id: 'p1', q: 2, r: 0 };
  let held: { planet_id: string; q: number; r: number }[] = [];
  function BoardProbe() {
    useLiveBoard();
    held = useGameData().wastelandCells;
    return null;
  }

  it('reads it with the board and hands it to the board', async () => {
    wasteResult = { data: [cell], error: null };
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(held).toEqual([cell]));
  });

  it('is not read at all when nothing shows the board', async () => {
    render(<GameProvider><div /></GameProvider>);
    await waitFor(() => expect(tables).toContain('nation'));
    await new Promise((r) => setTimeout(r, 50));
    expect(tables).not.toContain('nuclear_wasteland');
  });

  it('re-reads it on the board broadcast, and keeps it when a re-read fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<GameProvider><BoardProbe /></GameProvider>);
    await waitFor(() => expect(handlers.board_changed).toBeDefined());
    wasteResult = { data: [cell], error: null };
    handlers.board_changed();
    await waitFor(() => expect(held).toEqual([cell]));
    wasteResult = { data: null, error: { message: 'relation "nuclear_wasteland" does not exist' } };
    tables.length = 0;
    handlers.board_changed();
    await waitFor(() => expect(tables).toContain('nuclear_wasteland'));
    await new Promise((r) => setTimeout(r, 50));
    expect(held).toEqual([cell]);
    warn.mockRestore();
  });
});
