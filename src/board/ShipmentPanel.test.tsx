// Component tests for the board's ship-from-a-facility panel. It holds no state and does no I/O —
// props in, rendered result out — so every decision it displays was made in shipmentRouting.ts.
// Accessibility is asserted alongside behaviour (jest-axe), as elsewhere on the board.
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import {
  ShipmentPanel, cargoLineReady, formatDuration,
  type ShipmentPanelProps,
} from './ShipmentPanel';
import type { BoardPieceRow } from './livePieces';


const factory: BoardPieceRow = {
  kind: 'facility', id: 7, nation: 'A', type_key: 'Tier I Factory',
  planet_id: 'p0', q: 0, r: 0, layer: 0,
};
const truck: BoardPieceRow = {
  kind: 'unit', id: 50, nation: 'A', type_key: 'Truck', planet_id: 'p0', q: 1, r: 0, layer: 0,
};

function setup(props: Partial<ShipmentPanelProps> = {}) {
  const merged: ShipmentPanelProps = {
    origin: factory,
    carriers: [truck],
    selectedCarrierId: null,
    onSelectCarrier: vi.fn(),
    resources: [{ resource: 'Copper Ore', amount: 10 }, { resource: 'Steel', amount: 3 }],
    cargo: [{ resource: '', amount: '1' }],
    onCargoChange: vi.fn(),
    destination: null,
    choices: [],
    selectedChoice: null,
    onSelectChoice: vi.fn(),
    onSend: vi.fn(),
    onCancel: vi.fn(),
    status: null,
    busy: false,
    nowInterval: 5,
    ...props,
  };
  return { ...render(<ShipmentPanel {...merged} />), props: merged };
}

describe('formatDuration', () => {
  it('reads as a travel time, not a stopwatch', () => {
    expect(formatDuration(45_000)).toBe('45s');
    expect(formatDuration(195_000)).toBe('3m 15s');
    expect(formatDuration(3 * 3600_000 + 25 * 60_000)).toBe('3h 25m');
  });

  it('refuses to invent a duration it does not have', () => {
    expect(formatDuration(Number.NaN)).toBe('—');
    expect(formatDuration(-1)).toBe('—');
  });
});

