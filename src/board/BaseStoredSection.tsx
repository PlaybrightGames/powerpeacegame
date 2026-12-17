import React, { useId, useMemo, useState } from 'react';
import type { Unit } from '../types';
import { useGameData } from '../GameContext';
import { supabase } from '../supabaseClient';
import { unitName } from '../lib/pieceNames';
import { unitState } from '../lib/militaryState';
import { canGroup, combinePartners, groupSizeOf } from '../lib/unitGroups';
import { GroupDialog } from '../dashboard/militaryDashboard/GroupDialog';
import { ActionStatusLine } from '../dashboard/militaryDashboard/ActionStatusLine';
import {
  actionStatus,
  attachedRiders,
  riderSummary,
  storedInBase,
  type ActionStatus,
} from '../dashboard/militaryDashboard/militaryRoster';

export interface BaseStoredSectionProps {
  /** The clicked Military Base (`facilities.global_id`). Must be the signed-in nation's own. */
  baseId: number;
  /** A paused game offers nothing to do: the list still shows, the buttons do not. */
  paused: boolean;
  /** The resources the base holds, listed after its pieces. */
  resources: readonly { resource: string; amount: number }[];
  /** True when this activated unit is in the board's "Piece to place" list right now. */
  canPlace: (unitId: number) => boolean;
  /** Start the board's placement flow for it — the cells touching its base glow (rule 2). */
  onPlaceOutside: (unit: Unit) => void;
}

/**
 * "Storage" — the part of a Military Base's board card that shows what the base holds, in ONE
 * section: activated pieces first, then dormant ones, then resources (founder, 2026-12-17: "the
 * military base storage is confusing. It should only be one section").
 * (founder, 2026-12-16: "clicking on the military base on the board should show what its holding
 * and allow you to activate/deactivate right from there").
 *
 * The same rules and server calls as the Military dashboard's `BaseStorage` (whose helpers in
 * `militaryRoster.ts` this reuses): Activate / Deactivate (`set_unit_active`, riders follow), Place
 * outside for an activated piece (the board's own place-and-confirm flow, limited to cells touching
 * the base), and Combine / Split for an activated Troops or Space Fighter (`GroupDialog`).
 *
 * Privacy: it reads the nation's OWN `units` rows from `useGameData()` (RLS returns no one else's),
 * and the board only mounts it on the player's own base — a rival's base shows nothing stored.
 * Egress: no fetch of its own; a successful call refetches through `refresh()` like every board write.
 */
