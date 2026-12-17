/**
 * shellModel.ts — the app shell's information architecture, as pure data + functions.
 *
 * ── THE SEAM (read this before changing the shell) ──────────────────────────────
 * The shell makes TWO decisions, and they are deliberately kept apart:
 *
 *   1. WHICH PANEL IS SHOWING        → `panelForView(view, mode)`  (consumed by <PanelHost>)
 *   2. WHETHER THE BOARD IS MOUNTED  → `isBoardMounted(view, mode)` (consumed by <BoardLayer>)
 *
 * Today `mode` is `'tabbed'`: the 3D board mounts only while the Board tab is selected, and
 * the active panel fills the page. The founder has said the next step is the **persistent
 * backdrop** model — the board is ALWAYS rendered and the dashboard panels float over it as
 * overlays. That switch is `mode = 'backdrop'`, and these three functions are the only things
 * that have to change behaviour:
 *
 *   - `isBoardMounted` starts returning true for every view (the board is the backdrop);
 *   - `panelForView` keeps returning a panel even while the Board view is selected;
 *   - `panelPresentation` flips from 'inline' to 'overlay', which is what <PanelHost> reads
 *     to decide whether it is a document flow region or a floating card.
 *
 * Because no component anywhere asks `activePanel === 'Board'` or `activePanel === 'Economy'`
 * for itself, moving to the backdrop model is a LAYOUT change in Dashboard.tsx +
 * PanelHost.tsx, not a rewrite of every call site. Keep it that way: if you find yourself
 * writing `view === 'X' && <X/>` outside PanelHost, put it here instead.
 *
 * Nothing in this file imports React, so it is unit-testable on its own.
 */

/**
 * Views that render a dashboard panel, in nav order after the Board.
 *
 * `Standings` is the old World and Nation tabs merged — both were points and leaderboard, read at
 * two different distances. It sits LAST because it is a scoreboard you check, not a thing you
 * operate (founder, 2026-12-03). `Construct` was the Store (renamed by the founder, 2026-12-17).
 */
export const PANEL_VIEWS = ['Economy', 'Military', 'Construct', 'Contracts', 'Standings'] as const;

export type PanelView = (typeof PANEL_VIEWS)[number];

/**
 * The Economy panel's own sub-tabs, in tab order.
 *
 * Here rather than inside the panel because the Operations rail links straight to one of them
 * ("View all shipments"), and a link that names a tab the panel no longer has is a silent
 * misdirection: the rail used to ask only for the Economy VIEW, so the panel opened on its own
 * default — Facilities — and the shipments link landed on the wrong table (founder, 2026-11-29).
 */
export const ECONOMY_SECTIONS = ['Facilities', 'Settlements', 'Shipments', 'Workers'] as const;

export type EconomySection = (typeof ECONOMY_SECTIONS)[number];

/**
 * A request to open a panel AT one of its sub-tabs.
 *
 * An object, and a fresh one per request, so a panel can tell "asked again" from "re-rendered":
 * a plain string would not re-apply when the player opened Shipments, browsed to Facilities, and
 * clicked the same link a second time.
 */
export interface PanelSectionRequest {
  section: string;
}

/** What every panel may be handed. Panels that have no sub-tabs simply ignore it. */
export interface PanelProps {
  sectionRequest?: PanelSectionRequest | null;
}

/**
 * The 3D board, reachable as a tab. It is NOT a panel: it never renders inside the panel
 * host, because in the backdrop model it stops being a "view" at all and becomes the
 * permanent background layer. Keeping it out of PANEL_VIEWS is what makes that possible.
 */
export const BOARD_VIEW = 'Board' as const;

export type ShellView = PanelView | typeof BOARD_VIEW;

/**
 * Every selectable view, in nav order.
 *
 * The Board comes FIRST: it is the game itself, and the thing players reach for most (founder,
 * 2026-12-03). It is still not what the dashboard OPENS on — see DEFAULT_VIEW.
 */
export const SHELL_VIEWS: readonly ShellView[] = [BOARD_VIEW, ...PANEL_VIEWS];

/**
 * The view the dashboard opens on.
 *
 * Economy, not the Board, even though the Board leads the nav: the board is heavy 3D, and making
 * it the landing view would charge every login and every refresh that cost before the player can
 * do anything at all.
 */
export const DEFAULT_VIEW: ShellView = 'Economy';

/**
 * How the shell composes the board and the panels.
 *
 * - `tabbed`   — today. One thing at a time: a panel, or the board.
 * - `backdrop` — the founder's stated next step. The board is always mounted behind
 *                everything and panels float over it.
 */
export type ShellMode = 'tabbed' | 'backdrop';

export const DEFAULT_SHELL_MODE: ShellMode = 'tabbed';

/** Type guard for a value read back from a URL, storage, or a test fixture. */
export function isShellView(value: unknown): value is ShellView {
  return typeof value === 'string' && (SHELL_VIEWS as readonly string[]).includes(value);
}

/**
 * Decision 2: is the 3D board rendered at all?
 *
 * Separate from the panel decision on purpose — in backdrop mode the board is mounted for
 * every view, and this is the one place that has to learn that.
 */
export function isBoardMounted(view: ShellView, mode: ShellMode = DEFAULT_SHELL_MODE): boolean {
  return mode === 'backdrop' ? true : view === BOARD_VIEW;
}

/**
 * Decision 1: which panel is showing, if any.
 *
 * Returns `null` when nothing but the board should be on screen. In backdrop mode the Board
 * view still shows no panel (it is the "just the board, please" view), but every other view
 * keeps its panel floating above the board.
 */
export function panelForView(
  view: ShellView,
  _mode: ShellMode = DEFAULT_SHELL_MODE,
): PanelView | null {
  return view === BOARD_VIEW ? null : view;
}

/**
 * How the panel host should present itself: part of the document flow, or floating over the
 * board. Flipping `mode` to 'backdrop' is what turns the dashboard into overlays.
 */
export function panelPresentation(mode: ShellMode = DEFAULT_SHELL_MODE): 'inline' | 'overlay' {
  return mode === 'backdrop' ? 'overlay' : 'inline';
}

/**
 * How the board is being shown.
 *
 * - `tab`        — inside the dashboard, under the nav, with the chrome on top.
 * - `fullscreen` — the standalone TV / projector URL (`/board`): no dashboard chrome.
 *
 * Both mount the same <Board/>; only the surrounding chrome differs. The board must never
 * need to know which one it is in — that is why this lives in the shell, not in the board.
 */
export type BoardPresentation = 'tab' | 'fullscreen';
