import { describe, it, expect, beforeEach } from 'vitest';
import { clearCameraPose, loadCameraPose, saveCameraPose, validPose } from './cameraPose';

const pose = { position: [10, 20, 30] as [number, number, number], target: [0, 0, 0] as [number, number, number] };

describe('cameraPose', () => {
  beforeEach(() => clearCameraPose());

  it('remembers the view the board was left on, and gives it back', () => {
    expect(loadCameraPose()).toBeNull();
    saveCameraPose(pose);
    expect(loadCameraPose()).toEqual(pose);
  });

  it('lasts for the PAGE and no longer — a reload opens on the overview again', () => {
    // It used to live in localStorage, which turned one close-up into the view the board opened on
    // for ever: "it is very difficult to see all the planets at once" (founder, 2026-12-02). A tab
    // switch keeps the module loaded, which is all the original request needed.
    saveCameraPose(pose);
    expect(loadCameraPose()).toEqual(pose);
    expect(localStorage.getItem('board.cameraPose')).toBeNull();
  });

  it('needs no storage at all, so it cannot throw where storage is blocked', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('blocked'); },
    });
    try {
      saveCameraPose(pose);
      expect(loadCameraPose()).toEqual(pose);
    } finally {
      if (real) Object.defineProperty(globalThis, 'localStorage', real);
    }
  });

  it('refuses a pose that is not two real points', () => {
    expect(validPose(null)).toBeNull();
    expect(validPose({ position: [1, 2], target: [0, 0, 0] })).toBeNull();
    expect(validPose({ position: [1, 2, NaN], target: [0, 0, 0] })).toBeNull();
    expect(validPose({ position: [0, 0, 0], target: [0, 0, 0] })).toBeNull(); // camera on its target
  });

  it('refuses a view parked beyond the board, so it never opens on empty space', () => {
    expect(validPose({ position: [0, 5000, 0], target: [0, 0, 0] })).toBeNull();
    expect(validPose({ position: [0, 300, 0], target: [0, 0, 0] })).toEqual({ position: [0, 300, 0], target: [0, 0, 0] });
  });

  it('is forgotten on Reset view, so the board frames itself again', () => {
    saveCameraPose(pose);
    clearCameraPose();
    expect(loadCameraPose()).toBeNull();
  });
});
