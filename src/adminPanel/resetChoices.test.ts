// The words and rules of the host's reset menu (founder, 2026-12-26).
import { describe, it, expect } from 'vitest';
import {
  NO_CHOICES,
  RESET_SHORTCUTS,
  anyChosen,
  effectiveChoices,
  resetOptions,
  resetSummary,
  type ResetCounts,
} from './resetChoices';

const COUNTS: ResetCounts = {
  feed: 33711, notifications: 66, scoring_events: 12, contracts: 4, host_log: 46, wasteland: 0,
  facilities: 13, units: 16, moving_units: 0, missiles_in_flight: 2, build_orders: 0, shipments: 1,
  cycle: 370, interval: 3705,
};

describe('resetOptions', () => {
  it('shows the real numbers beside each choice', () => {
    const byKey = Object.fromEntries(resetOptions(COUNTS).map((o) => [o.key, o]));
    expect(byKey.history.detail).toContain('The feed (33,711 events), notifications (66)');
    expect(byKey.clock.detail).toContain('Now cycle 370, interval 3,705.');
    expect(byKey.clock.detail).toContain('Missiles in flight (2) are cancelled.');
    expect(byKey.contracts.label).toBe('Contracts (4), with their clauses and dues');
    expect(byKey.host_log.label).toBe('Host change log (46 entries)');
    expect(byKey.facilities.label).toBe('Delete every facility (13)');
    expect(byKey.units.label).toBe('Delete every unit (16)');
    expect(byKey.points.detail).toContain('the 12 feed entries that scored points');
  });

  it('never offers settlements: they are always kept', () => {
    expect(resetOptions(COUNTS).map((o) => o.key)).not.toContain('settlements');
    expect(resetSummary(NO_CHOICES, COUNTS).kept).toContain('Settlements, where they stand');
  });

  it('reads sensibly before the numbers arrive', () => {
    expect(resetOptions(null).find((o) => o.key === 'units')?.label).toBe('Delete every unit (0)');
  });
});

describe('choices', () => {
  it('clearing the history clears points too', () => {
    expect(effectiveChoices({ ...NO_CHOICES, history: true }).points).toBe(true);
    expect(effectiveChoices({ ...NO_CHOICES, points: true }).history).toBe(false);
  });

  it('nothing ticked is nothing chosen', () => {
    expect(anyChosen(NO_CHOICES)).toBe(false);
    expect(anyChosen({ ...NO_CHOICES, money: true })).toBe(true);
  });

  it('has the founder\'s two restarts, and one that clears units too', () => {
    const [keep, facilities, both] = RESET_SHORTCUTS;
    expect(keep.choices).toMatchObject({ clock: true, history: true, money: true, materials: true, facilities: false, units: false });
    expect(facilities.choices).toMatchObject({ money: true, materials: true, facilities: true, units: false });
    expect(both.choices).toMatchObject({ facilities: true, units: true });
  });
});

describe('resetSummary', () => {
  it('lists what goes and what stays', () => {
    const { clears, kept } = resetSummary({ ...NO_CHOICES, history: true, money: true }, COUNTS);
    expect(clears).toEqual(['Game history', 'Points', 'Money (treasuries to 0)']);
    expect(kept).toEqual(
      expect.arrayContaining([
        'Cell terrain and land owners',
        'Nation colors, playing on/off, home positions',
        'Contracts (not ticked)',
        'Materials (not ticked)',
        'Facilities (not ticked)',
        'Units (not ticked)',
        'The clock (not ticked)',
      ]),
    );
    expect(kept).not.toContain('Points (not ticked)');
  });
});
