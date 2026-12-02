import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { axe } from '../test/axe';
import { LivePieceLegend } from './LivePieceLegend';

const NONE = { unit: 0, facility: 0, settlement: 0 };

describe('LivePieceLegend', () => {
  it('says it is waiting while game data has not arrived', () => {
    render(<LivePieceLegend loading counts={NONE} />);
    expect(screen.getByText('Waiting for live game data…')).toBeInTheDocument();
  });

  it('states the empty board explicitly rather than showing a bare zero', () => {
    render(<LivePieceLegend loading={false} counts={NONE} />);
    expect(screen.getByText('No pieces are placed on the board yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('lists a count per kind once pieces are on the board', () => {
    render(<LivePieceLegend loading={false} counts={{ unit: 3, facility: 0, settlement: 12 }} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['Settlements12', 'Facilities0', 'Units3']);
  });

  it('announces updates politely instead of stealing focus', () => {
    render(<LivePieceLegend loading={false} counts={{ unit: 1, facility: 1, settlement: 1 }} />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });

  it('has no accessibility violations in any state', async () => {
    const { container, rerender } = render(<LivePieceLegend loading counts={NONE} />);
    expect(await axe(container)).toHaveNoViolations();

    rerender(<LivePieceLegend loading={false} counts={NONE} />);
    expect(await axe(container)).toHaveNoViolations();

    rerender(<LivePieceLegend loading={false} counts={{ unit: 2, facility: 1, settlement: 4 }} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
