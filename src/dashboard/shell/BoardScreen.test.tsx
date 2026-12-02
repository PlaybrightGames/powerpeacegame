// The fullscreen TV/projector board at /board.
//
// The real board pulls in three.js / react-three-fiber and cannot render in jsdom, so it is
// stubbed here — what is under test is the SHELL around it: that the standalone screen still
// has a sane document structure, and that it mounts the one shared board component rather
// than a fork of it.
import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';

vi.mock('../../board/Board', () => ({ default: () => <div data-testid="board">board</div> }));

import BoardScreen from './BoardScreen';

/** BoardLayer lazy()-loads the board, so let the dynamic import settle. */
async function renderScreen() {
  const result = render(<BoardScreen />);
  await act(async () => {});
  return result;
}

describe('BoardScreen (fullscreen board route)', () => {
  it('mounts the shared board component', async () => {
    await renderScreen();
    expect(screen.getByTestId('board')).toBeInTheDocument();
  });

  it('is a main landmark with a page heading, even though the heading is not painted', async () => {
    // The TV audience does not need a title bar; a screen-reader user still needs to know
    // what this page is.
    await renderScreen();
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /game board/i })).toBeInTheDocument();
  });

  it('carries no dashboard chrome — this is the shared screen, not a player view', async () => {
    await renderScreen();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = await renderScreen();
    expect(await axe(container)).toHaveNoViolations();
  });
});
