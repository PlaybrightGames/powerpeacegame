import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { axe } from '../test/axe';
import { HoverPopover } from './HoverPopover';

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

/** jsdom has no layout: give the number and the pop-up real-looking sizes. */
function layout(anchor: DOMRect, panel: { width: number; height: number }) {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('hover-popover-trigger') ? anchor : rect(0, 0, panel.width, panel.height);
  });
}

const view = () => (
  <HoverPopover label="Steel stockpile details" panelClassName="resource-feedback-overlay" trigger={<span>1,200 ⚠️</span>}>
    <p>Settlement 1 is short of Steel.</p>
  </HoverPopover>
);

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('HoverPopover', () => {
  it('opens on hover', () => {
    render(view());
    fireEvent.mouseEnter(screen.getByRole('button', { name: /1,200/ }));
    expect(screen.getByRole('region', { name: 'Steel stockpile details' })).toHaveTextContent('Settlement 1 is short of Steel.');
  });

  it('stays fully on screen next to the right edge of the window (the reported cut-off)', () => {
    Object.assign(window, { innerWidth: 1024, innerHeight: 768 });
    layout(rect(990, 300, 30, 18), { width: 332, height: 260 });
    render(view());
    fireEvent.mouseEnter(screen.getByRole('button', { name: /1,200/ }));
    const panel = screen.getByRole('region', { name: 'Steel stockpile details' });
    const left = parseFloat(panel.style.left);
    expect(left + 332).toBeLessThanOrEqual(1024 - 8);
    expect(panel.style.visibility).toBe('visible');
  });

  it('stays open while the pointer moves onto the pop-up, and closes after it leaves', () => {
    vi.useFakeTimers();
    render(view());
    const button = screen.getByRole('button', { name: /1,200/ });
    fireEvent.mouseEnter(button);
    fireEvent.mouseLeave(button);
    fireEvent.mouseEnter(screen.getByRole('region'));
    act(() => vi.advanceTimersByTime(500));
    const panel = screen.getByRole('region');
    expect(panel).toBeInTheDocument();
    fireEvent.mouseLeave(panel);
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('opens from the keyboard and on a tap, and Escape closes it', () => {
    render(view());
    const button = screen.getByRole('button', { name: /1,200/ });
    fireEvent.focus(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.getByRole('region')).toBeInTheDocument();
  });

  it('opens on a tap and closes on the next — a tap\'s fake hover must not cancel it', () => {
    render(view());
    const button = screen.getByRole('button', { name: /1,200/ });
    // What a phone sends for one tap: pointerdown, then an emulated hover, then the click.
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    fireEvent.mouseEnter(button);
    fireEvent.click(button);
    expect(screen.getByRole('region')).toBeInTheDocument();
    fireEvent.pointerDown(button, { pointerType: 'touch' });
    fireEvent.click(button);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('a mouse click on the number keeps the hover pop-up open', () => {
    render(view());
    const button = screen.getByRole('button', { name: /1,200/ });
    fireEvent.mouseEnter(button);
    fireEvent.pointerDown(button, { pointerType: 'mouse' });
    fireEvent.click(button);
    expect(screen.getByRole('region')).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations, open or closed', async () => {
    const { container } = render(view());
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.mouseEnter(screen.getByRole('button', { name: /1,200/ }));
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
