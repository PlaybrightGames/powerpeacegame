/**
 * IncomingMissilesLive — the Incoming missiles panel kept current on its own clock.
 *
 * The countdowns move every second, and so do the distances a Shoot down is judged by (the missile
 * flies, the planets turn). Re-reading them here, on this panel's own tick, keeps the rest of the
 * board from re-rendering every second for as long as any missile is in the air — which, every
 * nation seeing every missile (rule 12), would be on every screen.
 *
 * Takes the strikes as a prop: the board, which declares `useLiveBoard()`, is what reads them.
 */
import { useMemo } from 'react';
import type { MissileStrike } from '../types';
import type { PlacementStatus } from './placementModel';
import { incomingView, interceptPairs, type CombatContext } from './combatBoard';
import { IncomingMissilesPanel } from './IncomingMissilesPanel';
import { useGameTick } from './useGameTick';

export interface IncomingMissilesLiveProps {
  /** The provider's flying `missile_strikes` rows, every nation's. */
  strikes: readonly MissileStrike[];
  /** Everything the combat rules read, but the time — this panel keeps its own. */
  ctx: Omit<CombatContext, 'now'>;
  /** The game clock: frozen while paused, so a paused countdown holds. */
  gameNow: () => number;
  /** The host's interval length, for the minutes-and-seconds countdown. */
  intervalMs: number;
  onShootDown: (strikeId: number, missileId: number) => void;
  statusByStrike: Readonly<Record<number, PlacementStatus>>;
  /** Fire both of a host's Cruise Missiles at once, for one attack (R2-3). */
  onFirePair: (hostKey: string, shots: { missileId: number; strikeId: number }[]) => void;
  statusByPair: Readonly<Record<string, PlacementStatus>>;
  busyKey: string | null;
  paused?: boolean;
  pausedNotice?: string;
}

export function IncomingMissilesLive({
  strikes,
  ctx,
  gameNow,
  intervalMs,
  onShootDown,
  statusByStrike,
  onFirePair,
  statusByPair,
  busyKey,
  paused,
  pausedNotice,
}: IncomingMissilesLiveProps) {
  // Only another nation's strike can be incoming: no tick at all while none is in the air.
  const anyRival = strikes.some((s) => s.kind === 'strike' && s.nation_id !== ctx.nationId);
  const now = useGameTick(gameNow, anyRival);
  const incoming = useMemo(
    () => (anyRival ? incomingView(strikes, { ...ctx, now }, intervalMs) : []),
    [anyRival, strikes, ctx, now, intervalMs],
  );
  const pairs = useMemo(() => interceptPairs(incoming), [incoming]);
  return (
    <IncomingMissilesPanel
      incoming={incoming}
      onShootDown={onShootDown}
      statusByStrike={statusByStrike}
      pairs={pairs}
      onFirePair={onFirePair}
      statusByPair={statusByPair}
      busyKey={busyKey}
      paused={paused}
      pausedNotice={pausedNotice}
    />
  );
}
