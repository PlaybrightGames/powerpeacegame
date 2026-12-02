// Every nation's board, live — the client half of migration 20260911160000.
//
// A signed-in provider joins the PRIVATE Realtime topic `board`, and a "board_changed" broadcast
// re-reads ONLY the two shared board views — never the twenty-odd queries of a full nation fetch,
// because this fires whenever ANY nation moves a piece. Bursts collapse into one re-read.
import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const tables: string[] = [];
const channelCalls: unknown[][] = [];
const handlers: Record<string, () => void> = {};
const setAuth = vi.fn(() => Promise.resolve());

function makeQuery(table: string) {
  tables.push(table);
  const result =
    table === 'profiles'
      ? { data: { id: 'u1', nation_id: 'A', role: 'Player' }, error: null }
      : { data: [], error: null };
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'or', 'order', 'limit']) q[m] = () => q;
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

import { GameProvider } from './GameContext';

beforeEach(() => {
  tables.length = 0;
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
    expect(tables).toEqual(['board_pieces', 'world_shipments']);
  });
});
