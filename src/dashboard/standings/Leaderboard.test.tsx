// The leaderboard reads `nationScores`, which comes from the `nation_scores` view
// (20261207170000). That view did not exist until then — the client had queried it since the
// first commit and the failed read was swallowed by `|| []`, so this component rendered
// "No scores found" for every player, always. These tests pin what it does now that it has data.
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';
import { useGameData } from '../../GameContext';
import type { Mock } from 'vitest';

vi.mock('../../GameContext', () => ({ useGameData: vi.fn() }));
const mockUseGameData = useGameData as unknown as Mock;

import { Leaderboard } from './Leaderboard';

/** Deliberately out of rank order, so a passing test proves sorting rather than input order. */
function scores() {
  return [
    { id: 'A', total_points: 40, isactive: true },
    { id: 'C', total_points: 90, isactive: true },
    { id: 'B', total_points: 90, isactive: true },
    { id: 'Z', total_points: 500, isactive: false },
    { id: 'D', total_points: -4, isactive: true },
  ];
}

function ranks() {
  return screen.getAllByText(/^Nation [A-Z]/).map((el) => el.textContent?.trim() ?? '');
}

describe('Leaderboard', () => {
  it('ranks active nations by points, highest first', () => {
    mockUseGameData.mockReturnValue({ nationScores: scores(), nation: { id: 'A' } });
    render(<Leaderboard />);
    // B and C tie on 90 and are broken by id, so B precedes C — see the comparator note in
    // Leaderboard.tsx and the matching one in src/lib/boardLayout.ts.
    expect(ranks()).toEqual(['Nation B', 'Nation C', 'Nation A (You)', 'Nation D']);
  });

  it('leaves inactive nations out however high they score', () => {
    mockUseGameData.mockReturnValue({ nationScores: scores(), nation: { id: 'A' } });
    render(<Leaderboard />);
    // Z has 500 points — far and away the highest — and must still not appear.
    expect(screen.queryByText(/Nation Z/)).toBeNull();
    expect(screen.queryByText(/500 Points/)).toBeNull();
  });

  it('shows a negative total rather than hiding or clamping it', () => {
    mockUseGameData.mockReturnValue({ nationScores: scores(), nation: { id: 'A' } });
    render(<Leaderboard />);
    expect(screen.getByText(/-4 Points/)).toBeInTheDocument();
  });

  it('marks the signed-in nation', () => {
    mockUseGameData.mockReturnValue({ nationScores: scores(), nation: { id: 'A' } });
    render(<Leaderboard />);
    expect(screen.getByText(/Nation A \(You\)/)).toBeInTheDocument();
  });

  // REGRESSION. `Array.prototype.sort` reorders in place, and `nationScores` is React state owned
  // by GameProvider — the very array `planetTiles()` reads in Board.tsx. Sorting it before
  // filtering mutated that state on every render. Rendering must leave the input untouched.
  it('does not reorder the nationScores array it was given', () => {
    const live = scores();
    const before = live.map((n) => n.id);
    mockUseGameData.mockReturnValue({ nationScores: live, nation: { id: 'A' } });
    render(<Leaderboard />);
    expect(live.map((n) => n.id)).toEqual(before);
  });

  it('says so plainly when no nation is active yet', () => {
    // Today's production state: the view returns a row per nation, but nothing in the schema or
    // the app ever sets nation.is_active = true, so every row is filtered out here.
    mockUseGameData.mockReturnValue({
      nationScores: [{ id: 'A', total_points: 1811, isactive: false }],
      nation: { id: 'A' },
    });
    render(<Leaderboard />);
    expect(screen.getByText('No scores found')).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    mockUseGameData.mockReturnValue({ nationScores: scores(), nation: { id: 'A' } });
    const { container } = render(<Leaderboard />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
