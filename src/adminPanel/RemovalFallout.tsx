import { useEffect, useState } from 'react';
import { removalFallout, type AdminPiece, type FalloutRow, type Result } from './adminApi';
import { falloutHeading, falloutLines } from './falloutText';

/**
 * Under a removal's confirmation: everything else the removal deletes (founder, 2026-12-26 —
 * removing a Military Base took its radar and two stored Cruise Missiles, and the panel never said).
 * Asked of the server each time a piece is picked, so it is never a stale list.
 */
export function RemovalFallout({ piece }: { piece: Pick<AdminPiece, 'kind' | 'global_id'> }) {
  const { kind, global_id } = piece;
  const key = `${kind}:${global_id}`;
  // Stored with the piece it is for, so picking another piece never shows the last one's list.
  const [answer, setAnswer] = useState<{ key: string; result: Result<FalloutRow[]> } | null>(null);

  useEffect(() => {
    let current = true;
    void removalFallout({ kind, global_id }).then((result) => {
      if (current) setAnswer({ key: `${kind}:${global_id}`, result });
    });
    return () => {
      current = false;
    };
  }, [kind, global_id]);

  const result = answer?.key === key ? answer.result : null;
  let body;
  if (result === null) {
    body = <p className="ap-hint">Checking what else goes with it…</p>;
  } else if (!result.ok) {
    body = (
      <p className="ap-preview-bad">
        {result.error} Removing it also deletes anything stored in it, attached to it or carried aboard it.
      </p>
    );
  } else if (result.value.length === 0) {
    body = <p className="ap-hint">Nothing else goes with it.</p>;
  } else {
    const lines = falloutLines(result.value);
    body = (
      <>
        <p className="ap-fallout-head">{falloutHeading(result.value)}</p>
        <ul className="ap-fallout-list">
          {lines.map((line, i) => (
            <li key={`${result.value[i].relation}:${result.value[i].global_id}`}>{line}</li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <div className="ap-fallout" role="status" aria-live="polite">
      {body}
    </div>
  );
}
