// The "?" explanations. The bug that produced this component: "the leaderboard tool tip is being
// cut off... make sure they are 100% visible when clicked" (founder, 2026-12-03).
//
// jsdom reports every box as 0x0, so it cannot judge "is it on screen". What it CAN pin is the
// three things that made the old hover-only <div> tooltip unreachable or clipped: it opens on a
// CLICK (a phone has no hover), it is a real BUTTON (a div is not keyboard-reachable), and it is
// portalled OUT of its container (so no ancestor's overflow can crop it).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { InfoTooltip } from './InfoTooltip';

const open = () => screen.getByRole('button', { name: 'About the leaderboard' });

function setup() {
  return render(
    <div style={{ overflow: 'hidden' }}>
      <InfoTooltip label="About the leaderboard">The top nations in the game.</InfoTooltip>
    </div>,
  );
}

describe('InfoTooltip', () => {
  it('stays shut until it is asked for', () => {
    setup();
    expect(open()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('The top nations in the game.')).not.toBeInTheDocument();
  });

  it('opens on a click, which is the only thing a phone can do', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(open());
    expect(screen.getByText('The top nations in the game.')).toBeVisible();
    expect(open()).toHaveAttribute('aria-expanded', 'true');
  });

  it('is a real button, so the keyboard can reach and operate it', async () => {
    const user = userEvent.setup();
    setup();
    expect(open().tagName).toBe('BUTTON');
    await user.tab();
    expect(open()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('The top nations in the game.')).toBeVisible();
  });

  it('escapes its container, so an overflow:hidden ancestor cannot crop it', async () => {
    const user = userEvent.setup();
    const { container } = setup();
    await user.click(open());
    // Portalled to <body>: the panel is NOT inside the clipping wrapper it was declared in.
    expect(container.textContent).not.toContain('The top nations in the game.');
    expect(document.body.textContent).toContain('The top nations in the game.');
  });

  it('closes on Escape, and hands focus back', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(open());
    await user.keyboard('{Escape}');
    expect(screen.queryByText('The top nations in the game.')).not.toBeInTheDocument();
    expect(open()).toHaveFocus();
  });

  it('closes when you click away', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <InfoTooltip label="About the leaderboard">The top nations in the game.</InfoTooltip>
        <button type="button">Somewhere else</button>
      </div>,
    );
    await user.click(open());
    await user.click(screen.getByRole('button', { name: 'Somewhere else' }));
    expect(screen.queryByText('The top nations in the game.')).not.toBeInTheDocument();
  });

  it('stays open while you click inside it, so its content is usable', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(open());
    await user.click(screen.getByText('The top nations in the game.'));
    expect(screen.getByText('The top nations in the game.')).toBeVisible();
  });

  it('does not fire whatever it is sitting on top of', async () => {
    const user = userEvent.setup();
    const rowClicked = vi.fn();
    // The economy action list puts one of these inside a clickable row.
    render(
      <div onClick={rowClicked}>
        <InfoTooltip label="About the leaderboard">The top nations in the game.</InfoTooltip>
      </div>,
    );
    await user.click(open());
    expect(rowClicked).not.toHaveBeenCalled();
  });

  it('has no accessibility violations, open', async () => {
    const user = userEvent.setup();
    const { container } = setup();
    await user.click(open());
    expect(await axe(container)).toHaveNoViolations();
  });
});
