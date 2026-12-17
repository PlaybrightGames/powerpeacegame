// Founder, 2026-12-17, on the Construct tab: "have it save the view its on when players go to
// another game tab" — answered: the scroll position.
import { render, act } from '@testing-library/react';
import { useRef } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useRememberedScroll, readScroll, writeScroll } from './useRememberedScroll';

function ListPanel() {
  const ref = useRef<HTMLDivElement>(null);
  useRememberedScroll('test:list', ref);
  return <div ref={ref} data-testid="list">list</div>;
}

function Panel() {
  useRememberedScroll('test:scroll');
  return <div>panel</div>;
}

const scrollTo = vi.fn();
beforeEach(() => {
  sessionStorage.clear();
  scrollTo.mockClear();
  vi.stubGlobal('scrollTo', scrollTo);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

const scrollPageTo = (y: number) => {
  (window as { scrollY: number }).scrollY = y;
  act(() => { window.dispatchEvent(new Event('scroll')); });
};

describe('useRememberedScroll', () => {
  it('saves where the player scrolled while the panel is shown', () => {
    render(<Panel />);
    scrollPageTo(640);
    expect(readScroll('test:scroll')).toBe(640);
  });

  it('goes back there when the panel is shown again', () => {
    const first = render(<Panel />);
    scrollPageTo(640);
    first.unmount();
    render(<Panel />);
    expect(scrollTo).toHaveBeenCalledWith(0, 640);
  });

  it('stops listening once the panel is gone, so another tab’s scrolling is not saved as its own', () => {
    const first = render(<Panel />);
    scrollPageTo(640);
    first.unmount();
    scrollPageTo(90);
    expect(readScroll('test:scroll')).toBe(640);
  });

  it('starts at the top with nothing saved, and never trusts a bad value', () => {
    render(<Panel />);
    expect(scrollTo).not.toHaveBeenCalled();
    sessionStorage.setItem('k', 'banana');
    expect(readScroll('k')).toBe(0);
    writeScroll('k', -20);
    expect(readScroll('k')).toBe(0);
  });
});

describe('useRememberedScroll on a scroll box inside the panel', () => {
  it('saves and restores the box’s own scroll, not the page’s', () => {
    const first = render(<ListPanel />);
    const box = first.getByTestId('list');
    box.scrollTop = 900;
    act(() => { box.dispatchEvent(new Event('scroll')); });
    expect(readScroll('test:list')).toBe(900);
    first.unmount();

    const scrollBox = vi.fn();
    HTMLElement.prototype.scrollTo = scrollBox as unknown as typeof HTMLElement.prototype.scrollTo;
    render(<ListPanel />);
    expect(scrollBox).toHaveBeenCalledWith(0, 900);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
