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
    facing: 0,
    onRotate: vi.fn(),
    // A stand-in for the board's 3D canvas: the bar only decides whether to show the slot.
    preview: <div data-testid="preview" />,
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
        facing={0}
        onRotate={vi.fn()}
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
        facing={0}
        onRotate={vi.fn()}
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
        facing={0}
        onRotate={vi.fn()}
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

/**
 * Rotating before placing (founder, 2026-12-11). The control is deliberately absent for units:
 * `place_piece()` does not store a facing for them, because a travelling unit's heading comes
 * from its route — showing a turn control there would promise something the board cannot keep.
 */
describe('rotate before placing', () => {
  const rotateButton = () => screen.queryByRole('button', { name: /rotate the piece/i });

  it('offers the turn once a structure is chosen', () => {
    setup({ selectedKey: 'facility:2', facing: 0 });
    expect(rotateButton()).toBeTruthy();
  });

  it('shows which way the piece will face', () => {
    setup({ selectedKey: 'facility:2', facing: 180 });
    expect(screen.getByRole('button', { name: /rotate the piece/i }).textContent).toContain('180');
  });

  it('asks the board to step the turn', () => {
    const onRotate = vi.fn();
    setup({ selectedKey: 'settlement:3', facing: 90, onRotate });
    fireEvent.click(screen.getByRole('button', { name: /rotate the piece/i }));
    expect(onRotate).toHaveBeenCalledTimes(1);
  });

  it('does NOT offer it for a unit, whose heading comes from its route', () => {
    setup({ selectedKey: 'unit:1', facing: 0 });
    expect(rotateButton()).toBeNull();
  });

  it('does not offer it before a piece is chosen', () => {
    setup({ selectedKey: null });
    expect(rotateButton()).toBeNull();
  });

  it('goes quiet while a placement is in flight', () => {
    setup({ selectedKey: 'facility:2', busy: true });
    expect(screen.getByRole('button', { name: /rotate the piece/i })).toBeDisabled();
  });

  it('states the current facing to a screen reader, not just in the glyph', async () => {
    const { container } = setup({ selectedKey: 'facility:2', facing: 270 });
    expect(screen.getByRole('button', { name: /currently facing 270 degrees/i })).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });
});

/**
 * The preview slot. The bar does not build the canvas — the board does — so what is asserted here
 * is the only thing the bar decides: WHEN the preview is shown. Keeping the 3D on the other side
 * of a slot is what lets this whole file run in jsdom.
 */
describe('preview slot', () => {
  it('shows the preview once a structure is chosen', () => {
    setup({ selectedKey: 'facility:2' });
    expect(screen.queryByTestId('preview')).toBeTruthy();
  });

  it('shows it for a unit too — seeing the piece matters even without a turn to make', () => {
    // Founder, 2026-12-12: "for the moving pieces that dont currently have previews, lets add the
    // preview so they can still see what it looks like, but no option to rotate."
    setup({ selectedKey: 'unit:1' });
    expect(screen.queryByTestId('preview')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /rotate the piece/i })).toBeNull();
  });

  it('hides it before anything is chosen', () => {
    setup({ selectedKey: null });
    expect(screen.queryByTestId('preview')).toBeNull();
  });

  it('sits with the rotate control, so the turn and its result read together', () => {
    setup({ selectedKey: 'settlement:3' });
    const preview = screen.getByTestId('preview');
    const button = screen.getByRole('button', { name: /rotate the piece/i });
    // The preview must come BEFORE the button in document order.
    expect(preview.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

/**
 * Confirm placement. The bar does not own the flow — the board holds the pending piece and draws
 * it — so what is asserted here is the only thing the bar decides: which controls are on offer,
 * and that the one that writes is clearly the one that writes.
 */
describe('confirm placement', () => {
  const confirmButton = () => screen.queryByRole('button', { name: /place it here/i });
  const cancelButton = () => screen.queryByRole('button', { name: /cancel this placement/i });

  it('offers nothing to confirm until a piece is standing on a cell', () => {
    setup({ selectedKey: 'facility:2' });
    expect(confirmButton()).toBeNull();
    expect(cancelButton()).toBeNull();
  });

  it('offers to place it, or to take it back', () => {
    setup({ selectedKey: 'facility:2', pendingPlacement: true });
    expect(confirmButton()).toBeTruthy();
    expect(cancelButton()).toBeTruthy();
  });

  it('asks the board to commit, and to cancel', () => {
    const onConfirmPlacement = vi.fn();
    const onCancelPlacement = vi.fn();
    setup({ selectedKey: 'facility:2', pendingPlacement: true, onConfirmPlacement, onCancelPlacement });
    fireEvent.click(screen.getByRole('button', { name: /place it here/i }));
    expect(onConfirmPlacement).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /cancel this placement/i }));
    expect(onCancelPlacement).toHaveBeenCalledTimes(1);
  });

  it('keeps the turn on offer for a structure, so it can be adjusted before committing', () => {
    setup({ selectedKey: 'facility:2', pendingPlacement: true });
    expect(screen.queryByRole('button', { name: /rotate the piece/i })).toBeTruthy();
  });

  it('still offers a unit no turn, only confirm and cancel', () => {
    setup({ selectedKey: 'unit:1', pendingPlacement: true });
    expect(confirmButton()).toBeTruthy();
    expect(screen.queryByRole('button', { name: /rotate the piece/i })).toBeNull();
  });

  it('names the move gesture, which has no control of its own', () => {
    setup({ selectedKey: 'facility:2', pendingPlacement: true });
    expect(screen.getByText(/click another cell to move it/i)).toBeTruthy();
  });

  it('goes quiet while the write is in flight', () => {
    setup({ selectedKey: 'facility:2', pendingPlacement: true, busy: true });
    expect(screen.getByRole('button', { name: /place it here/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /cancel this placement/i })).toBeDisabled();
  });

  it('has no accessibility violations while confirming', async () => {
    const { container } = setup({ selectedKey: 'facility:2', pendingPlacement: true });
    expect(await axe(container)).toHaveNoViolations();
  });
});

