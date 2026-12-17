// The shell's information architecture, pinned as pure logic.
//
// The point of these tests is the SEAM: the panel decision and the board-mounting decision
// must stay independent, so that the founder's persistent-backdrop model (board always
// rendered, panels floating over it) is reachable by flipping one mode value rather than by
// rewriting call sites. The `'backdrop'` cases below are not speculative extras — they are
// the proof that the seam holds, and they must keep passing before anyone switches modes.
import { describe, it, expect } from 'vitest';
import {
  BOARD_VIEW,
  DEFAULT_SHELL_MODE,
  DEFAULT_VIEW,
  PANEL_VIEWS,
  SHELL_VIEWS,
  isBoardMounted,
  isShellView,
  panelForView,
  panelPresentation,
} from './shellModel';

describe('shell views', () => {
  it('keeps every dashboard tab, in nav order', () => {
    // Regression guard: these tabs shipped and playtested. Nothing may quietly drop or rename
    // one. World and Nation merged into Standings on 2026-12-03, and the Store became Construct
    // on 2026-12-17 — both the founder's decisions.
    expect([...PANEL_VIEWS]).toEqual(['Economy', 'Military', 'Construct', 'Contracts', 'Standings']);
  });

  it('merged World and Nation into one scoreboard tab', () => {
    // Two tabs showing the same subject at two distances made comparing your score to the
    // leaderboard a tab change.
    expect([...PANEL_VIEWS]).not.toContain('World');
    expect([...PANEL_VIEWS]).not.toContain('Nation');
  });

  it('puts the board first and the scoreboard last', () => {
    // The board is the game; Standings is something you check.
    expect(SHELL_VIEWS[0]).toBe(BOARD_VIEW);
    expect(SHELL_VIEWS[SHELL_VIEWS.length - 1]).toBe('Standings');
  });

  it('offers the board as a tab alongside the panels', () => {
    expect(SHELL_VIEWS).toContain(BOARD_VIEW);
    expect(SHELL_VIEWS).toHaveLength(PANEL_VIEWS.length + 1);
  });

  it('does not treat the board as a panel', () => {
    // If the board were in PANEL_VIEWS, PanelHost would have to render it, and the backdrop
    // model would then need the board to be in two places at once.
    expect([...PANEL_VIEWS]).not.toContain(BOARD_VIEW);
  });

  it('opens on Economy in tabbed mode', () => {
    expect(DEFAULT_VIEW).toBe('Economy');
    expect(DEFAULT_SHELL_MODE).toBe('tabbed');
  });

  it('recognises only real views', () => {
    expect(isShellView('Economy')).toBe(true);
    expect(isShellView('Board')).toBe(true);
    expect(isShellView('Construct')).toBe(true);
    expect(isShellView('Store')).toBe(false); // renamed Construct, 2026-12-17
    expect(isShellView(undefined)).toBe(false);
    expect(isShellView(3)).toBe(false);
  });
});

describe('isBoardMounted (the board-mounting decision)', () => {
  it('mounts the board only on the board view in tabbed mode', () => {
    expect(isBoardMounted(BOARD_VIEW, 'tabbed')).toBe(true);
    for (const view of PANEL_VIEWS) {
      expect(isBoardMounted(view, 'tabbed')).toBe(false);
    }
  });

  it('mounts the board on EVERY view in backdrop mode', () => {
    for (const view of SHELL_VIEWS) {
      expect(isBoardMounted(view, 'backdrop')).toBe(true);
    }
  });

  it('defaults to the current shell mode', () => {
    expect(isBoardMounted('Economy')).toBe(isBoardMounted('Economy', DEFAULT_SHELL_MODE));
  });
});

describe('panelForView (the panel decision)', () => {
  it('maps each panel view to itself', () => {
    for (const view of PANEL_VIEWS) {
      expect(panelForView(view, 'tabbed')).toBe(view);
    }
  });

  it('shows no panel on the board view', () => {
    expect(panelForView(BOARD_VIEW, 'tabbed')).toBeNull();
    expect(panelForView(BOARD_VIEW, 'backdrop')).toBeNull();
  });

  it('is unaffected by the board being mounted — that is the seam', () => {
    // Same answer in both modes: which panel shows never depends on whether the board is
    // rendered. Break this and backdrop mode becomes a rewrite instead of a layout change.
    for (const view of SHELL_VIEWS) {
      expect(panelForView(view, 'backdrop')).toEqual(panelForView(view, 'tabbed'));
    }
  });
});

describe('panelPresentation', () => {
  it('lays panels out inline today', () => {
    expect(panelPresentation('tabbed')).toBe('inline');
  });

  it('floats panels over the board in backdrop mode', () => {
    expect(panelPresentation('backdrop')).toBe('overlay');
  });
});