export function BaseStoredSection({ baseId, paused, resources, canPlace, onPlaceOutside }: BaseStoredSectionProps) {
  const { units, facilities, unitTypes, refresh, gameState } = useGameData();
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ActionStatus | null>(null);
  const [grouping, setGrouping] = useState<{ mode: 'combine' | 'split'; unit: Unit } | null>(null);

  const all = useMemo(() => units ?? [], [units]);
  const stored = useMemo(() => storedInBase(all, facilities ?? [], baseId), [all, facilities, baseId]);
  const activePieces = stored.filter((u) => unitState(u) !== 'stored_dormant');
  const dormantPieces = stored.filter((u) => unitState(u) === 'stored_dormant');

  const setActive = async (u: Unit, active: boolean) => {
    setBusy(true);
    setStatus(null);
    try {
      const { data, error } = await supabase.rpc('set_unit_active', { p_unit_id: u.global_id, p_active: active });
      const next = actionStatus(data, error, active ? `${unitName(u)} is activated.` : `${unitName(u)} is dormant.`);
      setStatus(next);
      if (next.tone === 'success') await refresh();
    } catch (err) {
      setStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={headingId} style={WRAP}>
      <h3 id={headingId} style={H3}>Storage</h3>
      <ActionStatusLine status={status} onDismiss={() => setStatus(null)} />
      {stored.length === 0 && resources.length === 0 && <p style={NOTE}>Nothing</p>}
      {[
        { key: 'active', label: 'Active pieces', list: activePieces },
        { key: 'dormant', label: 'Dormant pieces', list: dormantPieces },
      ].map(({ key, label: groupLabel, list }) =>
        list.length === 0 ? null : (
          <div key={key} style={GROUP}>
            <h4 style={H4}>{groupLabel} ({list.length})</h4>
            <ul style={UL} aria-label={groupLabel}>
              {list.map((u) => {
                const dormant = unitState(u) === 'stored_dormant';
                const label = unitName(u);
                const riders = attachedRiders(all, { kind: 'unit', id: u.global_id });
                const group = canGroup(u.unit_type);
                const canCombine = group && !dormant && combinePartners(u, all, null).length > 0;
                const canSplit = group && !dormant && groupSizeOf(u) > 1;
                const placeable = !dormant && canPlace(u.global_id);
                return (
                  <li key={u.global_id} style={ROW}>
                    <div style={LINE}>
                      <span style={NAME}>{label}</span>
                      <span style={dormant ? DORMANT : ACTIVE}>{dormant ? 'Dormant' : 'Activated'}</span>
                    </div>
                    {riders.length > 0 && <p style={NOTE}>Carrying: {riderSummary(riders)}</p>}
                    {!paused && (
                      <div role="group" aria-label={`Actions for ${label}`} style={ACTIONS}>
                        <button
                          type="button"
                          style={BTN}
                          disabled={busy}
                          aria-label={`${dormant ? 'Activate' : 'Deactivate'} ${label}`}
                          onClick={() => void setActive(u, dormant)}
                        >
                          {dormant ? 'Activate' : 'Deactivate'}
                        </button>
                        {placeable && (
                          <button
                            type="button"
                            style={BTN}
                            disabled={busy}
                            aria-label={`Place ${label} outside the base`}
                            onClick={() => onPlaceOutside(u)}
                          >
                            Place outside
                          </button>
                        )}
                        {canCombine && (
                          <button
                            type="button"
                            style={BTN}
                            disabled={busy}
                            aria-label={`Combine ${label}`}
                            aria-haspopup="dialog"
                            onClick={() => setGrouping({ mode: 'combine', unit: u })}
                          >
                            Combine…
                          </button>
                        )}
                        {canSplit && (
                          <button
                            type="button"
                            style={BTN}
                            disabled={busy}
                            aria-label={`Split ${label}`}
                            aria-haspopup="dialog"
                            onClick={() => setGrouping({ mode: 'split', unit: u })}
                          >
                            Split…
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      )}
      {resources.length > 0 && (
        <div style={GROUP}>
          <h4 style={H4}>Resources</h4>
          <ul style={UL} aria-label="Resources">
            {resources.map((s) => (
              <li key={s.resource} style={LINE}>
                <span style={NAME}>{s.resource}</span>
                <span style={NAME}>{s.amount.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {grouping && (
        <GroupDialog
          mode={grouping.mode}
          unit={grouping.unit}
          units={all}
          typeMaxHealth={(unitTypes ?? []).find((t) => t.unit_type === grouping.unit.unit_type)?.max_health}
          currentInterval={gameState?.interval ?? null}
          onClose={() => setGrouping(null)}
          onDone={async (next) => {
            setStatus(next);
            await refresh();
          }}
        />
      )}
    </section>
  );
}

// ── Styles: the board card's palette (PieceInspector); every text colour ≥ 4.5:1 on its panel ──
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0';
const WRAP: React.CSSProperties = { display: 'grid', gap: 8 };
const GROUP: React.CSSProperties = { display: 'grid', gap: 6 };
const H3: React.CSSProperties = {
  margin: 0, fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: TEXT_DIM,
};
const H4: React.CSSProperties = { margin: 0, fontSize: 11.5, fontWeight: 600, color: TEXT_DIM };
const UL: React.CSSProperties = { margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 };
const ROW: React.CSSProperties = { display: 'grid', gap: 4 };
const LINE: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12.5 };
const NAME: React.CSSProperties = { color: TEXT, minWidth: 0, overflowWrap: 'anywhere' };
const TAG: React.CSSProperties = { flex: '0 0 auto', fontSize: 10.5, padding: '1px 6px', borderRadius: 3, border: '1px solid', textTransform: 'uppercase' };
const DORMANT: React.CSSProperties = { ...TAG, color: '#c3ccd6', borderColor: '#5a6470' };
const ACTIVE: React.CSSProperties = { ...TAG, color: '#7fd8c2', borderColor: '#2f8f7a' };
const NOTE: React.CSSProperties = { margin: 0, fontSize: 12, color: TEXT_DIM };
const ACTIONS: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 };
const BTN: React.CSSProperties = {
  flex: '1 1 auto', padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.18)',
  background: 'rgba(255,255,255,0.06)', color: TEXT, font: '600 11.5px system-ui, sans-serif', cursor: 'pointer',
};
