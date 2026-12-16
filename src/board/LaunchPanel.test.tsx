// Component tests for the launch panel (rules 8, 9; launch both, R2-3). Presentation only: props in, rendered result
// and callbacks out. Accessibility is asserted alongside behaviour (jest-axe).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { LaunchPanel, type LaunchPanelProps, type LaunchSalvoProps } from './LaunchPanel';

// The target is PRIVATE to the launching nation (founder, 2026-12-16): aiming must not reach the
// server. Every Supabase entry point is a spy, so a stray write or broadcast would show.
const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), channel: vi.fn() }));
vi.mock('../supabaseClient', () => ({ supabase: db }));

const OUT_OF_RANGE = 'Out of range: the target is 29 cells away and this missile reaches 24. Move 5 cells closer.';

function setup(props: Partial<LaunchPanelProps> = {}) {
  const merged: LaunchPanelProps = {
    title: 'Launch Cruise Missile #2',
    subtitle: 'From Battleship #1 · reaches 24 cells · 25 damage',
    blocker: null,
    suggestions: [
      { key: 'unit:20', label: 'Tank (Nation B) on Magister — 2 cells away, in range' },
      { key: 'unit:21', label: 'Tank (Nation B) on Acra — 29 cells away' },
    ],
    selectedKey: 'unit:21',
    onSelect: vi.fn(),
    target: { where: 'a cell on Acra — Tank (Nation B)', hits: '25 damage to every piece standing there when it lands.' },
    verdict: { ok: false, text: OUT_OF_RANGE },
    canLaunch: false,
    onLaunch: vi.fn(),
    onCancel: vi.fn(),
    status: null,
    busy: false,
    ...props,
  };
  return { ...render(<LaunchPanel {...merged} />), props: merged };
}

