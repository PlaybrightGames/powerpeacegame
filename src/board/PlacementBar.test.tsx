// Component tests for the /board placement bar — the DOM surface of the placement
// write path. It holds no state and does no I/O, so everything here is props in,
// rendered result out. Accessibility is asserted alongside behaviour (jest-axe).
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { PlacementBar, type PlacementBarProps } from './PlacementBar';
import type { PlaceablePiece } from './placementModel';

const PIECES: PlaceablePiece[] = [
  { key: 'settlement:3', kind: 'settlement', globalId: 3, typeKey: 'Town', label: 'Town #3' },
  { key: 'facility:2', kind: 'facility', globalId: 2, typeKey: 'Mine', label: 'Mine #2' },
  { key: 'unit:1', kind: 'unit', globalId: 1, typeKey: 'Truck', label: 'Truck #1' },
];

function setup(props: Partial<PlacementBarProps> = {}) {
  const merged: PlacementBarProps = {
    mode: 'place',
    pieces: PIECES,
    selectedKey: null,
    onSelect: vi.fn(),
    status: null,
    busy: false,
    signedIn: true,
    loading: false,
    collapsed: false,
    onCollapsedChange: vi.fn(),
    ...props,
  };
  return { ...render(<PlacementBar {...merged} />), props: merged };
}

describe('PlacementBar — choosing a piece', () => {
  it('offers every unplaced piece, grouped by kind', () => {
    setup();
    const select = screen.getByLabelText('Piece to place') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Choose a piece…',
      'Town #3',
      'Mine #2',
      'Truck #1',
    ]);
    expect(screen.getByText('3 unplaced')).toBeInTheDocument();
  });

  it('reports the chosen piece back by key', () => {
    const { props } = setup();
    fireEvent.change(screen.getByLabelText('Piece to place'), { target: { value: 'unit:1' } });
    expect(props.onSelect).toHaveBeenCalledWith('unit:1');
  });

  it('reports a cleared selection as null rather than an empty string', () => {
    const { props } = setup({ selectedKey: 'unit:1' });
    fireEvent.change(screen.getByLabelText('Piece to place'), { target: { value: '' } });
    expect(props.onSelect).toHaveBeenCalledWith(null);
  });

  it('disables the selector and says so when nothing is left to place', () => {
    setup({ pieces: [] });
    const select = screen.getByLabelText('Piece to place') as HTMLSelectElement;
    expect(select).toBeDisabled();
    expect(screen.getByText('Nothing to place')).toBeInTheDocument();
    expect(screen.getByText('Every piece you own is already on the board.')).toBeInTheDocument();
  });

  it('explains that placement needs a signed-in nation', () => {
    setup({ signedIn: false, pieces: [] });
    expect(screen.getByText('Sign in to place your pieces on the board.')).toBeInTheDocument();
  });

  it('words the waiting state so it is true signed out as well as mid-fetch', () => {
    // The game context stays `loading` forever when nobody is signed in, so this line is
    // what a signed-out viewer of /board actually reads.
    setup({ loading: true, signedIn: false, pieces: [] });
    expect(
      screen.getByText('Waiting for game data — placing a piece needs a signed-in nation.'),
    ).toBeInTheDocument();
  });

  it('tells the player what to do next once a piece is chosen', () => {
    setup({ selectedKey: 'facility:2' });
    expect(screen.getByText('Click land on a planet to place the selected piece.')).toBeInTheDocument();
  });
});

