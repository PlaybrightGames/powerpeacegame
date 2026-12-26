/**
 * placeRequest.ts — "Place on the board" from a dashboard page (founder, 2026-12-25: a clear Place
 * button for the pieces in a Military Base, on the Military page as well as the board).
 *
 * The Military page and the board never see each other: the dashboard swaps between them as tabs, and
 * the board is lazy-loaded. So the page leaves ONE request here — "start placing unit N" — and:
 *   - the dashboard shell, which listens, switches to the Board tab;
 *   - the board, when it mounts (or is already showing), takes the request and starts its ordinary
 *     place-and-confirm flow for that unit, with the cells next to its base glowing.
 * Nothing is written until the player confirms on the board, exactly as when they start from there.
 *
 * Module state, not React state: it must survive the board mounting AFTER the request was made.
 * Only the newest request counts; taking it clears it, so it is acted on once.
 */
type Listener = () => void;

let pending: number | null = null;
const listeners = new Set<Listener>();

/** Ask the board to start placing this unit (and the shell to show the board). */
export function requestPlacement(unitId: number): void {
  pending = unitId;
  for (const l of [...listeners]) l();
}

/** The unit waiting to be placed, without taking it. */
export function peekPlacementRequest(): number | null {
  return pending;
}

/** Take the waiting request: returns it and clears it, so it is acted on once. */
export function takePlacementRequest(): number | null {
  const p = pending;
  pending = null;
  return p;
}

/** Be told whenever a new request arrives. Returns the unsubscribe. */
export function subscribePlacementRequest(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
