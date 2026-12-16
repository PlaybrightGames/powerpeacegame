// The Military screen's incoming-missiles panel (MILITARY_DESIGN.md §5.2 E2). A nation sees a
// missile coming only through a radar on a placed host (rule 7, D13), and the panel reads the
// board's missiles only when such a radar exists — the free-tier half of this test.
import { act, render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

const mockLiveBoard = vi.fn();
vi.mock('../../GameContext', () => ({ useGameData: vi.fn(), useLiveBoard: () => mockLiveBoard() }));

import { IncomingMissiles } from './IncomingMissiles';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const NOW = Date.parse('2026-12-15T12:00:00Z');

// A Military Base on Acra with a Defense Radar attached to it (rule 2): Acra is watched.
const base = { global_id: 10, facility_type: 'Military Base', type_id: 1, custom_name: null, planet_id: 'p0', q: 0, r: 0, owner_nation: 'A' };
const radar = {
  global_id: 20, unit_type: 'Defense Radar', type_id: 1, custom_name: null, nation_id: 'A',
  planet_id: null, q: null, r: null, hosting: 'attachment', host_unit: null, host_facility: 10, inactive_facility: null, is_active: true,
};
const tank = {
  global_id: 30, unit_type: 'Tank', type_id: 3, custom_name: null, nation_id: 'A',
  planet_id: 'p0', q: 2, r: -1, hosting: null, host_unit: null, host_facility: null, inactive_facility: null, is_active: true, arrives_interval: null,
};

function strike(over: Record<string, unknown> = {}) {
  return {
    id: 1, nation_id: 'B', missile_type: 'Cruise Missile', kind: 'strike', target_strike_id: null,
    host_kind: 'facility', host_id: 99, host_type: 'Launcher', from_x: 0, from_z: 0,
    launched_interval: '12', impact_interval: '13.5', meet_interval: null, meet_x: null, meet_z: null,
    planet_id: 'p0', q: 2, r: -1, speed: 6, cost_cells: 9, damage: 25, splash_damage: 0, splash_radius: 0,
    status: 'flying', resolved_interval: null, created_at: '2026-12-15T11:59:00Z',
    ...over,
  };
}

const context = (over: Record<string, unknown> = {}) => ({
  nationId: 'A',
  units: [radar, tank],
  facilities: [base],
  settlements: [],
  planets: [{ planet_id: 'p0', slot: 0, name: 'Acra' }, { planet_id: 'p1', slot: 1, name: 'Magister' }],
  // Halfway through interval 12 of 8 minutes: game time 12.5.
  gameState: { interval: 12, next_interval_time: '2026-12-15T12:04:00Z', is_active: true, paused_remaining_ms: null, interval_length_ms: 480_000 },
  missileStrikes: [strike()],
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  mockLiveBoard.mockClear();
  mockUseGameData.mockReturnValue(context());
});
afterEach(() => vi.useRealTimers());

describe('IncomingMissiles', () => {
  it('without a radar on the board, says so — and does not read the board at all', () => {
    mockUseGameData.mockReturnValue(context({ units: [tank] }));
    render(<IncomingMissiles />);
    expect(screen.getByRole('heading', { name: 'Incoming missiles' })).toBeInTheDocument();
    expect(screen.getByText(/You have no radar on the board/)).toBeInTheDocument();
    expect(mockLiveBoard).not.toHaveBeenCalled();
  });

  it('a radar on a host stored in a base sees nothing (D13)', () => {
    const storedHost = { ...tank, global_id: 31, planet_id: null, q: null, r: null, inactive_facility: 10, is_active: true };
    const radarOnStored = { ...radar, host_facility: null, host_unit: 31 };
    mockUseGameData.mockReturnValue(context({ units: [storedHost, radarOnStored] }));
    render(<IncomingMissiles />);
    expect(screen.getByText(/You have no radar on the board/)).toBeInTheDocument();
    expect(mockLiveBoard).not.toHaveBeenCalled();
  });

  it('with a radar, declares the board and lists what is coming, where, when and what is there', () => {
    render(<IncomingMissiles />);
    expect(mockLiveBoard).toHaveBeenCalled();
    expect(screen.getByText('Your radar watches Acra.')).toBeInTheDocument();
    const item = screen.getByRole('listitem');
    expect(item).toHaveTextContent('Cruise Missile from Nation B → a cell on Acra');
    expect(item.textContent).not.toMatch(/\(-?\d+, ?-?\d+\)/);
    expect(item).toHaveTextContent('Lands in 1 interval (about 8 min) · 25 damage');
    expect(item).toHaveTextContent('Your pieces there: Tank #3');
    expect(item).toHaveTextContent('Can be shot down by one of your Cruise Missiles in range');
    // R2-2 (founder, 2026-12-16): shooting down is an attack too.
    expect(item).toHaveTextContent('it uses one of its host’s attacks this interval');
  });

  it('counts down while the game runs', () => {
    render(<IncomingMissiles />);
    expect(screen.getByRole('listitem')).toHaveTextContent('Lands in 1 interval (about 8 min)');
    // Two more minutes: a quarter interval later.
    act(() => {
      vi.setSystemTime(NOW + 120_000);
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole('listitem')).toHaveTextContent('Lands in under an interval (about 6 min)');
  });

  it('holds still while the game is paused', () => {
    mockUseGameData.mockReturnValue(
      context({ gameState: { interval: 12, next_interval_time: null, is_active: false, paused_remaining_ms: 240_000, interval_length_ms: 480_000 } }),
    );
    render(<IncomingMissiles />);
    expect(screen.getByRole('listitem')).toHaveTextContent('Lands in 1 interval (game paused)');
  });

  it('says an ICBM cannot be shot down', () => {
    mockUseGameData.mockReturnValue(
      context({ missileStrikes: [strike({ missile_type: 'ICBM', damage: 100, splash_damage: 25, splash_radius: 1 })] }),
    );
    render(<IncomingMissiles />);
    expect(screen.getByRole('listitem')).toHaveTextContent('An ICBM cannot be shot down.');
    expect(screen.getByRole('listitem')).toHaveTextContent('100 damage on the cell, 25 to each piece in the cells touching it');
  });

  it('is calm when nothing is headed anywhere it watches', () => {
    mockUseGameData.mockReturnValue(context({ missileStrikes: [strike({ planet_id: 'p1' }), strike({ id: 2, nation_id: 'A' })] }));
    render(<IncomingMissiles />);
    expect(screen.getByText('No missiles are headed anywhere your radar watches.')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations (no radar)', async () => {
    vi.useRealTimers();
    mockUseGameData.mockReturnValue(context({ units: [tank] }));
    const { container } = render(<IncomingMissiles />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations (missiles listed)', async () => {
    vi.useRealTimers();
    const { container } = render(<IncomingMissiles />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
