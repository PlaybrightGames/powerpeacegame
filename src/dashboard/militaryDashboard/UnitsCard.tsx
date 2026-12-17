import React, { useId, useMemo, useState } from 'react';
import type { Unit, UnitType } from '../../types';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { unitName, unitNameWithType, unitTypeLabel } from '../../lib/pieceNames';
import { isRiderType, unitState } from '../../lib/militaryState';
import { RenamePieceDialog } from '../RenamePieceDialog';
import { InfoTooltip } from '../InfoTooltip';
import { ActionStatusLine } from './ActionStatusLine';
import type { MenuItem } from './ActionMenu';
import { UnitRow } from './UnitRow';
import { cardStyles as c } from './cardStyles';
import {
  WORKER_TYPE,
  attachedRiders,
  isShippingUnit,
  nearbyBaseNames,
  riderSummary,
  storeBaseChoices,
  storeEach,
  storeMenuLabel,
  type ActionStatus,
  type StoreOutcome,
} from './militaryRoster';

/**
 * The units that are NOT in a base, as two cards on the Military page (founder, 2026-12-16
 * redesign): "Not placed yet" (top of the page) and "On the board" (bottom). Each Military Base gets
 * its own card in between (BaseStorage).
 *
 * No attacking here (R3-8): the ⚔ marks only show what a unit has left; attacks happen on the board.
 * "Store in …" is offered only where it can work (founder, 2026-12-16: a piece on the board gets it
 * only "if they are parked in a cell next to a base"); a unit not placed yet can go into any base.
 * Workers and shipping units are not listed (shipping units live in Economy → Shipments, keyed on the
 * same `is_shipment_enabled` flag that decides what may carry a shipment).
 */
type Group = 'notPlaced' | 'placed';

const COPY: Record<Group, { title: string; hint: string; empty: string }> = {
  notPlaced: {
    title: 'Not placed yet',
    hint: 'Built but not on the board. Store it in any base or place it using the board.',
    empty: '',
  },
  placed: {
    title: 'On the board',
    hint: 'Attack and move from the board. Park a unit next to a base to store it there.',
    empty: 'No units on the board.',
  },
};

type StoreRpc = (unitId: number) => PromiseLike<{ data?: unknown; error?: { message?: string } | null }>;

export function UnitsCard({ group }: { group: Group }) {
  const { units, unitTypes, facilities, hostingCompat, refresh } = useGameData();
  const headingId = useId();
  const [status, setStatus] = useState<ActionStatus | null>(null);
  const [storing, setStoring] = useState<Unit | null>(null);
  const [renaming, setRenaming] = useState<Unit | null>(null);

  const list = useMemo(() => (units ?? []).filter((u) => {
    const state = unitState(u);
    if (group === 'placed' ? state !== 'placed' : state !== 'roster') return false;
    if (u.unit_type === WORKER_TYPE) return false;
    return !isShippingUnit(u, unitTypes ?? []);
  }), [units, unitTypes, group]);

  const typeStats = useMemo(() => {
    const map: Record<string, UnitType> = {};
    (unitTypes ?? []).forEach((t) => { map[t.unit_type] = t; });
    return map;
  }, [unitTypes]);

  // Nothing waiting to be placed: the card is left out rather than shown empty.
  if (group === 'notPlaced' && list.length === 0) return null;
  const copy = COPY[group];

  const menuFor = (u: Unit): MenuItem[] => {
    const items: MenuItem[] = [];
    const store = storeMenuLabel(u, facilities ?? [], unitTypes ?? []);
    if (store) items.push({ key: 'store', label: store, onSelect: () => setStoring(u) });
    items.push({ key: 'rename', label: 'Rename', onSelect: () => setRenaming(u) });
    return items;
  };

  const notesFor = (u: Unit): string[] => {
    const notes: string[] = [];
    const riders = attachedRiders(units ?? [], { kind: 'unit', id: u.global_id });
    if (riders.length > 0) notes.push(`Carrying ${riderSummary(riders)}`);
    const near = nearbyBaseNames(u, facilities ?? []);
    if (near.length > 0) notes.push(`Next to ${near.join(' and ')}`);
    return notes;
  };

  return (
    <section style={c.card} aria-labelledby={headingId}>
      <div style={c.head}>
        <span style={c.titleRow}>
          <h2 id={headingId} style={c.title}>{copy.title}</h2>
          {/* Hidden until asked for, as on the other pages (founder, 2026-12-16). */}
          <InfoTooltip label={`About ${copy.title}`} maxWidth={320}><p style={c.tip}>{copy.hint}</p></InfoTooltip>
        </span>
        <span style={c.count}>{list.length}</span>
      </div>
      <div style={c.status}><ActionStatusLine status={status} onDismiss={() => setStatus(null)} /></div>
      {list.length === 0 ? (
        <p style={c.empty}>{copy.empty}</p>
      ) : (
        <ul style={c.list} aria-labelledby={headingId}>
          {list.map((u) => (
            <UnitRow
              key={u.global_id}
              unit={u}
              stats={typeStats[u.unit_type]}
              rider={isRiderType(hostingCompat ?? [], u.unit_type)}
              notes={notesFor(u)}
              menu={menuFor(u)}
            />
          ))}
        </ul>
      )}

      {storing && (
        <StoreDialog
          unit={storing}
          onClose={() => setStoring(null)}
          onStored={async (message) => {
            setStoring(null);
            setStatus({ tone: 'success', message });
            await refresh();
          }}
        />
      )}

      {renaming && (
        <RenamePieceDialog
          kind="unit"
          id={renaming.global_id}
          customName={renaming.custom_name}
          typeLabel={unitTypeLabel(renaming)}
          onClose={() => setRenaming(null)}
          onSaved={refresh}
        />
      )}
    </section>
  );
}

