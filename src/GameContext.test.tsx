// GameProvider re-entrancy.
//
// Several surfaces wrap themselves in a GameProvider so they can be mounted standalone:
// the dashboard, the admin panel, and Board.tsx (served on its own at /board). Once the
// board is ALSO shown inside the dashboard as a tab, those providers nest.
//
// A naive provider would then run a second time: a duplicate full fetchData() on every
// change, and a second realtime subscription on the same channel name `game-room-${id}`.
// That is double the query load per player and two subscribers on one topic — and it gets
// worse in the planned backdrop mode, where the board is mounted for every view.
//
// These tests pin that nesting is a no-op. The failure they guard against is invisible in
// the UI: everything still renders correctly while quietly doing twice the work.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getUser = vi.fn();
const channel = vi.fn();
const removeChannel = vi.fn();

// Chainable stub: every builder method returns the same thenable, which resolves to an
// empty result. That covers .select().eq().single() and the bare .select() calls alike.
function makeQuery() {
  const result = { data: null, error: null };
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'or', 'order', 'limit', 'gte', 'update', 'insert']) {
    q[m] = () => q;
  }
  q.single = () => Promise.resolve(result);
  q.maybeSingle = () => Promise.resolve(result);
  q.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
  return q;
}

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: { getUser: (...a: unknown[]) => getUser(...a) },
    from: () => makeQuery(),
    rpc: () => Promise.resolve({ data: [], error: null }),
    channel: (...a: unknown[]) => channel(...a),
    removeChannel: (...a: unknown[]) => removeChannel(...a),
  },
}));

import { GameProvider, useGameData } from './GameContext';

function Probe() {
  const { nationId, loading } = useGameData();
  return <div data-testid="probe">{loading ? 'loading' : `nation:${nationId ?? 'none'}`}</div>;
}

beforeEach(() => {
  getUser.mockReset();
  channel.mockReset();
  removeChannel.mockReset();
  // No signed-in user: init() bails early, which is enough to count how many providers
  // actually started doing work.
  getUser.mockResolvedValue({ data: { user: null } });
  channel.mockReturnValue({ on: function () { return this; }, subscribe: () => {} });
});

describe('GameProvider re-entrancy', () => {
  it('a single provider initialises exactly once', async () => {
    render(<GameProvider><Probe /></GameProvider>);
    await waitFor(() => expect(getUser).toHaveBeenCalledTimes(1));
  });

  it('a NESTED provider does not initialise a second time', async () => {
    render(
      <GameProvider>
        <GameProvider>
          <Probe />
        </GameProvider>
      </GameProvider>,
    );
    // The inner provider must reuse the outer one. Two calls here would mean two full
    // data fetches and two realtime subscriptions per player.
    await waitFor(() => expect(getUser).toHaveBeenCalledTimes(1));
  });

  it('nesting three deep is still one initialisation', async () => {
    render(
      <GameProvider>
        <GameProvider>
          <GameProvider>
            <Probe />
          </GameProvider>
        </GameProvider>
      </GameProvider>,
    );
    await waitFor(() => expect(getUser).toHaveBeenCalledTimes(1));
  });

  it('children of a nested provider still receive the context', async () => {
    render(
      <GameProvider>
        <GameProvider>
          <Probe />
        </GameProvider>
      </GameProvider>,
    );
    // Re-entrancy must not cost the inner tree its data — if it rendered children without
    // a context, useGameData() would throw.
    await waitFor(() => expect(screen.getByTestId('probe')).toBeInTheDocument());
  });

  it('useGameData still throws when there is no provider at all', () => {
    // The re-entrancy check must not silently swallow a genuinely missing provider.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/must be used within GameProvider/);
    quiet.mockRestore();
  });
});
