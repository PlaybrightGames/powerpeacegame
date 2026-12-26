import React, { useId, useMemo, useState } from 'react';
import type { Unit } from '../types';
import { useGameData } from '../GameContext';
import { unitName } from '../lib/pieceNames';
import { canGroup, combinePartners, groupSizeOf } from '../lib/unitGroups';
import { GroupDialog } from '../dashboard/militaryDashboard/GroupDialog';
import { ActionStatusLine } from '../dashboard/militaryDashboard/ActionStatusLine';
import {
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
  /** True when this stored unit is in the board's "Piece to place" list right now. */
  canPlace: (unitId: number) => boolean;
  /** Start the board's placement flow for it — the cells touching its base glow (rule 2). */
  onPlaceOutside: (unit: Unit) => void;
}

/**
 * "Storage" — the part of a Military Base's board card that shows what the base holds, in ONE
 * section: its pieces, then its resources (founder, 2026-12-17: "the military base storage is
 * confusing. It should only be one section"). Everything stored is dormant — there is no
 * Activate / Deactivate any more (founder, 2026-12-25: "if its in there its deactive").
 *
 * The same rules and server calls as the Military dashboard's `BaseStorage` (whose helpers in
 * `militaryRoster.ts` this reuses): Place on the board (the board's own place-and-confirm flow, limited
 * to cells touching the base), and Combine / Split for a Troops or Space Fighter (`GroupDialog`).
 *
 * Privacy: it reads the nation's OWN `units` rows from `useGameData()` (RLS returns no one else's),
 * and the board only mounts it on the player's own base — a rival's base shows nothing stored.
 * Egress: no fetch of its own; a successful combine/split refetches through `refresh()` like every board write.
 */
export function BaseStoredSection({ baseId, paused, resources, canPlace, onPlaceOutside }: BaseStoredSectionProps) {
  const { units, facilities, unitTypes, refresh, gameState } = useGameData();
  const headingId = useId();
  const [status, setStatus] = useState<ActionStatus | null>(null);
  const [grouping, setGrouping] = useState<{ mode: 'combine' | 'split'; unit: Unit } | null>(null);

  const all = useMemo(() => units ?? [], [units]);
  const stored = useMemo(() => storedInBase(all, facilities ?? [], baseId), [all, facilities, baseId]);

  return (
    <section aria-labelledby={headingId} style={WRAP}>
      <h3 id={headingId} style={H3}>Storage</h3>
      <ActionStatusLine status={status} onDismiss={() => setStatus(null)} />
      {stored.length === 0 && resources.length === 0 && <p style={NOTE}>Nothing</p>}
      {stored.length > 0 && (
          <div style={GROUP}>
            <h4 style={H4}>Pieces ({stored.length})</h4>
            <ul style={UL} aria-label="Pieces">
              {stored.map((u) => {
                const label = unitName(u);
                const riders = attachedRiders(all, { kind: 'unit', id: u.global_id });
                const group = canGroup(u.unit_type);
                const canCombine = group && combinePartners(u, all, null).length > 0;
                const canSplit = group && groupSizeOf(u) > 1;
                const placeable = canPlace(u.global_id);
                const anything = placeable || canCombine || canSplit;
                return (
                  <li key={u.global_id} style={ROW}>
                    <div style={LINE}>
                      <span style={NAME}>{label}</span>
                    </div>
                    {riders.length > 0 && <p style={NOTE}>Carrying: {riderSummary(riders)}</p>}
                    {!paused && anything && (
                      <div role="group" aria-label={`Actions for ${label}`} style={ACTIONS}>
                        {placeable && (
                          <button
                            type="button"
                            style={BTN}
                            aria-label={`Place ${label} on the board, next to the base`}
                            onClick={() => onPlaceOutside(u)}
                          >
                            Place on the board
                          </button>
                        )}
                        {canCombine && (
                          <button
                            type="button"
                            style={BTN}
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
const NOTE: React.CSSProperties = { margin: 0, fontSize: 12, color: TEXT_DIM };
const ACTIONS: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 };
const BTN: React.CSSProperties = {
  flex: '1 1 auto', padding: '5px 8px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.18)',
  background: 'rgba(255,255,255,0.06)', color: TEXT, font: '600 11.5px system-ui, sans-serif', cursor: 'pointer',
};
