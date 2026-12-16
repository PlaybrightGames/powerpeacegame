// The board's hit flashes in words (R2-9), for players who cannot see them: a polite, visually
// hidden live region. Accessibility is asserted alongside behaviour (jest-axe).
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { axe } from '../test/axe';
import type { BoardHit } from '../types';
import type { FlashingHit } from './hitFlash';
import { HitAnnouncer } from './HitAnnouncer';

const planets = [{ planet_id: 'p1', name: 'Magister' }];

const flash = (id: number, over: Partial<BoardHit> = {}): FlashingHit => ({
  startedAt: id,
  hit: { id, created_at: '2026-12-16T10:00:00Z', planet_id: 'p1', q: 4, r: -2, cause: 'attack', pieces: [], ...over },
});

describe('HitAnnouncer', () => {
  it('has no accessibility violations, empty or speaking', async () => {
    const { container, rerender } = render(<HitAnnouncer flashing={[]} planets={planets} nationId="A" />);
    expect(await axe(container)).toHaveNoViolations();
    rerender(
      <HitAnnouncer
        flashing={[flash(1, { pieces: [{ kind: 'unit', id: 70, piece_type: 'Tank', nation: 'B', layer: 0, facing: 0, destroyed: true }] })]}
        planets={planets}
        nationId="A"
      />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('is a polite live region, there before anything is said, and hidden from sight', () => {
    const { rerender } = render(<HitAnnouncer flashing={[]} planets={planets} nationId="A" />);
    const region = screen.getByRole('status', { name: 'Hits on the board' });
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveStyle({ position: 'absolute', width: '1px', height: '1px' });
    rerender(<HitAnnouncer flashing={[flash(1)]} planets={planets} nationId="A" />);
    expect(region).toHaveTextContent('A cell on Magister was attacked: nothing was standing there.');
  });

  it('says the newest first, at most three, and skips a blast’s empty touching cells', () => {
    const flashing = [
      flash(1),
      flash(2, { cause: 'blast' }),
      flash(3, { cause: 'missile', pieces: [{ kind: 'facility', id: 30, piece_type: 'Launcher', nation: 'A', layer: 0, facing: 0, destroyed: false }] }),
      flash(4, { cause: 'blast', pieces: [{ kind: 'unit', id: 71, piece_type: 'Tank', nation: 'B', layer: 0, facing: 0, destroyed: true }] }),
      flash(5, { planet_id: null }),
    ];
    render(<HitAnnouncer flashing={flashing} planets={planets} nationId="A" />);
    const lines = screen.getByRole('status').querySelectorAll('p');
    expect([...lines].map((p) => p.textContent)).toEqual([
      'A cell of open space was attacked: nothing was standing there.',
      'A cell on Magister was caught in a missile’s blast: Tank (Nation B) destroyed.',
      'A cell on Magister was struck by a missile: Launcher (yours) hit.',
    ]);
  });
});
