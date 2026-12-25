/**
 * Viewer-side display settings for the `/board` view.
 *
 * These are personal, per-device preferences (how the board *looks* to this
 * viewer) — not game state — so they live in `localStorage`, never the DB. Kept
 * pure/serialisable here so the persistence logic is unit-testable and the
 * `SettingsMenu` component stays presentational.
 */

export interface BoardSettings {
  /** Camera auto-orbit speed; 0 = stopped. */
  spinSpeed: number;
  /** Starfield + space backdrop (true) vs a plain black background (false). */
  showStars: boolean;
  /** Show the corner interval-clock instrument (viewers can hide it to keep the
   *  board undistracting). */
  showClock: boolean;
  /** Show the ticking tick-gauge ring around the clock. When off, the numeric
   *  time stays but the animated ring is dropped (a sub-option of the clock). */
  showGauge: boolean;
  /**
   * Collapse the placement bar to a single button, so it stops covering the board. The board
   * always OPENS collapsed (founder, 2026-12-24: open by default was "pretty annoying"); this
   * only remembers what the player did since.
   */
  placementCollapsed: boolean;
  /**
   * The HOST's own controls on the board (founder, 2026-12-17): off shows the host what a nation
   * sees. Only the host is offered the switch, and it means nothing for a player
   * (`hostControlsOn`).
   */
  adminControls: boolean;
  /**
   * Draw the nations' borders — the land the host painted for each nation, in its colour
   * (founder, 2026-12-17). Off by default; every player can turn it on.
   */
  showBorders: boolean;
}

const STORAGE_KEY = 'board.settings';
/** Legacy key from the first spin-only control; migrated on first load. */
const LEGACY_SPIN_KEY = 'board.spinSpeed';
/**
 * Saved settings carry this so a spin speed saved under the OLD default (spinning at 0.2, before
 * 2026-12-24) is not read back as a choice: the camera now starts still, once, for everyone.
 * A speed saved from now on is the viewer's own and sticks.
 */
const SPIN_SETTINGS_VERSION = 2;

/** Max auto-orbit speed the UI allows (matches the SettingsMenu slider max). */
export const MAX_SPIN_SPEED = 0.8;

export const DEFAULT_BOARD_SETTINGS: BoardSettings = {
  // Still by default (founder, 2026-12-24). Viewers can turn it on in Settings.
  spinSpeed: 0,
  showStars: true,
  showClock: true,
  showGauge: true,
  // Collapsed whenever the board opens (founder, 2026-12-24). Choosing a piece to place from a
  // card opens it again (`placeStoredUnit`), and its toggle is always on screen.
  placementCollapsed: true,
  adminControls: true,
  showBorders: false,
};

/** Clamp a spin speed into the allowed range (guards bad stored/typed input). */
export function clampSpinSpeed(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_SPIN_SPEED, Math.max(0, value));
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Load settings, merging any saved values over the defaults. When nothing has
 * been saved yet, the camera defaults to *stopped* if the viewer's system asks
 * for reduced motion (accessibility). Tolerant of missing/corrupt storage.
 */
export function loadBoardSettings(): BoardSettings {
  const base: BoardSettings = { ...DEFAULT_BOARD_SETTINGS };
  if (prefersReducedMotion()) base.spinSpeed = 0;

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<BoardSettings> & { spinVersion?: number };
      return {
        spinSpeed:
          typeof saved.spinSpeed === 'number' && saved.spinVersion === SPIN_SETTINGS_VERSION
            ? clampSpinSpeed(saved.spinSpeed)
            : base.spinSpeed,
        showStars: typeof saved.showStars === 'boolean' ? saved.showStars : base.showStars,
        showClock: typeof saved.showClock === 'boolean' ? saved.showClock : base.showClock,
        showGauge: typeof saved.showGauge === 'boolean' ? saved.showGauge : base.showGauge,
        // Never read back: the board always opens with the panel collapsed.
        placementCollapsed: base.placementCollapsed,
        adminControls: typeof saved.adminControls === 'boolean' ? saved.adminControls : base.adminControls,
        showBorders: typeof saved.showBorders === 'boolean' ? saved.showBorders : base.showBorders,
      };
    }
    // Migrate the old spin-only key so an earlier "Off" choice carries over.
    const legacy = localStorage.getItem(LEGACY_SPIN_KEY);
    if (legacy !== null) base.spinSpeed = clampSpinSpeed(Number(legacy));
  } catch {
    /* localStorage unavailable / unparseable — fall back to base. */
  }
  return base;
}

/** Persist settings. Silently no-ops if storage is unavailable. */
export function saveBoardSettings(settings: BoardSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...settings, spinVersion: SPIN_SETTINGS_VERSION }));
  } catch {
    /* ignore */
  }
}
