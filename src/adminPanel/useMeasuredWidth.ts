import { useCallback, useRef, useState } from 'react';

/**
 * The panel root's own width (not the window's — see the responsive rules for the dashboard).
 * 0 means "not laid out yet" and is reported as wide, so a wide screen never flashes narrow.
 */
export function useMeasuredWidth(): [number, (el: HTMLElement | null) => void] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const measure = () => setWidth(el.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      observer.current = new ResizeObserver(measure);
      observer.current.observe(el);
    }
  }, []);
  return [width, ref];
}