describe('PlacementBar — outcome feedback', () => {
  it('announces a success politely, with the state in words', () => {
    setup({ status: { tone: 'success', message: 'placed' } });
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Placed: placed');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('shows a server NOTICE as a refusal, not a failure', () => {
    setup({ status: { tone: 'notice', message: 'that cell is already occupied.' } });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Not placed: that cell is already occupied.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('announces a genuine error assertively', () => {
    setup({ status: { tone: 'error', message: 'that unit belongs to nation B.' } });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Placement failed: that unit belongs to nation B.');
    expect(alert).toHaveAttribute('aria-live', 'assertive');
  });

  it('shows the in-flight state instead of a stale outcome while writing', () => {
    setup({ busy: true, status: { tone: 'success', message: 'placed' } });
    expect(screen.getByRole('status')).toHaveTextContent('Placing…');
    expect(screen.queryByText(/Placed:/)).toBeNull();
    expect(screen.getByLabelText('Piece to place')).toBeDisabled();
  });
});

describe('PlacementBar — modes', () => {
  it('has no mode buttons — moving and shipping start from a piece’s card', () => {
    setup();
    expect(screen.queryByRole('group', { name: 'Board mode' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ship cargo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move / re-route' })).toBeNull();
    expect(screen.queryByRole('button', { name: /trade route/i })).toBeNull();
  });

  it('explains a move in progress in place of the piece picker', () => {
    setup({ mode: 'move' });
    expect(screen.queryByLabelText('Piece to place')).toBeNull();
    expect(screen.getByText(/Moving the unit you chose/)).toBeInTheDocument();
  });

  it('explains a shipment in progress, with no placement hint', () => {
    setup({ mode: 'ship' });
    expect(screen.queryByText(/Pick one of your pieces/)).toBeNull();
    expect(screen.getByText(/Shipping from the building you chose/)).toBeInTheDocument();
  });
});

describe('PlacementBar — accessibility', () => {
  it('has no violations in any state', async () => {
    const { container, rerender } = render(
      <PlacementBar
        mode="place"
        pieces={PIECES}
        selectedKey="unit:1"
        onSelect={vi.fn()}
        status={{ tone: 'success', message: 'placed' }}
        busy={false}
        signedIn
        loading={false}
        collapsed={false}
        onCollapsedChange={vi.fn()}
      />,
    );
    expect(await axe(container)).toHaveNoViolations();

    rerender(
      <PlacementBar
        mode="place"
        pieces={[]}
        selectedKey={null}
        onSelect={vi.fn()}
        status={{ tone: 'error', message: 'that unit belongs to nation B.' }}
        busy={false}
        signedIn={false}
        loading={false}
        collapsed={false}
        onCollapsedChange={vi.fn()}
      />,
    );
    expect(await axe(container)).toHaveNoViolations();

    rerender(
      <PlacementBar
        mode="ship"
        pieces={PIECES}
        selectedKey={null}
        onSelect={vi.fn()}
        status={null}
        busy
        signedIn
        loading={false}
        collapsed={false}
        onCollapsedChange={vi.fn()}
      />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('PlacementBar — opening and closing', () => {
  it('hides the panel when closed, keeping its id valid for aria-controls', () => {
    // Same contract as SettingsMenu: still in the DOM, but `display: none` takes it out of the
    // view AND the accessibility tree, so nothing invisible stays tabbable or announced.
    setup({ collapsed: true });
    expect(screen.getByLabelText('Piece to place')).not.toBeVisible();
    expect(screen.queryByRole('button', { name: 'Place piece' })).toBeNull();
  });

  it('shows the panel when open', () => {
    setup({ collapsed: false });
    expect(screen.getByLabelText('Piece to place')).toBeVisible();
  });

  it('marks the toggle expanded to match', () => {
    setup({ collapsed: true });
    expect(screen.getByRole('button', { name: 'Pieces' })).toHaveAttribute('aria-expanded', 'false');
    setup({ collapsed: false });
    expect(screen.getAllByRole('button', { name: 'Pieces' })[1]).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('reports the state it wants rather than holding it', () => {
    const { props } = setup({ collapsed: false });
    fireEvent.click(screen.getByRole('button', { name: 'Pieces' }));
    expect(props.onCollapsedChange).toHaveBeenCalledWith(true);
  });

  it('opens again from the closed toggle', () => {
    const { props } = setup({ collapsed: true });
    fireEvent.click(screen.getByRole('button', { name: 'Pieces' }));
    expect(props.onCollapsedChange).toHaveBeenCalledWith(false);
  });

  it('has no accessibility violations while closed', async () => {
    const { container } = setup({ collapsed: true });
    expect(await axe(container)).toHaveNoViolations();
  });
});
