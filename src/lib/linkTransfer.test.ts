import { describe, it, expect } from 'vitest';
import {
  transferableStock,
  resourceColumnsOf,
  transferRefusal,
  linkTransferSucceeded,
} from './linkTransfer';

// A facility row has ore columns; a settlement row does not. That difference is the whole reason
// transferableStock asks the target row rather than trusting the source.
const facilityRow = { global_id: 1, iron_ore: 0, coal: 0, food: 0, steel: 0 };
const settlementRow = { global_id: 2, coal: 0, food: 0, steel: 0 };
const NAMES = ['Coal', 'Food', 'Steel', 'Iron Ore'];

describe('resourceColumnsOf', () => {
  it('reads what a kind can store off one of its rows', () => {
    expect([...resourceColumnsOf(facilityRow, NAMES)].sort()).toEqual(['Coal', 'Food', 'Iron Ore', 'Steel']);
    expect([...resourceColumnsOf(settlementRow, NAMES)].sort()).toEqual(['Coal', 'Food', 'Steel']);
  });

  it('is empty for a row it has not got', () => {
    expect(resourceColumnsOf(null, NAMES).size).toBe(0);
  });
});

describe('transferableStock', () => {
  it('offers what the source holds when the target can hold it too', () => {
    const held = [{ resource: 'Coal', amount: 10 }, { resource: 'Food', amount: 4 }];
    expect(transferableStock(held, resourceColumnsOf(settlementRow, NAMES))).toEqual(held);
  });

  it('drops a resource the TARGET has no column for', () => {
    const held = [{ resource: 'Iron Ore', amount: 9 }, { resource: 'Coal', amount: 2 }];
    // A settlement cannot hold ore; offering it would earn a refusal from the server.
    expect(transferableStock(held, resourceColumnsOf(settlementRow, NAMES))).toEqual([
      { resource: 'Coal', amount: 2 },
    ]);
  });

  it('allows ore between two facilities', () => {
    const held = [{ resource: 'Iron Ore', amount: 9 }];
    expect(transferableStock(held, resourceColumnsOf(facilityRow, NAMES))).toEqual(held);
  });

  it('filters nothing when the target is unknown, which is every FOREIGN piece', () => {
    // RLS hides another nation's row, so we know the piece exists and nothing more. Hiding a move
    // that would have worked is worse than letting the server refuse one that would not.
    const held = [{ resource: 'Iron Ore', amount: 9 }, { resource: 'Coal', amount: 2 }];
    expect(transferableStock(held, null)).toEqual(held);
  });

  it('offers nothing when the source holds nothing', () => {
    expect(transferableStock([], resourceColumnsOf(settlementRow, NAMES))).toEqual([]);
  });
});

describe('transferRefusal', () => {
  it('accepts a sensible amount', () => {
    expect(transferRefusal(5, 10)).toBeNull();
    expect(transferRefusal(10, 10)).toBeNull(); // all of it is fine
  });

  it('refuses zero, negatives and nonsense', () => {
    expect(transferRefusal(0, 10)).toMatch(/above zero/);
    expect(transferRefusal(-3, 10)).toMatch(/above zero/);
    expect(transferRefusal(Number.NaN, 10)).toMatch(/above zero/);
  });

  it('refuses fractions', () => {
    expect(transferRefusal(1.5, 10)).toMatch(/whole units/);
  });

  it('refuses more than is there, and says how much there is', () => {
    expect(transferRefusal(11, 10)).toBe('There is only 10 to send.');
  });
});

// Pinned to the exact strings link_transfer / link_transfer_apply return (read from pg_proc on
// 2026-12-14). A refusal is a SUCCESSFUL rpc call, so this text is the only signal there is.
describe('reading the transfer verdict', () => {
  it('accepts success', () => {
    expect(linkTransferSucceeded('Transferred 5 Coal.')).toBe(true);
    expect(linkTransferSucceeded('Transferred 1 Iron Ore.')).toBe(true);
  });

  it('treats every refusal as a refusal', () => {
    for (const said of [
      'Amount must be a positive number.',
      'Cannot transfer to the same piece.',
      'Unknown resource: Cheese',
      'Invalid piece kind (want facility or settlement).',
      'Piece not found.',
      'Cross-nation transfer is not allowed.',
      'A settlement cannot hold Iron Ore.',
      'Those pieces are not in the same link.',
      'Nothing available to transfer.',
      'Insufficient Coal (have 2, need 5).',
    ]) {
      expect(linkTransferSucceeded(said)).toBe(false);
    }
  });
});
