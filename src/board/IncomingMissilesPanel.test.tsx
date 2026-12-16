// Component tests for the incoming-missiles panel (rule 7, Q1, D14; R2-1..R2-3). Presentation only:
// props in, rendered result and callbacks out. Accessibility is asserted alongside behaviour (jest-axe).
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { IncomingMissilesPanel, type IncomingMissilesPanelProps } from './IncomingMissilesPanel';
import { ALREADY_CHASED, PAIR_SAME_TARGET, pairBusyKey, type IncomingView, type InterceptPairView } from './combatBoard';

const CRUISE: IncomingView = {
  strikeId: 50,
  number: 1,
  heading: 'Cruise Missile from Nation B',
  target: 'Aimed at a cell on Magister — Battleship #1 (yours)',
  intervalsLeft: 3,
  landsIn: '3:00',
  cellsToGo: 18,
  interceptable: true,
  note: null,
  interceptors: [
    {
      missileId: 2,
      label: 'Cruise Missile #2 on Battleship #1',
      missileLabel: 'Cruise Missile #2',
      hostKey: 'unit:1',
      hostLabel: 'Battleship #1',
      detail: '22 cells from it',
      canFire: true,
      call: { fn: 'intercept_missile', args: { p_interceptor_id: 2, p_strike_id: 50 } },
    },
    {
      missileId: 8,
      label: 'Cruise Missile #8 on Launcher #12',
      missileLabel: 'Cruise Missile #8',
      hostKey: 'facility:12',
      hostLabel: 'Launcher #12',
      detail: 'Out of reach: 37 cells from it; it reaches 24.',
      canFire: false,
      call: { fn: 'intercept_missile', args: { p_interceptor_id: 8, p_strike_id: 50 } },
    },
  ],
  none: null,
};

const ICBM: IncomingView = {
  ...CRUISE,
  strikeId: 60,
  number: 2,
  heading: 'ICBM from Nation C',
  interceptable: false,
  interceptors: [],
  none: 'An ICBM cannot be shot down — it always hits.',
};

function setup(props: Partial<IncomingMissilesPanelProps> = {}) {
  const merged: IncomingMissilesPanelProps = {
    incoming: [CRUISE, ICBM],
    onShootDown: vi.fn(),
    statusByStrike: {},
    busyKey: null,
    ...props,
  };
  return { ...render(<IncomingMissilesPanel {...merged} />), props: merged };
}

