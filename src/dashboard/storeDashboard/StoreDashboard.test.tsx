// Layout regression tests for the Store panel.
//
// Founder, 2026-12-03: "we need to fix the 'store' tab on smaller screen/mobile to either have a
// scroll or for things to stack, because right now the buildable items are being cut off when
// there is more than one per category."
//
// Measured at 375px before the fix: the window gave the panel 325px, but the store column was
// laid out 600px wide (a hard `min-width: 600px` in a row that could not wrap), so `.card-grid`
// fitted TWO 265px tracks into it and the second card of every category began at x=326 — off the
// right of the window. Nothing scrolled to it either, because `.store-container` is
// `overflow: hidden` and the page itself reported zero horizontal overflow.
//
// jsdom performs no layout, so these pin the PROPERTIES that produce the behaviour; the widths
// themselves are checked in the browser.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
vi.mock('../../supabaseClient', () => ({ supabase: { rpc: vi.fn().mockResolvedValue({ error: null }) } }));

import StoreDashboard from './StoreDashboard';
import { useGameData } from '../../GameContext';
const mockUseGameData = useGameData as unknown as Mock;

const factories = [
  { global_id: 10, type_id: 1, facility_type: 'Factory', is_active: true, steel: 5000 },
];

const facilityTypes = [
  { facility_type: 'Factory', mfg_level: 3, factory_lvl: 1, is_purchasable: true, output_type: 'Steel', build_time: 2, steel_cost: 100 },
];

// Two units in the SAME class — the exact shape that was being cut off.
const unitTypes = [
  { unit_type: 'Troops', class: 'Infantry', factory_lvl: 1, build_time: 1, treasury_cost: 100 },
  { unit_type: 'Scouts', class: 'Infantry', factory_lvl: 1, build_time: 1, treasury_cost: 50 },
];

beforeEach(() => {
  sessionStorage.clear();
  mockUseGameData.mockReturnValue({
    facilities: factories,
    facilityTypes,
    unitTypes,
    orders: [],
    nation: { id: 'A', treasury: 100000 },
  });
});

describe('StoreDashboard layout', () => {
  it('lets the orders sidebar wrap under the store instead of squeezing it', () => {
    render(<StoreDashboard />);
    expect(screen.getByRole('main')).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('gives the store a flex BASIS, not a min-width it can never go below', () => {
    const { container } = render(<StoreDashboard />);
    const column = container.querySelector('main > div') as HTMLElement;
    // A 600px floor is wider than any phone, and a flex item will not shrink past its content
    // without minWidth: 0 — together they are what pushed the cards off the screen.
    expect(column).toHaveStyle({ minWidth: '0' });
    expect(column.style.flex).toContain('420px');
  });

  it('keeps the orders sidebar shrinkable too', () => {
    const { container } = render(<StoreDashboard />);
    const sidebar = container.querySelector('aside') as HTMLElement;
    expect(sidebar).toHaveStyle({ minWidth: '0' });
    expect(sidebar.style.flex).toContain('300px');
  });

  it('opts out of the economy panels\' clipping so a wrapped sidebar stays reachable', () => {
    const { container } = render(<StoreDashboard />);
    // `.summary-container` is `max-height: 90vh; overflow: hidden` in economyStyles.css.
    const root = container.querySelector('.summary-container') as HTMLElement;
    expect(root).toHaveStyle({ overflow: 'visible', maxHeight: 'none' });
  });

  it('still renders every item in a category', () => {
    render(<StoreDashboard />);
    expect(screen.getByText('Troops')).toBeInTheDocument();
    expect(screen.getByText('Scouts')).toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(<StoreDashboard />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('storeStyles.css', () => {
  // jsdom does not apply stylesheets, so the rules that do the work are asserted on the source —
  // the same approach planetLabel.test.ts takes for Board.tsx.
  const css = readFileSync(join(process.cwd(), 'src/styles/storeStyles.css'), 'utf8');

  it('lets a card track collapse to the container instead of flooring it at 220px', () => {
    // `minmax(220px, 1fr)` keeps a 220px track even in a 180px column, so the grid overflows and
    // `.store-container { overflow: hidden }` cuts the cards off.
    const rule = css.slice(css.indexOf('.card-grid'), css.indexOf('.purchase-card'));
    const track = rule.split('\n').find(line => line.includes('grid-template-columns'))!;
    expect(track).toContain('minmax(min(220px, 100%), 1fr)');
  });

  it('wraps the "Build a … at …" header rather than running it off the edge', () => {
    const header = css.slice(css.indexOf('.store-header'), css.indexOf('.store-body'));
    expect(header).toContain('flex-wrap: wrap');
  });

  it('lets the store container shrink below its contents', () => {
    const rule = css.slice(0, css.indexOf('.store-container *'));
    expect(rule).toContain('min-width: 0');
  });
});
