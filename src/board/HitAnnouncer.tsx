/**
 * HitAnnouncer — the board's hit flashes in words, for players who cannot see them.
 *
 * Each hit the board is flashing red (`hitFlash.ts`, R2-9) is one sentence in a polite live region
 * — where it was, how, and what happened to each piece ("A cell on Acra was struck by a missile:
 * Tank (Nation B) destroyed.") — never the cell's coordinates (founder). Visually hidden: sighted
 * players have the flash itself. The sentence leaves when the flash ends, so the region holds only
 * what is happening now.
 */
import type { CSSProperties } from 'react';
import type { Planet } from '../types';
import { hitSentence, type FlashingHit } from './hitFlash';

/** Visually hidden, still read aloud (this codebase has no .sr-only utility). */
const VISUALLY_HIDDEN: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

/** At most this many sentences at once: an ICBM salvo marks a dozen cells, which is noise read aloud. */
const MOST = 3;

export interface HitAnnouncerProps {
  flashing: readonly FlashingHit[];
  planets: readonly Pick<Planet, 'planet_id' | 'name'>[];
  nationId: string | null;
}

export function HitAnnouncer({ flashing, planets, nationId }: HitAnnouncerProps) {
  // The newest first; a blast's empty touching cells say nothing worth hearing over the ones hit.
  const worth = [...flashing]
    .reverse()
    .filter((f) => f.hit.cause !== 'blast' || (Array.isArray(f.hit.pieces) && f.hit.pieces.length > 0))
    .slice(0, MOST);
  return (
    <div role="status" aria-live="polite" aria-label="Hits on the board" style={VISUALLY_HIDDEN}>
      {worth.map((f) => (
        <p key={f.hit.id}>{hitSentence(f.hit, { planets, nationId })}</p>
      ))}
    </div>
  );
}
