// Regression tests for the pure settlement-resource helpers in NationalResourceFlowTable.
//
// Why these exist: settlement rows are read dynamically (`s[getBackendKey(r)]`), and the
// Settlement index signature now admits `null` because the board-position columns
// (planet_id/q/r/layer) are nullable. A raw index read is no longer safe to compare or to
// call .toLocaleString() on, so all dynamic reads go through settlementAmount().
// These tests pin the coercion rules so a future refactor can't quietly reintroduce
// "undefined is not a number" or a null-vs-0 comparison bug in the ✅/⚠️ storage pills.
import { describe, it, expect, vi } from 'vitest';

// The module under test is a component file, so its imports have to be neutralised
// before it loads — we only want the two pure helpers it exports.
vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

import { settlementAmount, allSettlementsMeeting } from './NationalResourceFlowTable';
import type { Settlement } from '../../types';

/** A settlement with only the fields these helpers actually read. */
const settlement = (fields: Record<string, string | number | null>): Settlement =>
  ({ global_id: 1, name: 'Test', ...fields }) as unknown as Settlement;

describe('settlementAmount', () => {
  it('returns numeric amounts unchanged', () => {
    expect(settlementAmount(settlement({ steel: 250 }), 'steel')).toBe(250);
  });

  it('treats a null column as zero rather than propagating null', () => {
    // This is the case the nullable position columns introduced.
    expect(settlementAmount(settlement({ steel: null }), 'steel')).toBe(0);
  });

  it('treats a missing column as zero', () => {
    expect(settlementAmount(settlement({}), 'steel')).toBe(0);
  });

  it('coerces numeric strings, which is how bigint columns arrive over the wire', () => {
    expect(settlementAmount(settlement({ steel: '1200' }), 'steel')).toBe(1200);
  });

  it('falls back to zero for a non-numeric string instead of yielding NaN', () => {
    // NaN would poison every downstream comparison silently; 0 fails loudly-but-safely.
    expect(settlementAmount(settlement({ planet_id: 'acra' }), 'planet_id')).toBe(0);
  });

  it('preserves negative amounts (a deficit is meaningful, not an error)', () => {
    expect(settlementAmount(settlement({ steel: -40 }), 'steel')).toBe(-40);
  });
});

describe('allSettlementsMeeting', () => {
  it('is true when every settlement holds at least its consumption rate', () => {
    const s = [
      settlement({ steel: 100, steel_cr: 50 }),
      settlement({ steel: 50, steel_cr: 50 }), // exactly meeting counts as meeting
    ];
    expect(allSettlementsMeeting(s, 'Steel')).toBe(true);
  });

  it('is false when any single settlement falls short', () => {
    const s = [
      settlement({ steel: 100, steel_cr: 50 }),
      settlement({ steel: 10, steel_cr: 50 }),
    ];
    expect(allSettlementsMeeting(s, 'Steel')).toBe(false);
  });

  it('treats a null stockpile against a real rate as falling short', () => {
    // Before the null-safe read this compared `null < 50`, which JS coerces to 0 < 50 —
    // right answer by accident. Pinned here so the explicit rule survives a refactor.
    const s = [settlement({ steel: null, steel_cr: 50 })];
    expect(allSettlementsMeeting(s, 'Steel')).toBe(false);
  });

  it('is vacuously true with no settlements', () => {
    expect(allSettlementsMeeting([], 'Steel')).toBe(true);
  });
});
