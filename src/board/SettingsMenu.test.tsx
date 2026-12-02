import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { SettingsMenu } from './SettingsMenu';
import { DEFAULT_BOARD_SETTINGS } from './boardSettings';

function renderMenu(overrides = {}, props: { onResetView?: () => void } = {}) {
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

  it('reports spin, background, and label changes via onChange', async () => {
    const user = userEvent.setup();
    const { onChange } = renderMenu();
    await user.click(screen.getByRole('button', { name: 'Display settings' }));

    await user.click(screen.getByRole('button', { name: 'Off' }));
    expect(onChange).toHaveBeenCalledWith({ spinSpeed: 0 });

    await user.click(screen.getByRole('button', { name: 'Black' }));
    expect(onChange).toHaveBeenCalledWith({ showStars: false });

    // 'Hide' appears in both the labels and the timer rows — scope by group.
    const labels = screen.getByRole('group', { name: 'Nation labels' });
    await user.click(within(labels).getByRole('button', { name: 'Hide' }));
    expect(onChange).toHaveBeenCalledWith({ showLabels: false });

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

  it('has no WCAG A/AA accessibility violations when open', async () => {
    const user = userEvent.setup();
    const { container } = renderMenu({}, { onResetView: vi.fn() });
    await user.click(screen.getByRole('button', { name: 'Display settings' }));
    expect(await axe(container)).toHaveNoViolations();
  });
});
