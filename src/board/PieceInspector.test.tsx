import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { PieceInspector } from './PieceInspector';
import type { PieceReport } from './pieceReport';

const report: PieceReport = {
  title: 'Truck #2',
  subtitle: 'Yours · Planet Magister',
  status: { label: 'Shipping → next to Tier I Factory #2', tone: 'moving' },
  facts: [
    { label: 'Health', value: '10 / 10' },
    { label: 'Destination', value: 'next to Tier I Factory #2' },
    { label: 'Arrives', value: 'interval 17' },
  ],
  stockLabel: 'Aboard',
  stock: [{ resource: 'Copper', amount: 1 }],
  note: null,
};

describe('PieceInspector', () => {
  it('names the piece and says what it is doing, in words', () => {
    render(<PieceInspector report={report} onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Truck #2' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Shipping → next to Tier I Factory #2');
    expect(screen.getByText('interval 17')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Aboard' })).toBeInTheDocument();
    expect(screen.getByText('Copper')).toBeInTheDocument();
  });

  // Founder, 2026-12-17: storage "list first instead of hiding it at the bottom".
  it('lists what it holds before the buttons and the facts', () => {
    const actions = [{ key: 'x', label: 'Create shipment', onClick: vi.fn() }];
    render(<PieceInspector report={report} onClose={vi.fn()} actions={actions} />);
    const store = screen.getByRole('heading', { name: 'Aboard' });
    const button = screen.getByRole('button', { name: 'Create shipment' });
    const fact = screen.getByText('interval 17');
    expect(store.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(store.compareDocumentPosition(fact) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('closes from its button', () => {
    const onClose = vi.fn();
    render(<PieceInspector report={report} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close piece details' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('says "Nothing" for an empty store rather than showing an empty list', () => {
    render(<PieceInspector report={{ ...report, stockLabel: 'Storage', stock: [] }} onClose={vi.fn()} />);
    expect(screen.getByText('Nothing')).toBeInTheDocument();
  });

  it('offers actions right in the card, and runs the one clicked', () => {
    const ship = vi.fn();
    const enable = vi.fn();
    render(
      <PieceInspector
        report={report}
        onClose={vi.fn()}
        actions={[{ key: 'ship', label: 'Create shipment', onClick: ship }, { key: 'toggle', label: 'Enable', onClick: enable }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enable' }));
    expect(enable).toHaveBeenCalled();
    expect(ship).not.toHaveBeenCalled();
  });

  it('holds the actions while one is in flight, and announces a failure', () => {
    render(
      <PieceInspector
        report={report}
        onClose={vi.fn()}
        busy
        actions={[{ key: 'toggle', label: 'Enable', onClick: vi.fn() }]}
        actionStatus={{ tone: 'error', message: 'No free worker available.' }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Enable' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('No free worker available.');
  });

  it('shows no status line for a rival’s piece — just its name, nation and planet', () => {
    render(<PieceInspector report={{ ...report, status: null, facts: [], stockLabel: null, stock: [] }} onClose={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Truck #2' })).toBeInTheDocument();
    expect(screen.getByText('Yours · Planet Magister')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows where a moving piece is going, and offers to stop it (founder, 2026-11-29)', () => {
    const pause = vi.fn();
    render(
      <PieceInspector
        report={report}
        onClose={vi.fn()}
        actions={[
          { key: 'move', label: 'Move / re-route', onClick: vi.fn() },
          { key: 'pause', label: 'Pause', onClick: pause },
        ]}
      />,
    );
    expect(screen.getByText('Destination')).toBeInTheDocument();
    expect(screen.getAllByText('next to Tier I Factory #2').length).toBeGreaterThan(0);
    expect(screen.getByText('interval 17')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(pause).toHaveBeenCalled();
  });

  it('a paused piece offers Resume instead, and says it is being held', () => {
    const resume = vi.fn();
    render(
      <PieceInspector
        report={{
          ...report,
          status: { label: 'Paused → next to Tier I Factory #2', tone: 'waiting' },
          facts: [{ label: 'Destination', value: 'next to Tier I Factory #2' }, { label: 'Journey left', value: '2 steps' }],
          note: 'Resume to carry on, or re-route it somewhere else.',
        }}
        onClose={vi.fn()}
        actions={[{ key: 'resume', label: 'Resume', onClick: resume }]}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Paused →');
    expect(screen.getByText('Journey left')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(resume).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('renders nothing when no piece is picked', () => {
    const { container } = render(<PieceInspector report={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  // Founder, 2026-12-17: Attack, once a unit's attacks are used — "gray out the button and make it
  // not clickable".
  it('shows a disabled action greyed out, and a click does nothing', () => {
    const attack = vi.fn();
    render(
      <PieceInspector
        report={report}
        onClose={vi.fn()}
        actions={[{ key: 'mil-attack', label: 'Attack…', onClick: attack, disabled: true }]}
      />,
    );
    const button = screen.getByRole('button', { name: 'Attack…' });
    expect(button).toBeDisabled();
    expect(button).toHaveStyle({ cursor: 'not-allowed' });
    fireEvent.click(button);
    expect(attack).not.toHaveBeenCalled();
  });

  it('has no accessibility violations with a disabled action', async () => {
    const { container } = render(
      <PieceInspector report={report} onClose={vi.fn()} actions={[{ key: 'mil-attack', label: 'Attack…', onClick: vi.fn(), disabled: true }]} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <PieceInspector
        report={{ ...report, note: 'It carries on by itself.' }}
        onClose={vi.fn()}
        actions={[{ key: 'ship', label: 'Create shipment', onClick: vi.fn() }]}
        actionStatus={{ tone: 'success', message: 'Enabled.' }}
      />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
