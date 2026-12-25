// IncomingMissilesLive: the incoming-missiles panel on its own clock. Built from the same rows and
// rules the board passes it; accessibility asserted alongside behaviour (jest-axe).
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../test/axe';
import { IncomingMissilesLive } from './IncomingMissilesLive';
import { boardFrames } from '../lib/boardFrames';
import type { CombatContext } from './combatBoard';
import type { Facility, HostingCompat, MissileStrike, Unit, UnitType } from '../types';

const ME = 'A';
const P = 'p1';
const frames = boardFrames(
  ['p0', 'p1', 'p2', 'p3'].map((planet_id, slot) => ({ planet_id, slot, spin_direction: 'counterclockwise' })),
);

const unit = (id: number, unit_type: string, extra: Partial<Unit> = {}): Unit =>
  ({
    global_id: id, type_id: id, unit_type, nation_id: ME, custom_name: null, planet_id: null, q: null, r: null,
    hosting: null, host_unit: null, host_facility: null, inactive_facility: null, is_active: true,
    route: null, departed_interval: null, arrives_interval: null, attacks_remaining: 1, ...extra,
  }) as unknown as Unit;
const base = { global_id: 11, type_id: 1, facility_type: 'Military Base', owner_nation: ME, custom_name: null, is_active: true, planet_id: P, q: 0, r: 3 } as unknown as Facility;
const ship = unit(1, 'Battleship', { planet_id: P, q: 0, r: 0 });
const missile = unit(2, 'Cruise Missile', { hosting: 'attachment', host_unit: 1 });
const radar = unit(5, 'Defense Radar', { hosting: 'attachment', host_facility: 11 });
const types = [
  { unit_type: 'Battleship', damage: 10, speed: 3, attack_range: 2 },
  { unit_type: 'Cruise Missile', damage: 25, speed: 6, attack_range: 24 },
] as unknown as UnitType[];
const compat: HostingCompat[] = [
  { rider_type: 'Cruise Missile', host_type: 'Battleship', relationship: 'attachment', max_count: 2, exclusive_group: null },
  { rider_type: 'Defense Radar', host_type: 'Military Base', relationship: 'attachment', max_count: 1, exclusive_group: null },
];

const ctx: Omit<CombatContext, 'now'> = {
  nationId: ME,
  units: [ship, missile, radar],
  facilities: [base],
  unitTypes: types,
  compat,
  boardRows: [
    { kind: 'facility', id: 11, nation: ME, type_key: 'Military Base', planet_id: P, q: 0, r: 3, layer: null, type_id: 1 },
    { kind: 'unit', id: 1, nation: ME, type_key: 'Battleship', planet_id: P, q: 0, r: 0, layer: null, type_id: 1 },
  ],
  planets: [{ planet_id: P, name: 'Magister' }],
  frames,
};

const strike: MissileStrike = {
  id: 50, nation_id: 'B', missile_type: 'Cruise Missile', kind: 'strike', target_strike_id: null,
  // From Acra's eastern edge (as in combatBoard.test.ts): from Acra's centre the missile would be
  // out of a Cruise Missile's 24-cell reach at the 1.125 cell, leaving nothing to shoot with.
  host_kind: 'unit', host_id: 77, host_type: 'Battleship', from_x: -12.5, from_z: -37.5,
  launched_interval: '10', impact_interval: '14', meet_interval: null, meet_x: null, meet_z: null,
  planet_id: P, q: 0, r: 0, speed: 6, cost_cells: 25.66, damage: 25, splash_damage: 0, splash_radius: 0,
  status: 'flying', resolved_interval: null, created_at: '2026-12-15T00:00:00Z',
};

afterEach(() => vi.useRealTimers());

describe('IncomingMissilesLive', () => {
  it('shows what the radar sees, with a Shoot down per interceptor, and passes axe', async () => {
    const onShootDown = vi.fn();
    const { container } = render(
      <IncomingMissilesLive strikes={[strike]} ctx={ctx} gameNow={() => 11} intervalMs={60_000}
        onShootDown={onShootDown} statusByStrike={{}} onFirePair={vi.fn()} statusByPair={{}} busyKey={null} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('1 incoming missile');
    expect(screen.getByText('Aimed at a cell on Magister — Battleship #1 (yours)')).toBeInTheDocument();
    expect(screen.getByText('3:00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /with Cruise Missile #2 on Battleship #1/ }));
    expect(onShootDown).toHaveBeenCalledWith(50, 2);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('counts down on its own clock', () => {
    vi.useFakeTimers();
    let t = 11;
    render(
      <IncomingMissilesLive strikes={[strike]} ctx={ctx} gameNow={() => t} intervalMs={60_000}
        onShootDown={vi.fn()} statusByStrike={{}} onFirePair={vi.fn()} statusByPair={{}} busyKey={null} />,
    );
    expect(screen.getByText('3:00')).toBeInTheDocument();
    t = 12.5;
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('1:30')).toBeInTheDocument();
  });

  // R2-3: a host with two Cruise Missiles fires both at once, at the two incoming missiles.
  it('offers a pair when a host carries two ready Cruise Missiles, and fires both in one call', async () => {
    const second = unit(3, 'Cruise Missile', { hosting: 'attachment', host_unit: 1 });
    const onFirePair = vi.fn();
    const { container } = render(
      <IncomingMissilesLive strikes={[strike, { ...strike, id: 51, impact_interval: '15' }]} ctx={{ ...ctx, units: [ship, missile, second, radar] }}
        gameNow={() => 11} intervalMs={60_000} onShootDown={vi.fn()} statusByStrike={{}} onFirePair={onFirePair} statusByPair={{}} busyKey={null} />,
    );
    expect(screen.getByRole('heading', { name: 'Fire a pair' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fire both Cruise Missiles from Battleship #1' }));
    expect(onFirePair).toHaveBeenCalledWith('unit:1', [{ missileId: 2, strikeId: 50 }, { missileId: 3, strikeId: 51 }]);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows nothing for your own launch, or without a radar', () => {
    const { container, rerender } = render(
      <IncomingMissilesLive strikes={[{ ...strike, nation_id: ME }]} ctx={ctx} gameNow={() => 11} intervalMs={60_000}
        onShootDown={vi.fn()} statusByStrike={{}} onFirePair={vi.fn()} statusByPair={{}} busyKey={null} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <IncomingMissilesLive strikes={[strike]} ctx={{ ...ctx, units: [ship, missile] }} gameNow={() => 11} intervalMs={60_000}
        onShootDown={vi.fn()} statusByStrike={{}} onFirePair={vi.fn()} statusByPair={{}} busyKey={null} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