describe('IncomingMissilesPanel', () => {
  it('has no accessibility violations', async () => {
    const { container } = setup();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations collapsed, or with a refusal showing', async () => {
    const { container } = setup({
      statusByStrike: { 50: { tone: 'error', message: 'Too late: the incoming missile lands in 6 cells; yours needs 9 cells to reach it.' } },
    });
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders nothing when nothing is incoming', () => {
    const { container } = setup({ incoming: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it('alerts with the number incoming — not the countdown', () => {
    setup();
    expect(screen.getByRole('alert')).toHaveTextContent('2 incoming missiles');
    expect(screen.getByRole('alert')).not.toHaveTextContent('3:00');
    expect(screen.getByRole('region', { name: 'Incoming missiles' })).toBeInTheDocument();
  });

  it('lists each one with its target and lands-in countdown', () => {
    setup();
    expect(screen.getByRole('heading', { name: '1. Cruise Missile from Nation B' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2. ICBM from Nation C' })).toBeInTheDocument();
    expect(screen.getAllByText('Aimed at a cell on Magister — Battleship #1 (yours)')).toHaveLength(2);
    expect(screen.getAllByText('3:00')).toHaveLength(2);
    expect(screen.getByText(/18 cells to go/)).toBeInTheDocument();
  });

  it('offers Shoot down per interceptor, only those in reach enabled', async () => {
    const { props } = setup();
    const ready = screen.getByRole('button', { name: 'Shoot down the Cruise Missile from Nation B with Cruise Missile #2 on Battleship #1' });
    const far = screen.getByRole('button', { name: 'Shoot down the Cruise Missile from Nation B with Cruise Missile #8 on Launcher #12' });
    expect(far).toBeDisabled();
    expect(screen.getByText('Out of reach: 37 cells from it; it reaches 24.')).toBeInTheDocument();
    await userEvent.click(ready);
    expect(props.onShootDown).toHaveBeenCalledWith(50, 2);
  });

  it('says an ICBM cannot be shot down, with no button for it', () => {
    setup();
    expect(screen.getByText('An ICBM cannot be shot down — it always hits.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ICBM from Nation C/ })).not.toBeInTheDocument();
  });

  it('shows the server’s refusal word for word, under its strike', () => {
    const message = 'Too late: the incoming missile lands in 6 cells; yours needs 9 cells to reach it.';
    setup({ statusByStrike: { 50: { tone: 'error', message } } });
    expect(screen.getAllByRole('alert').some((el) => el.textContent === message)).toBe(true);
  });

  it('holds every button while a shot is in flight, and while paused', () => {
    const { unmount } = setup({ busyKey: '50:2' });
    expect(screen.getByRole('button', { name: /with Cruise Missile #2/ })).toHaveTextContent('Firing…');
    expect(screen.getByRole('button', { name: /with Cruise Missile #2/ })).toBeDisabled();
    unmount();
    setup({ paused: true, pausedNotice: 'The game is paused.' });
    expect(screen.getByRole('button', { name: /with Cruise Missile #2/ })).toBeDisabled();
    expect(screen.getByText('The game is paused.')).toBeInTheDocument();
  });

  it('collapses and expands, exposing its state', async () => {
    setup();
    const toggle = screen.getByRole('button', { name: 'Hide' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Show' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('heading', { name: '1. Cruise Missile from Nation B' })).not.toBeInTheDocument();
    // The alert stays: a collapsed panel still says how many are coming.
    expect(screen.getByRole('alert')).toHaveTextContent('2 incoming missiles');
  });

  // R2-2: shooting down is an attack. The view says why a missile cannot fire; the panel holds it.
  it('holds a missile whose host has used its attack, showing why', () => {
    const tired: IncomingView = {
      ...CRUISE,
      interceptors: [{
        ...CRUISE.interceptors[0],
        detail: 'Battleship #1 has used its attack for this interval — shooting down counts as an attack. It can fire again next interval.',
        canFire: false,
      }],
    };
    setup({ incoming: [tired] });
    expect(screen.getByRole('button', { name: /with Cruise Missile #2/ })).toBeDisabled();
    expect(screen.getByText(/has used its attack for this interval — shooting down counts as an attack/)).toBeInTheDocument();
  });

  // R2-3: both of a host's Cruise Missiles at once, at two different incoming missiles, for one attack
  // ("a 1 to 1 trade for missiles", founder 2026-12-16).
  describe('Fire a pair', () => {
    const SECOND: IncomingView = { ...CRUISE, strikeId: 51, number: 2, heading: 'Cruise Missile from Nation B' };
    const target = (strikeId: number, n: number) => ({ strikeId, label: `${n}. Cruise Missile from Nation B` });
    const PAIR: InterceptPairView = {
      hostKey: 'unit:1',
      hostLabel: 'Battleship #1',
      missiles: [
        { missileId: 2, label: 'Cruise Missile #2', targets: [target(50, 1), target(51, 2)] },
        { missileId: 7, label: 'Cruise Missile #7', targets: [target(50, 1), target(51, 2)] },
      ],
      defaults: [50, 51],
    };
    const pairSetup = (props: Partial<IncomingMissilesPanelProps> = {}) =>
      setup({ incoming: [CRUISE, SECOND], pairs: [PAIR], onFirePair: vi.fn(), ...props });

    it('fires both at two different incoming missiles by default, as one call', async () => {
      const { props } = pairSetup();
      const pair = screen.getByRole('group', { name: 'Both from Battleship #1' });
      expect(within(pair).getByRole('combobox', { name: 'Cruise Missile #2 at' })).toHaveValue('50');
      expect(within(pair).getByRole('combobox', { name: 'Cruise Missile #7 at' })).toHaveValue('51');
      expect(within(pair).queryByText(PAIR_SAME_TARGET)).not.toBeInTheDocument();
      await userEvent.click(within(pair).getByRole('button', { name: 'Fire both Cruise Missiles from Battleship #1' }));
      expect(props.onFirePair).toHaveBeenCalledWith('unit:1', [{ missileId: 2, strikeId: 50 }, { missileId: 7, strikeId: 51 }]);
    });

    it('REGRESSION (review, 2026-12-16): will not fire both at one incoming missile — it says why and holds the button', async () => {
      const { props } = pairSetup();
      const pair = screen.getByRole('group', { name: 'Both from Battleship #1' });
      await userEvent.selectOptions(within(pair).getByRole('combobox', { name: 'Cruise Missile #7 at' }), '50');
      expect(within(pair).getByRole('status')).toHaveTextContent(PAIR_SAME_TARGET);
      const fire = within(pair).getByRole('button', { name: /Fire both/ });
      expect(fire).toBeDisabled();
      expect(fire).toHaveAccessibleDescription(PAIR_SAME_TARGET);
      await userEvent.click(fire);
      expect(props.onFirePair).not.toHaveBeenCalled();
      // Aimed apart again, it fires.
      await userEvent.selectOptions(within(pair).getByRole('combobox', { name: 'Cruise Missile #7 at' }), '51');
      expect(within(pair).getByRole('button', { name: /Fire both/ })).toBeEnabled();
    });

    it('holds Shoot down on a missile one of yours is already chasing, saying so', () => {
      const chased: IncomingView = {
        ...CRUISE,
        note: '1 missile of yours is on its way to it.',
        interceptors: [{ ...CRUISE.interceptors[0], detail: ALREADY_CHASED, canFire: false }],
      };
      setup({ incoming: [chased] });
      expect(screen.getByRole('button', { name: /with Cruise Missile #2/ })).toBeDisabled();
      expect(screen.getByText(ALREADY_CHASED)).toBeInTheDocument();
    });

    it('has no accessibility violations with both aimed at one missile', async () => {
      const { container } = pairSetup();
      const pair = screen.getByRole('group', { name: 'Both from Battleship #1' });
      await userEvent.selectOptions(within(pair).getByRole('combobox', { name: 'Cruise Missile #7 at' }), '50');
      expect(await axe(container)).toHaveNoViolations();
    });

    it('shows the server’s answer under the pair, and holds every button while it flies or is paused', () => {
      const message = 'Too late: the incoming missile lands in 6 cells; yours needs 9 cells to reach it.';
      const { unmount } = pairSetup({ statusByPair: { 'unit:1': { tone: 'error', message } }, busyKey: pairBusyKey('unit:1') });
      const pair = screen.getByRole('group', { name: 'Both from Battleship #1' });
      expect(within(pair).getByRole('alert')).toHaveTextContent(message);
      expect(within(pair).getByRole('button', { name: /Fire both/ })).toHaveTextContent('Firing…');
      expect(within(pair).getByRole('button', { name: /Fire both/ })).toBeDisabled();
      expect(screen.getAllByRole('button', { name: /^Shoot down/ }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
      unmount();
      pairSetup({ paused: true, pausedNotice: 'The game is paused.' });
      expect(screen.getByRole('button', { name: /Fire both/ })).toBeDisabled();
    });

    it('is not shown without a pair', () => {
      setup({ incoming: [CRUISE, SECOND], pairs: [], onFirePair: vi.fn() });
      expect(screen.queryByRole('heading', { name: 'Fire a pair' })).not.toBeInTheDocument();
    });

    it('has no accessibility violations', async () => {
      const { container } = pairSetup({ statusByPair: { 'unit:1': { tone: 'success', message: 'SUCCESS: Both are on their way.' } } });
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  it('opts back into pointer events', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Incoming missiles' })).toHaveStyle({ pointerEvents: 'auto' });
  });
});
