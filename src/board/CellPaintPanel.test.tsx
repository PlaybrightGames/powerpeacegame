// CellPaintPanel is props-only, so these tests drive it directly. Accessibility is asserted
// alongside behaviour (jest-axe), per the project's WCAG 2.1 AA rule.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { CellPaintPanel, type CellPaintPanelProps } from './CellPaintPanel';
import { saveSummary } from './cellPaintStyle';

function props(overrides: Partial<CellPaintPanelProps> = {}): CellPaintPanelProps {
  return {
    planetName: 'Planet Acra',
    changes: 0,
    everSaved: true,
    artChanged: false,
    layer: 'terrain',
    onLayerChange: vi.fn(),
    terrain: 'ocean',
    onTerrainChange: vi.fn(),
    owner: null,
    onOwnerChange: vi.fn(),
    tool: 'brush',
    onToolChange: vi.fn(),
    radius: 0,
    onRadiusChange: vi.fn(),
    canUndo: false,
    canRedo: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onSave: vi.fn(),
    saving: false,
    onExport: vi.fn(),
    onImport: vi.fn(),
    onStartOver: vi.fn(),
    status: null,
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('saveSummary', () => {
  it.each([
    [0, true, 'Saved'],
    [1, true, '1 unsaved change'],
    [5, true, '5 unsaved changes'],
    [0, false, 'Not saved yet'],
    [3, false, 'Not saved yet · 3 edited'],
  ])('%i changes, ever saved %s → %s', (changes, everSaved, text) => {
    expect(saveSummary(changes, everSaved)).toBe(text);
  });
});

describe('CellPaintPanel', () => {
  it('has no accessibility violations on the terrain layer', async () => {
    const { container } = render(<CellPaintPanel {...props()} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations on the owners layer, with a warning and a status showing', async () => {
    const { container } = render(
      <CellPaintPanel
        {...props({ layer: 'owner', owner: 'C', artChanged: true, status: { tone: 'error', message: 'Refused.' } })}
      />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('asks the host to pick a planet before anything can be saved', () => {
    render(<CellPaintPanel {...props({ planetName: null })} />);
    expect(screen.getByText('Click a planet to start painting it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset terrain to art' })).toBeDisabled();
  });

  it('names the planet on the save button and says what is unsaved', () => {
    const onSave = vi.fn();
    render(<CellPaintPanel {...props({ changes: 4, onSave })} />);
    expect(screen.getByText(/4 unsaved changes/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Planet Acra' }));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('offers every planet terrain by name, never space, and marks the chosen one', () => {
    const onTerrainChange = vi.fn();
    render(<CellPaintPanel {...props({ onTerrainChange })} />);
    for (const name of ['Water', 'Plain', 'Forest', 'Desert', 'Hill', 'Mountain', 'Snow', 'Swamp']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Space' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Water' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Swamp' }));
    expect(onTerrainChange).toHaveBeenCalledWith('swamp');
  });

  it('offers Delete cell on the terrain brush, and explains it only once chosen', async () => {
    const onTerrainChange = vi.fn();
    const { rerender, container } = render(<CellPaintPanel {...props({ onTerrainChange })} />);
    const del = screen.getByRole('button', { name: 'Delete cell' });
    expect(del).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText(/leaves the board/)).toBeNull();
    fireEvent.click(del);
    expect(onTerrainChange).toHaveBeenCalledWith('deleted');

    rerender(<CellPaintPanel {...props({ onTerrainChange, terrain: 'deleted' })} />);
    expect(screen.getByRole('button', { name: 'Delete cell' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Saving takes any piece on it off the board/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('switches to owners, offering Unclaimed and all 26 nations', () => {
    const onLayerChange = vi.fn();
    const onOwnerChange = vi.fn();
    const { rerender } = render(<CellPaintPanel {...props({ onLayerChange })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Owners' }));
    expect(onLayerChange).toHaveBeenCalledWith('owner');

    rerender(<CellPaintPanel {...props({ layer: 'owner', owner: null, onOwnerChange })} />);
    expect(screen.getByRole('button', { name: 'Unclaimed' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: /^Nation [A-Z]$/ })).toHaveLength(26);
    fireEvent.click(screen.getByRole('button', { name: 'Nation Q' }));
    expect(onOwnerChange).toHaveBeenCalledWith('Q');
    fireEvent.click(screen.getByRole('button', { name: 'Unclaimed' }));
    expect(onOwnerChange).toHaveBeenLastCalledWith(null);
  });

  it('shows brush sizes for the brush, and explains the fill instead', () => {
    const onRadiusChange = vi.fn();
    const { rerender } = render(<CellPaintPanel {...props({ onRadiusChange })} />);
    fireEvent.click(screen.getByRole('button', { name: '7 cells' }));
    expect(onRadiusChange).toHaveBeenCalledWith(1);
    rerender(<CellPaintPanel {...props({ tool: 'fill' })} />);
    expect(screen.queryByRole('group', { name: 'Brush size' })).toBeNull();
    expect(screen.getByText(/every connected cell/)).toBeInTheDocument();
  });

  it('enables undo and redo only when there is something to undo or redo', () => {
    const onUndo = vi.fn();
    const { rerender } = render(<CellPaintPanel {...props()} />);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    rerender(<CellPaintPanel {...props({ canUndo: true, onUndo })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
  });

  it('resets only the layer being painted, and says which', () => {
    const onStartOver = vi.fn();
    const { rerender } = render(<CellPaintPanel {...props({ onStartOver })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset terrain to art' }));
    expect(onStartOver).toHaveBeenCalledTimes(1);
    rerender(<CellPaintPanel {...props({ layer: 'owner', onStartOver })} />);
    expect(screen.getByRole('button', { name: 'Clear all owners' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reset terrain to art' })).toBeNull();
  });

  it('warns when the art changed under the labels', () => {
    render(<CellPaintPanel {...props({ artChanged: true })} />);
    expect(screen.getByRole('note')).toHaveTextContent(/art has changed/);
  });

  it('reads an imported file and hands over its text', async () => {
    const onImport = vi.fn();
    render(<CellPaintPanel {...props({ onImport })} />);
    const file = new File(['{"format":"pnp-cell-labels"}'], 'acra.json', { type: 'application/json' });
    await userEvent.upload(screen.getByLabelText('Import a cell-label file'), file);
    await waitFor(() => expect(onImport).toHaveBeenCalledWith('{"format":"pnp-cell-labels"}'));
  });

  it('announces status politely and closes with Done', () => {
    const onClose = vi.fn();
    render(<CellPaintPanel {...props({ status: { tone: 'success', message: 'Saved 397 cells.' }, onClose })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Saved 397 cells.');
    fireEvent.click(screen.getByRole('button', { name: 'Stop painting cells' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('lists each planet’s cell heights read-only, accessibly, with no button to write them', async () => {
    const heights = [
      { tone: 'success' as const, message: 'Heights: saved for this art (Planet Acra, acra_test).' },
      { tone: 'error' as const, message: 'Heights: missing for this art (Planet Zy, zy_test) — run npx vite-node tools/bake-heights.ts and push its migration.' },
    ];
    const { container } = render(<CellPaintPanel {...props({ heights })} />);
    const list = screen.getByRole('region', { name: 'Cell heights' });
    expect(list).toHaveTextContent('Heights: saved for this art (Planet Acra, acra_test).');
    expect(list).toHaveTextContent('tools/bake-heights.ts');
    expect(screen.queryByRole('button', { name: /heights/i })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows no heights section when there is nothing to report', () => {
    render(<CellPaintPanel {...props()} />);
    expect(screen.queryByRole('region', { name: 'Cell heights' })).toBeNull();
  });
});
