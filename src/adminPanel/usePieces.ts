import { useCallback, useEffect, useState } from 'react';
import { listPieces, type AdminPiece, type AdminPieceKind } from './adminApi';
import type { AdminStatus } from './adminUi';

/**
 * One nation's pieces, read when needed and re-read after a change. Stored WITH the nation they
 * belong to, so switching nation never shows the previous nation's list as this one's.
 */
export function usePieces(nationId: string | null, enabled: boolean, report: (s: AdminStatus) => void) {
  const [loaded, setLoaded] = useState<{ nation: string; pieces: AdminPiece[] } | null>(null);

  const apply = useCallback(
    (forNation: string, result: Awaited<ReturnType<typeof listPieces>>) => {
      setLoaded({ nation: forNation, pieces: result.ok ? result.value ?? [] : [] });
      if (!result.ok) report({ tone: 'error', message: result.error });
    },
    [report],
  );

  useEffect(() => {
    if (!enabled || !nationId) return;
    let current = true;
    void listPieces(nationId).then((result) => {
      if (current) apply(nationId, result);
    });
    return () => {
      current = false;
    };
  }, [enabled, nationId, apply]);

  const reload = useCallback(async () => {
    if (nationId) apply(nationId, await listPieces(nationId));
  }, [nationId, apply]);

  const pieces = loaded && loaded.nation === nationId ? loaded.pieces : null;
  return { pieces, reload };
}

/** One piece's key in a list — from a listed piece, or a reference to one (a disputed attack's). */
export const pieceKey = (p: { kind: AdminPieceKind; global_id: number }) => `${p.kind}:${p.global_id}`;
