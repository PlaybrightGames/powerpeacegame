import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { SettingsMenu } from './SettingsMenu';
import { DEFAULT_BOARD_SETTINGS } from './boardSettings';

function renderMenu(overrides = {}, props: { onResetView?: () => void; onPaintCells?: () => void; showAdminControls?: boolean } = {}) {
  const onChange = vi.fn();
  const settings = { ...DEFAULT_BOARD_SETTINGS, ...overrides };
  const utils = render(<SettingsMenu settings={settings} onChange={onChange} {...props} />);
  return { onChange, ...utils };
}

describe('SettingsMenu', () => {
  it('starts collapsed and expands on click', async () => {
    const user = userEvent.setup();
    renderMenu();
    const toggle = screen.getByRole('button', { name: 'Display settings' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Collapsed: option controls are not in the accessibility tree.
    expect(screen.queryByRole('button', { name: 'Off' })).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // Options become available once open.
    expect(screen.getByRole('button', { name: 'Off' })).toBeVisible();
  });

  it('reports spin, background, and timer changes via onChange', async () => {
    const user = userEvent.setup();
    const { onChange } = renderMenu();
    await user.click(screen.getByRole('button', { name: 'Display settings' }));

    await user.click(screen.getByRole('button', { name: 'Off' }));
    expect(onChange).toHaveBeenCalledWith({ spinSpeed: 0 });

    await user.click(screen.getByRole('button', { name: 'Black' }));
    expect(onChange).toHaveBeenCalledWith({ showStars: false });

    // The tri-state timer control maps each mode to the two persisted booleans.
    const clock = screen.getByRole('group', { name: 'Interval clock' });
    await user.click(within(clock).getByRole('button', { name: 'Plain' }));
    expect(onChange).toHaveBeenCalledWith({ showClock: true, showGauge: false });
    await user.click(within(clock).getByRole('button', { name: 'Hide' }));
    expect(onChange).toHaveBeenCalledWith({ showClock: false });
  });

  it('reflects the current timer mode as the pressed option', async () => {
    const user = userEvent.setup();
    renderMenu({ showClock: true, showGauge: false });
    await user.click(screen.getByRole('button', { name: 'Display settings' }));
    const clock = screen.getByRole('group', { name: 'Interval clock' });
    expect(within(clock).getByRole('button', { name: 'Plain' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(clock).getByRole('button', { name: 'Gauge' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('marks the active option as pressed', async () => {
    const user = userEvent.setup();
    renderMenu({ spinSpeed: 0 });
    await user.click(screen.getByRole('button', { name: 'Display settings' }));
    expect(screen.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'false');
  });

  // The board remembers the view it was left on, so there has to be a way back out to the
  // overview: "it is very difficult to see all the planets at once" (founder, 2026-12-02).
  describe('Reset view', () => {
    it('calls back when pressed', async () => {
      const user = userEvent.setup();
      const onResetView = vi.fn();
      renderMenu({}, { onResetView });
      await user.click(screen.getByRole('button', { name: 'Display settings' }));
      await user.click(screen.getByRole('button', { name: 'Reset view' }));
      expect(onResetView).toHaveBeenCalledTimes(1);
    });

    it('is left out where there is no camera to reset', async () => {
      const user = userEvent.setup();
      renderMenu();
      await user.click(screen.getByRole('button', { name: 'Display settings' }));
      expect(screen.queryByRole('button', { name: 'Reset view' })).toBeNull();
    });
  });

  // Founder, 2026-12-17: the nations' borders the host paints, "as a toggle in the setting options for
  // players".
  it('lets any player show or hide the nation borders', async () => {
    const user = userEvent.setup();
    const { onChange } = renderMenu({ showBorders: false });
    await user.click(screen.getByRole('button', { name: 'Display settings' }));
    await user.click(within(screen.getByRole('group', { name: 'Nation borders' })).getByRole('button', { name: 'Show' }));
    expect(onChange).toHaveBeenCalledWith({ showBorders: true });
  });

  // Founder, 2026-12-17: "an option in the board settings for the admin, to switch on/off the admin
  // controls/buttons that only they have ... Only admin should see this option".
  describe('Admin controls', () => {
    it('lets the host switch their controls off and on', async () => {
      const user = userEvent.setup();
      const { onChange } = renderMenu({ adminControls: true }, { showAdminControls: true });
      await user.click(screen.getByRole('button', { name: 'Display settings' }));
      const group = screen.getByRole('group', { name: 'Admin controls' });
      await user.click(within(group).getByRole('button', { name: 'Off' }));
      expect(onChange).toHaveBeenCalledWith({ adminControls: false });
    });

    it('is not drawn for a player', async () => {
      const user = userEvent.setup();
      renderMenu();
      await user.click(screen.getByRole('button', { name: 'Display settings' }));
      expect(screen.queryByRole('group', { name: 'Admin controls' })).toBeNull();
    });

    it('has no accessibility violations with the switch showing', async () => {
      const user = userEvent.setup();
      const { container } = renderMenu({}, { showAdminControls: true, onPaintCells: vi.fn() });
      await user.click(screen.getByRole('button', { name: 'Display settings' }));
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  // The host's cell-painting tool. The board passes the callback only to the host.
  describe('Paint cells', () => {
    it('opens the tool and closes the menu so it is out of the way', async () => {
      const user = userEvent.setup();
      const onPaintCells = vi.fn();
      renderMenu({}, { onPaintCells });
      const toggle = screen.getByRole('button', { name: 'Display settings' });
      await user.click(toggle);
      await user.click(screen.getByRole('button', { name: 'Paint cells' }));
      expect(onPaintCells).toHaveBeenCalledTimes(1);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it('is not drawn for a player', async () => {
      const user = userEvent.setup();
      renderMenu();
      await user.click(screen.getByRole('button', { name: 'Display settings' }));
      expect(screen.queryByRole('button', { name: 'Paint cells' })).toBeNull();
    });

    it('has no accessibility violations with the host row showing', async () => {
      const user = userEvent.setup();
      const { container } = renderMenu({}, { onResetView: vi.fn(), onPaintCells: vi.fn() });
      await user.click(screen.getByRole('button', { name: 'Display settings' }));
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  it('has no WCAG A/AA accessibility violations when open', async () => {
    const user = userEvent.setup();
    const { container } = renderMenu({}, { onResetView: vi.fn() });
    await user.click(screen.getByRole('button', { name: 'Display settings' }));
    expect(await axe(container)).toHaveNoViolations();
  });
});
