import { describe, it, expect, beforeEach } from 'vitest';
import {
  loadBoardSettings,
  saveBoardSettings,
  clampSpinSpeed,
  DEFAULT_BOARD_SETTINGS,
  MAX_SPIN_SPEED,
} from './boardSettings';

describe('clampSpinSpeed', () => {
  it('clamps into [0, MAX_SPIN_SPEED]', () => {
    expect(clampSpinSpeed(-1)).toBe(0);
    expect(clampSpinSpeed(0.3)).toBe(0.3);
    expect(clampSpinSpeed(99)).toBe(MAX_SPIN_SPEED);
  });

  it('treats non-finite input as stopped', () => {
    expect(clampSpinSpeed(NaN)).toBe(0);
    expect(clampSpinSpeed(Infinity)).toBe(0);
    expect(clampSpinSpeed(-Infinity)).toBe(0);
  });
});

describe('load/save board settings', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns defaults when nothing is stored (no reduced-motion in jsdom)', () => {
    expect(loadBoardSettings()).toEqual(DEFAULT_BOARD_SETTINGS);
  });

  it('round-trips saved settings', () => {
    const custom = {
      spinSpeed: 0.4,
      showStars: false,
      showClock: false,
      showGauge: false,
      placementCollapsed: true,
      adminControls: false,
      showBorders: true,
    };
    saveBoardSettings(custom);
    expect(loadBoardSettings()).toEqual(custom);
  });

  it('starts with the camera still (founder, 2026-12-24)', () => {
    expect(DEFAULT_BOARD_SETTINGS.spinSpeed).toBe(0);
    expect(loadBoardSettings().spinSpeed).toBe(0);
  });

  it('does not read back a spin speed saved before the camera started still', () => {
    // What every device that ever changed a setting holds: the whole object, spinning at 0.2.
    localStorage.setItem('board.settings', JSON.stringify({ spinSpeed: 0.2, showStars: false }));
    const s = loadBoardSettings();
    expect(s.spinSpeed).toBe(0);
    expect(s.showStars).toBe(false); // everything else still carries over
  });

  it('keeps a spin speed the viewer chose from now on', () => {
    saveBoardSettings({ ...DEFAULT_BOARD_SETTINGS, spinSpeed: 0.8 });
    expect(loadBoardSettings().spinSpeed).toBe(0.8);
  });

  it('always opens with the placement panel collapsed (founder, 2026-12-24)', () => {
    expect(loadBoardSettings().placementCollapsed).toBe(true);
    saveBoardSettings({ ...DEFAULT_BOARD_SETTINGS, placementCollapsed: false });
    expect(loadBoardSettings().placementCollapsed).toBe(true);
  });

  it('keeps the host controls on unless switched off (founder, 2026-12-17)', () => {
    expect(loadBoardSettings().adminControls).toBe(true);
    localStorage.setItem('board.settings', JSON.stringify({ adminControls: 'yes' }));
    expect(loadBoardSettings().adminControls).toBe(true);
    localStorage.setItem('board.settings', JSON.stringify({ adminControls: false }));
    expect(loadBoardSettings().adminControls).toBe(false);
  });

  it('hides the nation borders until a player turns them on (founder, 2026-12-17)', () => {
    expect(loadBoardSettings().showBorders).toBe(false);
    localStorage.setItem('board.settings', JSON.stringify({ showBorders: true }));
    expect(loadBoardSettings().showBorders).toBe(true);
  });

  it('merges partial saved values over defaults', () => {
    localStorage.setItem('board.settings', JSON.stringify({ showStars: false }));
    const s = loadBoardSettings();
    expect(s.showStars).toBe(false);
    expect(s.spinSpeed).toBe(DEFAULT_BOARD_SETTINGS.spinSpeed);
    expect(s.showClock).toBe(DEFAULT_BOARD_SETTINGS.showClock);
  });

  it('clamps an out-of-range stored spinSpeed', () => {
    localStorage.setItem('board.settings', JSON.stringify({ spinSpeed: 5, spinVersion: 2 }));
    expect(loadBoardSettings().spinSpeed).toBe(MAX_SPIN_SPEED);
  });

  it('migrates the legacy board.spinSpeed key', () => {
    localStorage.setItem('board.spinSpeed', '0');
    expect(loadBoardSettings().spinSpeed).toBe(0);
  });

  it('survives corrupt JSON by falling back to defaults', () => {
    localStorage.setItem('board.settings', '{not json');
    expect(loadBoardSettings()).toEqual(DEFAULT_BOARD_SETTINGS);
  });
});
