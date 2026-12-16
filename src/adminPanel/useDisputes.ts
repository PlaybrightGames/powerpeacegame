import { useCallback, useEffect, useState } from 'react';
import { fetchDisputedAttacks, listPieces, type AdminPiece, type DisputedAttack } from './adminApi';
import { victimNationsToLookUp } from './disputes';

/** The disputes, and the pieces of each nation hit (to say how the piece hit stands now). */
export interface DisputesView {
  disputes: DisputedAttack[];
  /** A nation missing here could not be read; its pieces show as "could not be read", never "gone". */
  piecesByNation: ReadonlyMap<string, AdminPiece[]>;
}

async function loadDisputes(): Promise<{ ok: true; value: DisputesView } | { ok: false; error: string }> {
  const result = await fetchDisputedAttacks();
  if (!result.ok) return result;
  const disputes = result.value ?? [];
  const nations = victimNationsToLookUp(disputes);
  const lists = await Promise.all(nations.map((n) => listPieces(n)));
  const piecesByNation = new Map<string, AdminPiece[]>();
  nations.forEach((n, i) => {
    const list = lists[i];
    if (list.ok) piecesByNation.set(n, list.value ?? []);
  });
  return { ok: true, value: { disputes, piecesByNation } };
}

/**
 * The host's disputed attacks, read:
 *   • once the page knows the reader is the host;
 *   • again whenever a new host alert arrives — `dispute_attack` alerts the host as it flags the
 *     attack (MILITARY_DESIGN.md §5.1 B4), and the alerts are already live on this page, so this
 *     costs no subscription of its own (free tier);
 *   • and after each change the host makes (`reload`), so a piece's health reads as fixed.
 *
 * `alertKey` is any string that changes when a host alert arrives. A failed read is shown where the
 * list goes, not in the status line: it is not something the host just did.
 */
export function useDisputes(enabled: boolean, alertKey: string) {
  const [view, setView] = useState<DisputesView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((result: Awaited<ReturnType<typeof loadDisputes>>) => {
    if (result.ok) {
      setView(result.value);
      setError(null);
    } else setError(result.error);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void loadDisputes().then((r) => {
      if (current) apply(r);
    });
    return () => {
      current = false;
    };
  }, [enabled, alertKey, apply]);

  const reload = useCallback(async () => {
    if (enabled) apply(await loadDisputes());
  }, [enabled, apply]);

  return { view, error, reload };
}