/**
 * Store one unit in a base, active or dormant (R3-10). A unit on the board goes only into a base
 * it touches; one not placed yet can go into any base (switched-off or unplaced bases are listed,
 * disabled, so the player sees why). The server re-checks all of it, and its refusal is shown
 * word for word, with the window left open.
 */
function StoreDialog({ unit, onClose, onStored }: {
  unit: Unit;
  onClose: () => void;
  onStored: (message: string) => void | Promise<void>;
}) {
  const { facilities } = useGameData();
  const choices = useMemo(() => storeBaseChoices(unit, facilities ?? []), [unit, facilities]);
  const usable = choices.filter((b) => !b.unavailable);
  const [baseId, setBaseId] = useState<string>(usable.length === 1 ? String(usable[0].id) : '');
  const [active, setActive] = useState(false); // dormant by default: the safe one (no upkeep)
  const [problem, setProblem] = useState<StoreOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();

  const store = async () => {
    const base = Number(baseId);
    if (!baseId || !Number.isFinite(base)) return;
    setBusy(true);
    setProblem(null);
    try {
      const call: StoreRpc = (id) => supabase.rpc('store_unit', { p_unit_id: id, p_base_id: base, p_active: active });
      const [outcome] = await storeEach([unit], call);
      if (outcome?.ok) await onStored(outcome.message);
      else if (outcome) setProblem(outcome);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={d.overlay}>
      <div style={d.box} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h3 id={titleId} style={d.title}>Store {unitName(unit)}</h3>
        <p style={d.text}>{unitNameWithType(unit)} goes into the base, off the board.</p>
        {choices.length === 1 && usable.length === 1 ? (
          <p style={d.text}>Base: <strong>{usable[0].label}</strong></p>
        ) : (
          <>
            <label htmlFor={`${titleId}-base`} style={d.label}>Military Base</label>
            <select id={`${titleId}-base`} value={baseId} onChange={(e) => setBaseId(e.target.value)} style={d.input} autoFocus>
              <option value="">{usable.length > 0 ? 'Select a base…' : 'No military bases available'}</option>
              {choices.map((b) => (
                <option key={b.id} value={b.id} disabled={!!b.unavailable}>
                  {b.label}{b.unavailable ? ` (${b.unavailable})` : ''}
                </option>
              ))}
            </select>
          </>
        )}
        <fieldset style={d.fieldset}>
          <legend style={d.label}>Store as</legend>
          <label style={d.radio}>
            <input type="radio" name={`${titleId}-mode`} checked={!active} onChange={() => setActive(false)} />
            Dormant <span style={d.radioHint}>No upkeep. Activate it before placing it.</span>
          </label>
          <label style={d.radio}>
            <input type="radio" name={`${titleId}-mode`} checked={active} onChange={() => setActive(true)} />
            Active <span style={d.radioHint}>Ready to place next to the base.</span>
          </label>
        </fieldset>
        {problem && <div role="alert" style={d.error}>Not stored: {problem.message}</div>}
        <div style={d.actions}>
          <button type="button" onClick={onClose} style={d.cancel}>Cancel</button>
          <button type="button" onClick={() => { void store(); }} disabled={busy || !baseId} style={d.confirm}>
            {busy ? 'Storing…' : active ? 'Store active' : 'Store dormant'}
          </button>
        </div>
      </div>
    </div>
  );
}

const d: Record<string, React.CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 2000 },
  box: { background: '#1e1e1e', color: '#e0e0e0', padding: '22px', borderRadius: '8px', border: '1px solid #444', width: '340px', maxWidth: 'calc(100vw - 32px)', boxSizing: 'border-box' },
  title: { marginTop: 0, fontSize: '1.1rem' },
  text: { fontSize: '0.85rem', color: '#bbb', lineHeight: 1.4 },
  label: { display: 'block', marginTop: '12px', fontSize: '0.75rem', color: '#bbb', textTransform: 'uppercase', letterSpacing: '0.05em' },
  input: { width: '100%', padding: '10px', marginTop: '8px', background: '#121212', border: '1px solid #444', color: '#fff', borderRadius: '4px', boxSizing: 'border-box' },
  fieldset: { border: '1px solid #333', borderRadius: '4px', margin: '12px 0 0', padding: '4px 10px 10px' },
  radio: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginTop: '8px', fontSize: '0.85rem', cursor: 'pointer' },
  radioHint: { flexBasis: '100%', paddingLeft: '22px', fontSize: '0.75rem', color: '#aaa' },
  error: { color: '#ff8a80', fontSize: '0.8rem', marginTop: '12px', background: 'rgba(255,82,82,0.1)', padding: '8px', borderRadius: '4px' },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '20px' },
  cancel: { background: 'transparent', border: 'none', color: '#aaa', cursor: 'pointer' },
  confirm: { background: '#2e7d32', color: '#fff', border: 'none', padding: '8px 18px', borderRadius: '4px', cursor: 'pointer', fontWeight: 600 },
};
