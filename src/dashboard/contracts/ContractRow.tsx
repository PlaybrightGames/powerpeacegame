import ContractCard from './ContractCard';
import type { ClauseRow } from '../../lib/contractClauses';
import {
  counterparty, paymentTimeline, intervalsLeft, overdueToMe, rateSummary, canCloseAsFulfilled,
  type DueState,
} from '../../lib/contractView';
import type { Contract, ContractDue } from '../../types';

/**
 * ContractRow — one line per active contract, opening into the full card.
 *
 * Active is a LIST first and a detail second: a nation with eight deals needs to see which one is in
 * trouble before reading any of them. The row carries only what you scan for — who, the rate, how
 * long is left, and whether something is wrong — and the card underneath carries everything else.
 *
 * The miniature payment strip is aria-hidden on purpose. It is a glance-level copy of the same data
 * the expanded card exposes properly, one cell per interval with a label; reading 30 unlabelled cells
 * twice would be worse for a screen reader than not reading them at all. The row's STATE WORD is what
 * carries the same meaning in text.
 */

const MINI: Record<DueState, string> = {
  paid: '#1e6b4f', waived: '#4a5568', overdue: '#a33a2d', due: '#8a6d1f', future: '#2d3340',
};

interface Props {
  contract: Contract;
  clauses: ClauseRow[];
  dues: ContractDue[];
  nationId: string | null;
  nowInterval: number;
  expanded: boolean;
  onToggle: () => void;
  onChanged: () => void;
  onGoToPayments?: () => void;
}

export default function ContractRow({ contract, clauses, dues, nationId, nowInterval, expanded, onToggle, onChanged, onGoToPayments }: Props) {
  const other = counterparty(contract, nationId);
  const cells = paymentTimeline(dues, contract.start_interval, contract.end_interval, nowInterval);
  const left = intervalsLeft(contract, nowInterval);
  const owedToMe = overdueToMe(dues, contract.id, nationId);
  const rate = rateSummary(clauses);
  const breached = contract.breached_at != null;
  const ending = contract.end_requested_by != null;

  // "on track" is for a deal still running. One that has been honoured in full — everything
  // handed over, everything paid, nothing recurring, no term left — is finished, and saying
  // "on track" about it reads as though something is still due.
  const finished = canCloseAsFulfilled(contract, clauses, dues);
  const state = breached ? 'in breach'
    : owedToMe.length > 0 ? 'overdue'
    : ending ? 'cancellation proposed'
    : finished ? 'fulfilled'
    : 'on track';
  const spine = breached || owedToMe.length > 0 ? '#a33a2d' : ending ? '#8a6d1f' : '#1e6b4f';
  const alarming = breached || owedToMe.length > 0;

  const detailId = `contract-detail-${contract.id}`;
  const meta = [other, rate, left != null ? `${left} left` : null].filter(Boolean).join(' · ');

  return (
    <li style={{ borderBottom: '1px solid #242424', background: alarming ? '#1d1a19' : undefined }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={detailId}
        style={{
          display: 'flex', alignItems: 'center', gap: '0.65rem', width: '100%',
          background: 'none', border: 'none', color: 'inherit', textAlign: 'left',
          padding: '0.6rem 0.15rem', cursor: 'pointer', font: 'inherit',
        }}
      >
        <span aria-hidden="true" style={{ width: 3, alignSelf: 'stretch', minHeight: 30, background: spine, flex: 'none' }} />
        <span style={{ flex: '1 1 180px', minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: '0.85rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {contract.title || `Contract #${contract.id}`} <span className="sub-text">#{contract.id}</span>
          </span>
          <span className="sub-text" style={{ display: 'block', fontSize: '0.75rem', marginTop: 1 }}>{meta}</span>
        </span>
        {cells.length > 0 && (
          <span aria-hidden="true" style={{ display: 'flex', gap: 1, flex: 'none' }}>
            {cells.map((c) => (
              <span key={c.interval} style={{ width: 5, height: 18, background: MINI[c.state] }} />
            ))}
          </span>
        )}
        <span style={{ flex: 'none', fontSize: '0.75rem', color: alarming ? '#e7a07a' : '#8a8a8a' }}>{state}</span>
        <span aria-hidden="true" style={{ flex: 'none', fontSize: '0.7rem', color: '#6e6e6e' }}>{expanded ? '▲' : '▼'}</span>
      </button>

      <div id={detailId} hidden={!expanded}>
        {expanded && (
          <ContractCard
            contract={contract}
            clauses={clauses}
            dues={dues}
            nationId={nationId}
            nowInterval={nowInterval}
            onChanged={onChanged}
            onGoToPayments={onGoToPayments}
          />
        )}
      </div>
    </li>
  );
}