describe('ShipmentPanel', () => {
  it('renders nothing until a structure is picked', () => {
    const { container } = setup({ origin: null });
    expect(container).toBeEmptyDOMElement();
  });

  it('closes when the × is clicked', () => {
    const onCancel = vi.fn();
    setup({ onCancel });
    fireEvent.click(screen.getByRole('button', { name: /cancel shipment/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('names what you are shipping from', () => {
    setup();
    expect(screen.getByRole('group', { name: /ship from tier i factory #7/i })).toBeInTheDocument();
  });

  it('EXPLAINS a facility with no adjacent carrier instead of showing an empty dropdown', () => {
    setup({ carriers: [] });
    expect(screen.getByText(/no carrier is standing next to this facility/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/carrier/i)).not.toBeInTheDocument();
  });

  it('offers the carriers that are adjacent, with where they are standing', () => {
    setup();
    expect(screen.getByRole('option', { name: 'Truck #50' })).toBeInTheDocument();
  });

  it('asks for a destination by CLICK, not by typing — a cell or a building', () => {
    setup();
    expect(screen.getByText(/click any cell on the board/i)).toBeInTheDocument();
    expect(screen.getByText(/a building or open ground/i)).toBeInTheDocument();
  });

  it('numbers pieces the way the dashboard does, not by their database id', () => {
    setup({ numberFor: (p) => (p.id === 7 ? 2 : 3) });
    expect(screen.getByRole('heading', { name: 'Ship from Tier I Factory #2' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Truck #3' })).toBeInTheDocument();
  });

  it('names the destination in words, never by cell', () => {
    setup({ destination: { planetId: 'p0', q: 2, r: 0 }, destinationNote: 'next to Depot #1' });
    expect(screen.getByText('Next to Depot #1')).toBeInTheDocument();
    expect(screen.queryByText(/\(2, 0\)/)).toBeNull();
  });

  it('reports the destination once the board has been clicked — as a place, not a cell', () => {
    setup({ destination: { planetId: 'p0', q: 3, r: -1 }, destinationNote: 'open ground on Planet Magister' });
    expect(screen.getByText('Open ground on Planet Magister')).toBeInTheDocument();
    expect(screen.queryByText(/\(3, -1\)/)).toBeNull();
  });

  it('shows each route with its travel time and arrival, cheapest first', () => {
    setup({
      destination: { planetId: 'p0', q: 3, r: 0 },
      choices: [
        { cells: [{ q: 0, r: 0 }, { q: 3, r: 0 }], cost: 3, intervals: 0.4 },
        { cells: [{ q: 0, r: 0 }, { q: 1, r: 1 }, { q: 3, r: 0 }], cost: 5, intervals: 1.3 },
      ],
    });
    // Quoted in the game's own unit: 0.4 of an interval from interval 5 lands in interval 6.
    expect(screen.getByRole('button', { name: /Fastest/ })).toHaveTextContent('interval 6');
    expect(screen.getByRole('button', { name: /Fastest/ })).toHaveTextContent('under an interval');
    // ...and the longer alternative is quoted in whole intervals.
    expect(screen.getByRole('button', { name: /1.3 intervals/ })).toBeInTheDocument();
  });

  it('marks the chosen route with aria-pressed and reports the click', () => {
    const onSelectChoice = vi.fn();
    setup({
      destination: { planetId: 'p0', q: 3, r: 0 },
      choices: [
        { cells: [], cost: 3, intervals: 1.0 },
        { cells: [], cost: 5, intervals: 2.0 },
      ],
      selectedChoice: 1,
      onSelectChoice,
    });
    expect(screen.getByRole('button', { name: /Alternative 1/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Fastest/ })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: /Fastest/ }));
    expect(onSelectChoice).toHaveBeenCalledWith(0);
  });

  it('will not send until every step has an answer', () => {
    const complete = {
      destination: { planetId: 'p0', q: 3, r: 0 },
      choices: [{ cells: [], cost: 3, intervals: 1.0 }],
      selectedChoice: 0,
      selectedCarrierId: 50,
      cargo: [{ resource: 'Copper Ore', amount: '10' }],
    };
    setup({ ...complete, destination: null });
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    setup({ ...complete, selectedCarrierId: null });
    expect(screen.getAllByRole('button', { name: 'Send' }).at(-1)).toBeDisabled();
    setup({ ...complete, cargo: [{ resource: 'Copper Ore', amount: '0' }] });
    expect(screen.getAllByRole('button', { name: 'Send' }).at(-1)).toBeDisabled();
    setup(complete);
    expect(screen.getAllByRole('button', { name: 'Send' }).at(-1)).toBeEnabled();
  });

  it('announces a failure assertively and a benign outcome politely', () => {
    setup({ status: { tone: 'error', message: 'Nation mismatch.' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Nation mismatch.');
    setup({ status: { tone: 'notice', message: 'Pick a carrier first.' } });
    expect(screen.getAllByRole('status').some((n) => n.textContent?.includes('Pick a carrier first.'))).toBe(true);
  });

  it('has no WCAG A/AA violations — empty, mid-flow, and complete', async () => {
    const { container: a } = setup({ carriers: [] });
    expect(await axe(a)).toHaveNoViolations();

    const { container: b } = setup({
      selectedCarrierId: 50,
      cargo: [{ resource: 'Copper Ore', amount: '10' }],
      destination: { planetId: 'p0', q: 3, r: 0 },
      choices: [{ cells: [], cost: 3, intervals: 1.0 }, { cells: [], cost: 5, intervals: 2.0 }],
      selectedChoice: 0,
      status: { tone: 'error', message: 'Something went wrong.' },
    });
    expect(await axe(b)).toHaveNoViolations();
  });
});


describe('cargo manifest — several resources per shipment', () => {
  it('a line counts only once it names a resource and a positive amount', () => {
    expect(cargoLineReady({ resource: '', amount: '5' })).toBe(false);
    expect(cargoLineReady({ resource: 'Steel', amount: '0' })).toBe(false);
    expect(cargoLineReady({ resource: 'Steel', amount: '' })).toBe(false);
    expect(cargoLineReady({ resource: 'Steel', amount: '5' })).toBe(true);
  });

  it('offers only what is in store, with how much of it', () => {
    setup();
    const select = screen.getByLabelText('Resource 1') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Choose a resource…', 'Copper Ore: 10', 'Steel: 3']);
  });

  it('caps the amount at what is in store for the chosen resource', () => {
    setup({ cargo: [{ resource: 'Copper Ore', amount: '1' }] });
    expect(screen.getByLabelText('Amount 1')).toHaveAttribute('max', '10');
  });

  it('says so when the structure has nothing in store', () => {
    setup({ resources: [] });
    const select = screen.getByLabelText('Resource 1') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Nothing in storage']);
  });

  it('renders one row per resource aboard, each separately labelled', () => {
    setup({ cargo: [{ resource: 'Copper Ore', amount: '10' }, { resource: 'Steel', amount: '2' }] });
    expect(screen.getByLabelText('Resource 1')).toHaveValue('Copper Ore');
    expect(screen.getByLabelText('Amount 2')).toHaveValue(2);
  });

  it('adds a line without disturbing the ones already there', () => {
    const onCargoChange = vi.fn();
    setup({ cargo: [{ resource: 'Steel', amount: '2' }], onCargoChange });
    fireEvent.click(screen.getByRole('button', { name: /add another resource/i }));
    expect(onCargoChange).toHaveBeenCalledWith([
      { resource: 'Steel', amount: '2' },
      { resource: '', amount: '1' },
    ]);
  });

  it('edits one line in place', () => {
    const onCargoChange = vi.fn();
    setup({ cargo: [{ resource: 'Steel', amount: '2' }, { resource: '', amount: '1' }], onCargoChange });
    fireEvent.change(screen.getByLabelText('Resource 2'), { target: { value: 'Copper Ore' } });
    expect(onCargoChange).toHaveBeenCalledWith([
      { resource: 'Steel', amount: '2' },
      { resource: 'Copper Ore', amount: '1' },
    ]);
  });

  it('offers removal only when there is more than one line to remove', () => {
    setup({ cargo: [{ resource: 'Steel', amount: '2' }] });
    expect(screen.queryByRole('button', { name: /remove cargo line/i })).not.toBeInTheDocument();

    const onCargoChange = vi.fn();
    setup({ cargo: [{ resource: 'Steel', amount: '2' }, { resource: 'Food', amount: '3' }], onCargoChange });
    fireEvent.click(screen.getAllByRole('button', { name: /remove cargo line 1/i })[0]);
    expect(onCargoChange).toHaveBeenCalledWith([{ resource: 'Food', amount: '3' }]);
  });

  it('can send once ANY line is loadable, even with a blank one below it', () => {
    setup({
      selectedCarrierId: 50,
      destination: { planetId: 'p0', q: 3, r: 0 },
      choices: [{ cells: [], cost: 3, intervals: 1.0 }],
      selectedChoice: 0,
      cargo: [{ resource: 'Steel', amount: '2' }, { resource: '', amount: '1' }],
    });
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });
});


describe('move variant — the founder’s move / re-route case', () => {
  const truckPiece: BoardPieceRow = {
    kind: 'unit', id: 50, nation: 'A', type_key: 'Truck', planet_id: 'p0', q: 1, r: 0, layer: 0,
  };

  it('names the piece being moved, not a place it ships from', () => {
    setup({ variant: 'move', origin: truckPiece });
    expect(screen.getByRole('group', { name: /^move truck #50$/i })).toBeInTheDocument();
  });

  it('does not show cargo or carrier — the piece IS the carrier', () => {
    setup({ variant: 'move', origin: truckPiece });
    expect(screen.queryByLabelText('Resource 1')).not.toBeInTheDocument();
    expect(screen.queryByText(/no carrier is standing next to/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add another resource/i })).not.toBeInTheDocument();
  });

  it('still asks where to go, and offers the routes', () => {
    setup({
      variant: 'move', origin: truckPiece,
      destination: { planetId: 'p0', q: 4, r: 0 },
      choices: [{ cells: [], cost: 3, intervals: 0.5 }],
      selectedChoice: 0,
    });
    // A place in words — with no building beside it, that is open ground. Never a cell.
    expect(screen.getByText('Open ground')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fastest/ })).toBeInTheDocument();
  });

  it('sends with NOTHING loaded — that is the whole point', () => {
    setup({
      variant: 'move', origin: truckPiece,
      destination: { planetId: 'p0', q: 4, r: 0 },
      choices: [{ cells: [], cost: 3, intervals: 1.0 }],
      selectedChoice: 0,
      selectedCarrierId: null,
      cargo: [{ resource: '', amount: '1' }],
    });
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('still will not send without a destination and a chosen route', () => {
    setup({ variant: 'move', origin: truckPiece });
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('has no WCAG A/AA violations when moving', async () => {
    const { container } = setup({
      variant: 'move', origin: truckPiece,
      destination: { planetId: 'p0', q: 4, r: 0 },
      choices: [{ cells: [], cost: 3, intervals: 1.0 }],
      selectedChoice: 0,
    });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('deliver variant — unload next door', () => {
  const targets = [
    { key: 'facility:4', label: 'Tier I Factory #2' },
    { key: 'unit:77', label: 'Truck #5 — Nation B (transfer)' },
  ];
  const deliver = (over: Partial<ShipmentPanelProps> = {}) =>
    setup({
      variant: 'deliver', origin: truck, resources: [{ resource: 'Copper', amount: 1 }],
      cargo: [{ resource: 'Copper', amount: '1' }], targets, ...over,
    });

  it('offers what is aboard and who can take it — no carrier, destination or routes', () => {
    deliver();
    expect(screen.getByRole('heading', { name: 'Deliver from Truck #50' })).toBeInTheDocument();
    expect(screen.getByLabelText('Deliver to')).toBeInTheDocument();
    expect(screen.queryByText('Destination')).toBeNull();
    expect(screen.queryByText('Carrier')).toBeNull();
  });

  it('delivers once someone next door is chosen and something is loaded', () => {
    const onSend = vi.fn();
    deliver({ selectedTarget: 'facility:4', onSend });
    const button = screen.getByRole('button', { name: 'Deliver' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onSend).toHaveBeenCalled();
  });

  it('reports the choice of receiver, including another nation’s carrier', () => {
    const onSelectTarget = vi.fn();
    deliver({ onSelectTarget });
    fireEvent.change(screen.getByLabelText('Deliver to'), { target: { value: 'unit:77' } });
    expect(onSelectTarget).toHaveBeenCalledWith('unit:77');
  });

  it('says so when nothing is next to it', () => {
    deliver({ targets: [] });
    expect(screen.getByText(/Nothing next to it to deliver to/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deliver' })).toBeDisabled();
  });

  it('has no accessibility violations', async () => {
    const { container } = deliver({ selectedTarget: 'facility:4' });
    expect(await axe(container)).toHaveNoViolations();
  });
});
