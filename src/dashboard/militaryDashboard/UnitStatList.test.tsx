import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { axe } from '../../test/axe';
import { UnitStatList } from './UnitStatList';
import type { UnitType } from '../../types';

const tank = { unit_type: 'Tank', max_health: 200, num_attacks: 2, damage: 40, attack_range: 3, speed: 5 } as unknown as UnitType;
const valueOf = (name: string) => screen.getByText(name).nextElementSibling?.textContent;

describe('UnitStatList', () => {
  it('spells every stat out, with no abbreviations', () => {
    render(<UnitStatList stats={tank} />);
    expect(valueOf('Damage')).toBe('40');
    expect(valueOf('Attacks / interval')).toBe('2');
    expect(valueOf('Attack range')).toBe('3');
    expect(valueOf('Speed')).toBe('5');
    expect(valueOf('Max health')).toBe('200');
  });

  it('shows current health against the maximum when it is given', () => {
    render(<UnitStatList stats={tank} health={150} />);
    expect(valueOf('Health')).toBe('150 / 200');
    expect(screen.queryByText('Max health')).not.toBeInTheDocument();
  });

  // Founder, 2026-12-14: "nothing to help the eye follow it" from a name across to its number.
  it('shades every other line so the eye can follow a name across to its number', () => {
    const { container } = render(<UnitStatList stats={tank} />);
    const lines = Array.from(container.querySelectorAll('dl > div')) as HTMLElement[];
    expect(lines.map(l => l.style.background !== '')).toEqual([true, false, true, false, true]);
  });

  it('shows no health line at all for a type that has no health (a missile), not "0 / 0"', () => {
    const missile = { ...tank, unit_type: 'Cruise Missile', max_health: 0 } as unknown as UnitType;
    render(<UnitStatList stats={missile} health={0} />);
    expect(screen.queryByText('Health')).not.toBeInTheDocument();
    expect(screen.queryByText('Max health')).not.toBeInTheDocument();
    expect(screen.getByText('Damage')).toBeInTheDocument();
  });

  it('says "No data" for a unit type it does not know', () => {
    render(<UnitStatList />);
    expect(screen.getByText('No data')).toBeInTheDocument();
  });

  it('is a description list (each name paired with its value) with no WCAG A/AA violations', async () => {
    const { container } = render(<UnitStatList stats={tank} health={150} />);
    expect(container.querySelector('dl')).not.toBeNull();
    expect(container.querySelectorAll('dt')).toHaveLength(5);
    expect(await axe(container)).toHaveNoViolations();
  });

  // Founder, 2026-12-16 (R2-7): "All members' damage, one attack", and pooled health.
  it('shows a group’s damage for all its members and its pooled health', () => {
    const troops = { unit_type: 'Troops', max_health: 15, num_attacks: 1, damage: 10, attack_range: 2, speed: 2 } as unknown as UnitType;
    render(<UnitStatList stats={troops} health={45} groupSize={4} />);
    expect(valueOf('Damage')).toBe('40 (4 × 10)');
    expect(valueOf('Health')).toBe('45 / 60');
    expect(valueOf('Attacks / interval')).toBe('1');
    expect(valueOf('Attack range')).toBe('2');
  });

  it('has no WCAG A/AA violations for a group', async () => {
    const troops = { unit_type: 'Troops', max_health: 15, num_attacks: 1, damage: 10, attack_range: 2, speed: 2 } as unknown as UnitType;
    const { container } = render(<UnitStatList stats={troops} groupSize={3} />);
    expect(valueOf('Max health')).toBe('45');
    expect(await axe(container)).toHaveNoViolations();
  });
});