// ── The founder's military rules (2026-12-15) ────────────────────────────────

describe('units activated in a Military Base (rule 2)', () => {
  const FROM_BASE: PlaceablePiece = {
    key: 'unit:4',
    kind: 'unit',
    globalId: 4,
    typeKey: 'Tank',
    label: 'Tank #4 — in Military Base #1',
    base: { globalId: 9, label: 'Military Base #1', planetId: 'p1', q: 0, r: 0 },
  };

  it('lists them in a group of their own, after the ordinary units', () => {
    setup({ pieces: [...PIECES, FROM_BASE] });
    const select = screen.getByLabelText('Piece to place') as HTMLSelectElement;
    const groups = [...select.querySelectorAll('optgroup')].map((g) => g.label);
    expect(groups).toEqual(['Settlements', 'Facilities', 'Units', 'Activated in a base']);
    expect(screen.getByRole('option', { name: 'Tank #4 — in Military Base #1' })).toBeInTheDocument();
  });

  it('says it may only go next to its base before the first click', () => {
    setup({ pieces: [...PIECES, FROM_BASE], selectedKey: 'unit:4' });
    expect(screen.getByText('Click a glowing cell touching its Military Base to place it there.')).toBeInTheDocument();
  });

  it('has no accessibility violations with one chosen', async () => {
    const { container } = setup({ pieces: [...PIECES, FROM_BASE], selectedKey: 'unit:4' });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('military pickers (rules 3-5)', () => {
  it.each([
    ['attach', /pick its host in the panel on the left/i],
    ['load', /pick the carrier in the panel on the left/i],
    ['detach', /pick where it goes in the panel on the left/i],
    ['unload', /pick where it goes in the panel on the left/i],
    // R2-7 (founder, 2026-12-16): Troops and Space Fighters combine into groups, and split again.
    ['combine', /pick the unit to join it in the panel on the left/i],
    ['split', /choose how many and where they stand/i],
  ] as const)('explains a %s in progress in place of the piece picker', (mode, text) => {
    setup({ mode });
    expect(screen.getByRole('status')).toHaveTextContent(text);
    expect(screen.queryByLabelText('Piece to place')).toBeNull();
  });

  it('has no accessibility violations while a picker is open', async () => {
    const { container } = setup({ mode: 'detach' });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations while a group is being split', async () => {
    const { container } = setup({ mode: 'split' });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('aiming a launch or an attack (rules 8, 9, 11)', () => {
  it.each([
    ['launch', /click a cell on any planet or in open space/i],
    ['attack', /click a rival piece/i],
  ] as const)('explains a %s being aimed in place of the piece picker', (mode, text) => {
    setup({ mode });
    expect(screen.getByRole('status')).toHaveTextContent(text);
    expect(screen.queryByLabelText('Piece to place')).toBeNull();
  });

  it('has no accessibility violations while aiming', async () => {
    const { container } = setup({ mode: 'launch' });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('PlacementBar — rotating', () => {
  it('says a quarter turn for ordinary pieces', () => {
    setup({ selectedKey: 'facility:2', facing: 90 });
    expect(screen.getByText('Rotate 90° — facing 90°')).toBeInTheDocument();
  });

  it('says a sixth of a turn for a bridge, which faces the six hex directions', async () => {
    const { container, props } = setup({ selectedKey: 'facility:2', facing: 30, rotateStep: 60 });
    const button = screen.getByRole('button', { name: /Currently facing 30 degrees/ });
    expect(button).toHaveTextContent('Rotate 60° — facing 30°');
    fireEvent.click(button);
    expect(props.onRotate).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });
});
