import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach } from 'vitest';
import { axe } from '../test/axe';
import { ChimeToggle } from './ChimeToggle';
import { chimeEnabled, CHIME_STORAGE_KEY } from './chimePreference';

beforeEach(() => localStorage.clear());

describe('ChimeToggle', () => {
  it('is on by default, and mutes and unmutes, remembering the choice on this device', async () => {
    render(<ChimeToggle />);
    const button = screen.getByRole('button', { name: 'Interval chime' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem(CHIME_STORAGE_KEY)).toBe('off');
    expect(chimeEnabled()).toBe(false);
    await userEvent.click(button);
    expect(chimeEnabled()).toBe(true);
  });

  it('two buttons on a page stay in step', async () => {
    render(<><ChimeToggle /><ChimeToggle /></>);
    const [a, b] = screen.getAllByRole('button', { name: 'Interval chime' });
    await userEvent.click(a);
    expect(b).toHaveAttribute('aria-pressed', 'false');
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<ChimeToggle />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
