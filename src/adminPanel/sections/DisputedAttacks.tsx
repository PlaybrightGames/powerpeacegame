import { useEffect, useId, useState } from 'react';
import { timeAgo } from '../../lib/adminAdjust';
import { DISPUTES_SHOWN, type AdminPiece, type DisputedAttack } from '../adminApi';
import {
  damageText,
  describeAttacker,
  describeVictim,
  disputeHeadline,
  reasonText,
  victimRef,
  type PieceRef,
} from '../disputes';

/**
 * The attacks a nation has disputed (MILITARY_DESIGN.md §5.2 E3): who attacked whom, with what,
 * what was hit, the damage, and the victim's reason.
 *
 * Founder, Q2 (2026-12-15): the damage has already landed; a dispute only asks the host to look.
 * The host remedies it with the tools that already exist, in the nation's window — so each dispute
 * opens the nation hit (on its pieces, with the piece hit open when it is still on the board) or
 * the attacker (its money and points).
 */
export interface DisputedAttacksProps {
  /** null while the first read is in flight. */
  disputes: readonly DisputedAttack[] | null;
  piecesByNation: ReadonlyMap<string, readonly AdminPiece[]>;
  /** Set when the list could not be read; shown in place of the list. */
  error: string | null;
  /** Open a nation's window — on the piece hit, when there is one to open. */
  onOpenNation: (nationId: string, piece: PieceRef | null) => void;
}

export function DisputedAttacks({ disputes, piecesByNation, error, onOpenNation }: DisputedAttacksProps) {
  const id = useId();
  // "4 min ago" has to keep moving.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const count = disputes?.length ?? 0;
  const countText = disputes === null ? '' : ` · ${count}${count >= DISPUTES_SHOWN ? '+' : ''}`;

  return (
    <section className="ap-panel" aria-labelledby={`${id}-title`}>
      <div className="ap-panel-body">
        <h2 className="ap-section-title" id={`${id}-title`}>
          Disputed attacks{countText}
        </h2>
        <p className="ap-hint">
          The damage has already landed. To put a dispute right, open a nation and change a piece&rsquo;s health, or
          the nation&rsquo;s points or treasury.
        </p>
        {error ? (
          <p className="ap-empty">{error}</p>
        ) : disputes === null ? (
          <p className="ap-empty">Loading disputes…</p>
        ) : disputes.length === 0 ? (
          <p className="ap-empty">No disputed attacks.</p>
        ) : (
          <ul className="ap-disputes">
            {disputes.map((d) => {
              const victim = describeVictim(d, piecesByNation);
              const reason = reasonText(d);
              // The buttons are described by the headline and the damage, so a screen reader hears
              // which attack an "Open Nation B" is for.
              const whoId = `${id}-${d.id}-who`;
              const damageId = `${id}-${d.id}-damage`;
              const { victim_nation: hitNation, aggressor_nation: attacker } = d;
              // Open the piece hit unless it is known to be gone (when its state could not be read, the
              // window reads the nation's pieces itself).
              const hitPiece: PieceRef | null = victim.status === 'gone' ? null : victimRef(d);
              return (
                <li key={d.id} className="ap-item ap-item-alert">
                  <div className="ap-item-head">
                    <span id={whoId}>{disputeHeadline(d)}</span>
                    <span id={damageId}>{damageText(d)}</span>
                  </div>
                  <dl className="ap-facts">
                    <dt>With</dt>
                    <dd>{describeAttacker(d)}</dd>
                    <dt>Hit</dt>
                    <dd>{victim.text}</dd>
                    {reason !== null && (
                      <>
                        <dt>Reason</dt>
                        <dd>{reason}</dd>
                      </>
                    )}
                    <dt>When</dt>
                    <dd>{timeAgo(d.created_at, nowMs)}</dd>
                  </dl>
                  <div className="ap-row ap-row-center">
                    {hitNation && (
                      <button
                        type="button"
                        className="ap-btn"
                        aria-describedby={`${whoId} ${damageId}`}
                        onClick={() => onOpenNation(hitNation, hitPiece)}
                      >
                        Open Nation {hitNation} (hit)
                      </button>
                    )}
                    {attacker && (
                      <button
                        type="button"
                        className="ap-btn"
                        aria-describedby={`${whoId} ${damageId}`}
                        onClick={() => onOpenNation(attacker, null)}
                      >
                        Open Nation {attacker} (attacker)
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
