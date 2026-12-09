import { describe, expect, it } from 'vitest';
import { scoreBreakdownFrom } from './scoreBreakdown';

describe('scoreBreakdownFrom', () => {
  it('keys each event type to its total and sums the grand total', () => {
    expect(
      scoreBreakdownFrom([
        { event_type: 'internal_shipment', total_points: 12 },
        { event_type: 'cr_missed', total_points: -9 },
      ]),
    ).toEqual({ internal_shipment: 12, cr_missed: -9, grand_total: 3 });
  });

  // PostgREST serialises bigint as a string, so the RPC's totals arrive as text.
  it('coerces string totals, which is how a bigint arrives over the wire', () => {
    expect(scoreBreakdownFrom([{ event_type: 'cr_made', total_points: '7' }])).toEqual({
      cr_made: 7,
      grand_total: 7,
    });
  });

  it('never produces NaN from a bad value — the screen would read "NaN Points"', () => {
    const out = scoreBreakdownFrom([
      { event_type: 'good', total_points: 5 },
      { event_type: 'bad', total_points: 'not a number' },
    ]);
    expect(out.bad).toBe(0);
    expect(out.grand_total).toBe(5);
  });

  it('still reports a grand_total of 0 for a nation that has scored nothing', () => {
    expect(scoreBreakdownFrom([])).toEqual({ grand_total: 0 });
    expect(scoreBreakdownFrom(null)).toEqual({ grand_total: 0 });
    expect(scoreBreakdownFrom(undefined)).toEqual({ grand_total: 0 });
  });

  it('keeps a negative grand total rather than clamping it', () => {
    // Nation B really is on -6552 in production; a leaderboard that hid that would be lying.
    expect(scoreBreakdownFrom([{ event_type: 'cr_missed', total_points: -6552 }]).grand_total).toBe(
      -6552,
    );
  });
});
