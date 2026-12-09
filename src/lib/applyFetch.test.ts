import { describe, expect, it, vi } from 'vitest';
import { applyOrKeep } from './applyFetch';

describe('applyOrKeep', () => {
  it('applies rows from a successful read', () => {
    const set = vi.fn();
    const applied = applyOrKeep('units', { data: [{ id: 1 }], error: null }, [], set, vi.fn());
    expect(applied).toBe(true);
    expect(set).toHaveBeenCalledWith([{ id: 1 }]);
  });

  // THE REGRESSION. `setUnits(u.data || [])` turned a failed read into an empty nation on screen.
  it('does NOT blank state when the read failed', () => {
    const set = vi.fn();
    const warn = vi.fn();
    const applied = applyOrKeep(
      'units',
      { data: null, error: { message: 'statement timeout' } },
      [],
      set,
      warn,
    );
    expect(applied).toBe(false);
    expect(set).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('units'), 'statement timeout');
  });

  // A failure that happens to carry rows is still a failure — PostgREST can return a partial body
  // alongside an error, and trusting it would write half a nation into state.
  it('keeps previous data even if a failed read carried rows', () => {
    const set = vi.fn();
    applyOrKeep('units', { data: [{ id: 1 }], error: { message: 'boom' } }, [], set, vi.fn());
    expect(set).not.toHaveBeenCalled();
  });

  // `.maybeSingle()` answers {data: null, error: null} when there is simply no row. That is an
  // ANSWER, not a failure: clinging to a stale nation here would be the bug.
  it('applies a legitimate null from maybeSingle rather than treating it as an error', () => {
    const set = vi.fn();
    const applied = applyOrKeep<{ id: string } | null>(
      'nation',
      { data: null, error: null },
      null,
      set,
      vi.fn(),
    );
    expect(applied).toBe(true);
    expect(set).toHaveBeenCalledWith(null);
  });

  it('falls back to an empty list when a successful list read returned nothing', () => {
    const set = vi.fn();
    applyOrKeep('units', { data: null, error: null }, [], set, vi.fn());
    expect(set).toHaveBeenCalledWith([]);
  });

  // A query that was never issued must not blank the screen either.
  it('treats a missing result as a failure', () => {
    const set = vi.fn();
    const warn = vi.fn();
    expect(applyOrKeep('units', undefined, [], set, warn)).toBe(false);
    expect(set).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('units'), 'no result');
  });

  it('names the failing read so the console says which screen is stale', () => {
    const warn = vi.fn();
    applyOrKeep('contract_dues', { data: null, error: { message: 'x' } }, [], vi.fn(), warn);
    expect(warn.mock.calls[0][0]).toContain('contract_dues');
  });
});
