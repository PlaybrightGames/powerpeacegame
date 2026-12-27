import { useSyncExternalStore } from 'react';

/**
 * Whether THIS device plays the interval chime. On by default (founder, 2026-12-27); a person's mute
 * is kept in localStorage, so it holds across pages and visits. One store, so the mute button and the
 * chime always agree, on every page, at once.
 */
export const CHIME_STORAGE_KEY = 'pnp.intervalChime';

const listeners = new Set<() => void>();

export function chimeEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(CHIME_STORAGE_KEY) !== 'off';
  } catch {
    return true; // storage blocked (private mode): fall back to the default
  }
}

export function setChimeEnabled(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(CHIME_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the choice lasts until the page closes, which is the best on offer.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab of the game changing it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === CHIME_STORAGE_KEY) listener();
  };
  globalThis.addEventListener?.('storage', onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.('storage', onStorage);
  };
}

export function useChimeEnabled(): boolean {
  return useSyncExternalStore(subscribe, chimeEnabled, () => true);
}
