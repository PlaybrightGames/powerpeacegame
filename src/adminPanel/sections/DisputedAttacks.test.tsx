// The host's disputed-attacks list on its own (MILITARY_DESIGN.md §5.2 E3). Pure props in, clicks
// out: no database or context is involved. AdminPanel.test.tsx covers reading it and opening the
// nation window from it.
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';
import type { AdminPiece, DisputedAttack } from '../adminApi';
import { DisputedAttacks } from './DisputedAttacks';

const NOW = new Date().toISOString();

const TANK_HIT: DisputedAttack = {
  id: 7,
  created_at: NOW,
  aggressor_nation: 'A',
  victim_nation: 'B',
  aggressor_label: 'Tank (ID: 3)',
  damage: 25,
  victim_unit: null,
  victim_facility: 41,
  victim_settlement: null,
  dispute_reason: 'the tank was 5 cells away',
};

/** A missile hit that destroyed its target: the missile is spent and the server cleared the piece. */
const MISSILE_KILL: DisputedAttack = {
  id: 6,
  created_at: NOW,
  aggressor_nation: 'C',
  victim_nation: 'B',
  aggressor_label: 'Cruise Missile',
  damage: 25,
  victim_unit: null,
  victim_facility: null,
  victim_settlement: null,
  dispute_reason: null,
};

const FACTORY: AdminPiece = {
  kind: 'facility',
  global_id: 41,
  piece_type: 'Factory',
  type_id: 3,
  custom_name: null,
  health: 75,
  max_health: 100,
  planet_id: 'p0',
  resources: {},
};

function show(props: Partial<Parameters<typeof DisputedAttacks>[0]> = {}) {
  const onOpenNation = vi.fn();
  const utils = render(
    <DisputedAttacks
      disputes={[TANK_HIT, MISSILE_KILL]}
      piecesByNation={new Map([['B', [FACTORY]]])}
      error={null}
      onOpenNation={onOpenNation}
      {...props}
    />,
  );
  return { ...utils, onOpenNation };
}

const items = () => within(screen.getByRole('list')).getAllByRole('listitem');

describe('DisputedAttacks', () => {
  it('lists each dispute: who, with what, what was hit and how it stands, the damage and the reason', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Disputed attacks · 2' })).toBeInTheDocument();
    const [first, second] = items();
    expect(within(first).getByText('Nation A attacked Nation B')).toBeInTheDocument();
    expect(within(first).getByText('25 damage')).toBeInTheDocument();
    expect(within(first).getByText('Tank (ID: 3)')).toBeInTheDocument();
    expect(within(first).getByText('Factory #3 · health now 75 of 100')).toBeInTheDocument();
    expect(within(first).getByText('“the tank was 5 cells away”')).toBeInTheDocument();
    expect(within(first).getByText('just now')).toBeInTheDocument();

    expect(within(second).getByText('Nation C attacked Nation B')).toBeInTheDocument();
    expect(within(second).getByText('Cruise Missile')).toBeInTheDocument();
    expect(within(second).getByText('A piece, no longer on the board')).toBeInTheDocument();
    expect(within(second).getByText('None given')).toBeInTheDocument();
  });

  it('pairs each fact with its label, as a description list', () => {
    show();
    const [first] = items();
    const terms = within(first).getAllByRole('term').map((t) => t.textContent);
    expect(terms).toEqual(['With', 'Hit', 'Reason', 'When']);
  });

  it('leaves the reason out — rather than saying none was given — when the row carries no reason', () => {
    const noReasonColumn: DisputedAttack = { ...TANK_HIT };
    delete noReasonColumn.dispute_reason;
    show({ disputes: [noReasonColumn] });
    expect(within(items()[0]).getAllByRole('term').map((t) => t.textContent)).toEqual(['With', 'Hit', 'When']);
    expect(screen.queryByText('None given')).not.toBeInTheDocument();
  });

  it('opens the nation hit on the piece hit, and the attacker on its own', () => {
    const { onOpenNation } = show();
    const [first] = items();
    fireEvent.click(within(first).getByRole('button', { name: 'Open Nation B (hit)' }));
    expect(onOpenNation).toHaveBeenLastCalledWith('B', { kind: 'facility', global_id: 41 });
    fireEvent.click(within(first).getByRole('button', { name: 'Open Nation A (attacker)' }));
    expect(onOpenNation).toHaveBeenLastCalledWith('A', null);
  });

  it('opens the nation hit without a piece when the piece is gone', () => {
    const { onOpenNation } = show();
    fireEvent.click(within(items()[1]).getByRole('button', { name: 'Open Nation B (hit)' }));
    expect(onOpenNation).toHaveBeenLastCalledWith('B', null);
  });

  it('still opens the piece when its nation\'s pieces could not be read — the window reads them itself', () => {
    const { onOpenNation } = show({ piecesByNation: new Map() });
    const [first] = items();
    expect(within(first).getByText('A facility (its current state could not be read)')).toBeInTheDocument();
    fireEvent.click(within(first).getByRole('button', { name: 'Open Nation B (hit)' }));
    expect(onOpenNation).toHaveBeenLastCalledWith('B', { kind: 'facility', global_id: 41 });
  });

  it('ties each button to its dispute, so "Open Nation B" says which attack it is for', () => {
    show();
    const button = within(items()[0]).getByRole('button', { name: 'Open Nation B (hit)' });
    expect(button).toHaveAccessibleDescription('Nation A attacked Nation B 25 damage');
  });

  it('offers no button for a nation the row does not record', () => {
    show({ disputes: [{ ...TANK_HIT, aggressor_nation: null }] });
    expect(within(items()[0]).getAllByRole('button').map((b) => b.textContent)).toEqual(['Open Nation B (hit)']);
  });

  it('says when there are none, while loading, and when the list could not be read', () => {
    const { rerender, onOpenNation } = show({ disputes: [] });
    expect(screen.getByText('No disputed attacks.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Disputed attacks · 0' })).toBeInTheDocument();

    rerender(<DisputedAttacks disputes={null} piecesByNation={new Map()} error={null} onOpenNation={onOpenNation} />);
    expect(screen.getByText('Loading disputes…')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Disputed attacks' })).toBeInTheDocument();

    rerender(
      <DisputedAttacks disputes={[TANK_HIT]} piecesByNation={new Map()} error="Could not load the disputed attacks." onOpenNation={onOpenNation} />,
    );
    expect(screen.getByText('Could not load the disputed attacks.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('marks a full page of disputes with a +, since older ones are not shown', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ ...TANK_HIT, id: i + 1 }));
    show({ disputes: many });
    expect(screen.getByRole('heading', { name: 'Disputed attacks · 50+' })).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = show();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no WCAG A/AA accessibility violations when empty', async () => {
    const { container } = show({ disputes: [] });
    expect(await axe(container)).toHaveNoViolations();
  });
});
