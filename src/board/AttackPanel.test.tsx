// Component tests for the attack panel (rule 11; R2-6 — an attack names a CELL; R3-3 — move OR attack). Presentation
// only: props in, rendered result and callbacks out. Accessibility is asserted alongside behaviour
// (jest-axe).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { AttackPanel, type AttackPanelProps } from './AttackPanel';

// The target is PRIVATE to the attacker (founder, 2026-12-16): choosing one must not reach the
// server. Every Supabase entry point is a spy, so a stray write or broadcast would show.
const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), channel: vi.fn() }));
vi.mock('../supabaseClient', () => ({ supabase: db }));

const OUT = 'Out of range: 4 cells away, reach 3. Move 1 cell closer.';

function setup(props: Partial<AttackPanelProps> = {}) {
  const merged: AttackPanelProps = {
    title: 'Attack with Tank #4',
    subtitle: 'Reach 3 cells · 15 damage · 1 attack left this interval',
    blocker: null,
    candidates: [
      { key: 'p1:-4:1', label: 'Tier I Factory (Nation B) on Magister — 2 cells away, in range' },
      { key: 'p1:2:0', label: 'Tank (Nation B) on Magister — 4 cells away' },
      { key: 'p0:0:0', label: 'Tank (Nation B) on Acra — 27 cells away' },
    ],
    selectedKey: 'p1:2:0',
    onSelect: vi.fn(),
    target: { where: 'a cell on Magister — Tank (Nation B)', hits: 'Hits Tank (Nation B) for 15 damage.' },
    warning: null,
    verdict: { ok: false, text: OUT },
    canAttack: false,
    onAttack: vi.fn(),
    onCancel: vi.fn(),
    status: null,
    busy: false,
    ...props,
  };
  return { ...render(<AttackPanel {...merged} />), props: merged };
}

describe('AttackPanel', () => {
  it('has no accessibility violations', async () => {
    const { container } = setup();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations in range, with the server’s answer showing', async () => {
    const { container } = setup({
      verdict: { ok: true, text: 'In range: 2 cells away, reach 3.' },
      canAttack: true,
      status: { tone: 'success', message: 'Tank #4 hit Tier I Factory (Nation B) for 15 damage.' },
    });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations with nothing to attack', async () => {
    const { container } = setup({ candidates: [], selectedKey: null, target: null, verdict: null });
    expect(await axe(container)).toHaveNoViolations();
    expect(screen.getByText(/No rival piece is on the board right now/)).toBeInTheDocument();
  });

  it('has no accessibility violations warning about an empty cell', async () => {
    const { container } = setup({
      target: { where: 'a cell on Magister, empty right now', hits: '' },
      warning: 'Nothing is standing there now.',
      verdict: { ok: true, text: 'In range: 2 cells away, reach 3.' },
      canAttack: true,
    });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('names the cell and what the attack does there', () => {
    setup();
    expect(screen.getByText('Target: a cell on Magister — Tank (Nation B)')).toBeInTheDocument();
    expect(screen.getByText('Hits Tank (Nation B) for 15 damage.')).toBeInTheDocument();
    expect(screen.getByText(/click any cell or piece on the board — on any planet or in open space/)).toBeInTheDocument();
  });

  it('warns before an attack on an empty cell, and still offers Attack (R2-6)', async () => {
    const { props } = setup({
      target: { where: 'a cell on Magister, empty right now', hits: '' },
      warning: 'Nothing is standing there now.',
      verdict: { ok: true, text: 'In range: 2 cells away, reach 3.' },
      canAttack: true,
    });
    expect(screen.getByRole('status')).toHaveTextContent(/^Nothing is standing there now\. An attack on it still uses up one of its attacks/);
    await userEvent.click(screen.getByRole('button', { name: 'Attack' }));
    expect(props.onAttack).toHaveBeenCalledTimes(1);
  });

  it('shows a refusal of a cell holding only your own pieces, with no Attack', () => {
    setup({ verdict: { ok: false, text: 'Only your own pieces stand there.' }, canAttack: false });
    expect(screen.getByRole('status')).toHaveTextContent('Only your own pieces stand there.');
    expect(screen.queryByRole('button', { name: 'Attack' })).not.toBeInTheDocument();
  });

  it('is a labelled region with a heading naming the attacker', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Attack with Tank #4' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Attack with Tank #4' })).toBeInTheDocument();
  });

  it('out of range: says how many cells closer, and offers neither Attack nor any move (R3-3)', () => {
    setup();
    expect(screen.getByRole('status')).toHaveTextContent(OUT);
    expect(screen.queryByRole('button', { name: 'Attack' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /move/i })).not.toBeInTheDocument();
    // Only the way out is left, and it reads Close: nothing here writes anything.
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('in range: Attack appears and attacks', async () => {
    const { props } = setup({ verdict: { ok: true, text: 'In range: 2 cells away, reach 3.' }, canAttack: true });
    await userEvent.click(screen.getByRole('button', { name: 'Attack' }));
    expect(props.onAttack).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /move/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('lets the keyboard pick a cell — another planet’s too', async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole('radio', { name: /Tier I Factory/ }));
    expect(props.onSelect).toHaveBeenCalledWith('p1:-4:1');
    await userEvent.click(screen.getByRole('radio', { name: /on Acra/ }));
    expect(props.onSelect).toHaveBeenCalledWith('p0:0:0');
    expect(screen.getByRole('group', { name: 'Nearest cells with rival pieces' })).toBeInTheDocument();
  });

  it('shows the server’s refusal word for word, as an alert', () => {
    const message = 'Out of range: 27 cells away, reach 3. Move 24 cells closer.';
    setup({ status: { tone: 'error', message } });
    expect(screen.getByRole('alert')).toHaveTextContent(message);
  });

  it('holds Attack while the game is paused', () => {
    setup({ canAttack: true, paused: true, pausedNotice: 'The game is paused.' });
    expect(screen.getByRole('button', { name: 'Attack' })).toBeDisabled();
  });

  it('opts back into pointer events', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Attack with Tank #4' })).toHaveStyle({ pointerEvents: 'auto' });
  });

  // R3-6 (founder, 2026-12-16): "it really shouldnt be on the player to pick ground or air, that
  // should be able to be determined by their click". The panel only SAYS which level was clicked.
  it('says the air target in words, with no ground-or-air choice to make', async () => {
    const { container } = setup({
      candidates: [
        { key: 'p1:2:0:air', label: 'Space Fighter ×2 (Nation B) in the air over Acra — 3 cells away' },
        { key: 'p1:2:0:ground', label: 'Tank (Nation B) on Acra — 3 cells away, in range' },
      ],
      selectedKey: 'p1:2:0:air',
      target: { where: 'the air above a cell on Acra — Space Fighter ×2 (Nation B)', hits: 'Hits Space Fighter ×2 (Nation B) for 15 damage.' },
      verdict: { ok: false, text: 'Out of range: 3 cells away, reach 3; aiming at the air costs 1 more. Move 1 cell closer.' },
    });
    expect(screen.getByText('Target: the air above a cell on Acra — Space Fighter ×2 (Nation B)')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^(ground|air)$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('aiming at the air costs 1 more');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('choosing a target touches no database, no broadcast — only Attack does, through the board', async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole('radio', { name: /Tier I Factory/ }));
    await userEvent.click(screen.getByRole('radio', { name: /on Acra/ }));
    expect(props.onSelect).toHaveBeenCalledTimes(2);
    expect(props.onAttack).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(db.channel).not.toHaveBeenCalled();
  });
});