describe('LaunchPanel', () => {
  it('has no accessibility violations', async () => {
    const { container } = setup();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations with a blocker and a server refusal showing', async () => {
    const { container } = setup({
      blocker: 'Battleship #1 has used its attack for this interval. It can launch again next interval.',
      target: null,
      verdict: null,
      status: { tone: 'error', message: 'Out of range: the target is 30 cells away and this missile reaches 24. Move 6 cells closer.' },
    });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('is a labelled region with a heading naming the missile', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Launch Cruise Missile #2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Launch Cruise Missile #2' })).toBeInTheDocument();
  });

  it('says how many cells closer the host must come before anything is sent, and holds Launch', () => {
    setup();
    expect(screen.getByRole('status')).toHaveTextContent(OUT_OF_RANGE);
    expect(screen.getByRole('button', { name: 'Launch' })).toBeDisabled();
    expect(screen.getByText('Target: a cell on Acra — Tank (Nation B)')).toBeInTheDocument();
  });

  it('launches when the target is in range', async () => {
    const { props } = setup({ verdict: { ok: true, text: 'In range: the target is 2 cells away and this missile reaches 24. It lands in under an interval.' }, canLaunch: true, selectedKey: 'unit:20' });
    await userEvent.click(screen.getByRole('button', { name: 'Launch' }));
    expect(props.onLaunch).toHaveBeenCalledTimes(1);
  });

  it('lets the keyboard pick a target from the list', async () => {
    const { props } = setup();
    expect(screen.getByRole('radio', { name: /on Acra/ })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: /on Magister/ }));
    expect(props.onSelect).toHaveBeenCalledWith('unit:20');
  });

  it('shows the server’s refusal word for word, as an alert', () => {
    const message = 'Out of range: the target is 30 cells away and this missile reaches 24. Move 6 cells closer.';
    setup({ status: { tone: 'error', message } });
    expect(screen.getByRole('alert')).toHaveTextContent(message);
  });

  it('holds Launch while the game is paused, and says why', () => {
    setup({ canLaunch: true, verdict: { ok: true, text: 'In range.' }, paused: true, pausedNotice: 'The game is paused.' });
    expect(screen.getByRole('button', { name: 'Launch' })).toBeDisabled();
    expect(screen.getByText('The game is paused.')).toBeInTheDocument();
  });

  it('shows a blocker instead of the instructions and the list', () => {
    setup({ blocker: 'Battleship #1 must be on the board to launch it.' });
    expect(screen.getByText('Battleship #1 must be on the board to launch it.')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('closes from either button', async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel and close' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCancel).toHaveBeenCalledTimes(2);
  });

  // Founder, 2026-12-16 (R2-3): "If a host piece is carrying an attachment of 2 missiles, both should
  // be able to be launched at the same time. They should be able to target the same cell or
  // different cells."
  describe('launch both', () => {
    const salvo = (over: Partial<LaunchSalvoProps> = {}): LaunchSalvoProps => ({
      firstLabel: 'Cruise Missile #2',
      partnerLabel: 'Cruise Missile #7',
      mode: 'one',
      onMode: vi.fn(),
      aimingSecond: false,
      onAimSecond: vi.fn(),
      secondTarget: null,
      secondVerdict: null,
      note: null,
      ...over,
    });
    const NOTE_TEXT = 'Both fire together, for one of Battleship #1’s attacks. Each strikes its own cell. A defender needs one missile to stop each of yours.';

    it('offers this missile only, both at one cell, or both at their own cells', async () => {
      const s = salvo();
      setup({ salvo: s });
      const group = screen.getByRole('group', { name: 'Fire' });
      expect(within(group).getByRole('radio', { name: 'Only Cruise Missile #2' })).toBeChecked();
      await userEvent.click(within(group).getByRole('radio', { name: 'Both, at the same cell' }));
      expect(s.onMode).toHaveBeenCalledWith('same');
      await userEvent.click(within(group).getByRole('radio', { name: 'Both, each at its own cell' }));
      expect(s.onMode).toHaveBeenCalledWith('other');
      expect(screen.getByRole('button', { name: 'Launch' })).toBeInTheDocument();
    });

    it('launches both at the same cell, saying what a pair does', async () => {
      const note = 'Both fire together, for one of Battleship #1’s attacks. Both strike the same cell: 25 damage each, 50 in all, to every piece standing there when they land. A defender needs one missile to stop each of yours.';
      const { props } = setup({
        salvo: salvo({ mode: 'same', note }),
        verdict: { ok: true, text: 'In range: the target is 2 cells away and this missile reaches 24.' },
        canLaunch: true,
      });
      expect(screen.getByText(note)).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Aiming' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Launch both' }));
      expect(props.onLaunch).toHaveBeenCalledTimes(1);
    });

    it('aims each missile at its own cell, one at a time, with a verdict for each', async () => {
      const s = salvo({
        mode: 'other',
        note: NOTE_TEXT,
        secondTarget: { where: 'a cell of open space, empty right now', hits: '25 damage to every piece standing there when it lands.' },
        secondVerdict: { ok: false, text: OUT_OF_RANGE },
      });
      setup({ salvo: s, verdict: { ok: true, text: 'In range: the target is 2 cells away and this missile reaches 24.' } });
      const aiming = screen.getByRole('group', { name: 'Aiming' });
      expect(within(aiming).getByRole('radio', { name: 'Cruise Missile #2' })).toBeChecked();
      await userEvent.click(within(aiming).getByRole('radio', { name: 'Cruise Missile #7' }));
      expect(s.onAimSecond).toHaveBeenCalledWith(true);
      expect(screen.getByText('Cruise Missile #2 → a cell on Acra — Tank (Nation B)')).toBeInTheDocument();
      expect(screen.getByText('Cruise Missile #7 → a cell of open space, empty right now')).toBeInTheDocument();
      expect(screen.getAllByRole('status').map((el) => el.textContent)).toEqual([
        'In range: the target is 2 cells away and this missile reaches 24.',
        OUT_OF_RANGE,
      ]);
      expect(screen.getByRole('button', { name: 'Launch both' })).toBeDisabled();
    });

    it('says when the second missile has no target yet, and names it in the list’s legend', () => {
      setup({ salvo: salvo({ mode: 'other', aimingSecond: true, note: NOTE_TEXT }) });
      expect(screen.getByText('Cruise Missile #7 → no target yet')).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'Pieces Cruise Missile #7 could aim at' })).toBeInTheDocument();
    });

    it('hides the choice while the host cannot fire', () => {
      setup({ salvo: salvo(), blocker: 'Battleship #1 has used its attack for this interval. It can launch again next interval.' });
      expect(screen.queryByRole('group', { name: 'Fire' })).not.toBeInTheDocument();
    });

    it('has no accessibility violations in any mode', async () => {
      const { container, rerender, props } = setup({ salvo: salvo() });
      expect(await axe(container)).toHaveNoViolations();
      rerender(<LaunchPanel {...props} salvo={salvo({ mode: 'same', note: NOTE_TEXT })} />);
      expect(await axe(container)).toHaveNoViolations();
      rerender(
        <LaunchPanel
          {...props}
          salvo={salvo({ mode: 'other', aimingSecond: true, note: NOTE_TEXT, secondVerdict: { ok: false, text: OUT_OF_RANGE } })}
        />,
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  it('opts back into pointer events, under the click-eating dashboard chrome', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Launch Cruise Missile #2' })).toHaveStyle({ pointerEvents: 'auto' });
  });

  // R3-7: a missile strikes the level that was clicked; the panel says which, and offers no choice.
  it('says an air strike in words, with no ground-or-air choice, and aiming writes nothing', async () => {
    const { container, props } = setup({
      target: { where: 'the air above a cell on Acra — Bomber (Nation B)', hits: '25 damage to every piece in the air there when it lands.' },
    });
    expect(screen.getByText('Target: the air above a cell on Acra — Bomber (Nation B)')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^(ground|air)$/i })).not.toBeInTheDocument();
    const first = screen.queryAllByRole('radio')[0];
    if (first) await userEvent.click(first);
    expect(props.onLaunch).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
    expect(db.channel).not.toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();
  });
});
