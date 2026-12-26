import { useId, useMemo, useState } from 'react';
import type { Unit, UnitType } from '../../types';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { facilityName, unitName, unitTypeLabel } from '../../lib/pieceNames';
import { RADAR_TYPE, isRiderType } from '../../lib/militaryState';
import { canGroup, combinePartners, groupSizeOf } from '../../lib/unitGroups';
import { requestPlacement } from '../../lib/placeRequest';
import { RenamePieceDialog } from '../RenamePieceDialog';
import { InfoTooltip } from '../InfoTooltip';
import { AttachDialog } from './AttachDialog';
import type { MenuItem } from './ActionMenu';
import { UnitListHead, UnitRow } from './UnitRow';
import { cardStyles as c } from './cardStyles';
import { GroupDialog } from './GroupDialog';
import { ActionStatusLine } from './ActionStatusLine';
import {
  actionStatus,
  attachedRiders,
  groupStoredByBase,
  riderSummary,
  type ActionStatus,
  type BaseGroup,
} from './militaryRoster';

/**
 * The pieces in your Military Bases, base by base (founder's military rules, 2026-12-15).
 *
 * A stored piece is off the board (rule 12) and dormant: it costs no upkeep. There is no Activate /
 * Deactivate any more (founder, 2026-12-25: "if its in there its deactive, but can still be attached
 * and whatnot") — every stored piece may be placed in a cell touching the base (rule 2) and attach
 * or combine inside it. From here a player can:
 *   - Attach a missile, ICBM or radar to a host in the same base, a radar to the base itself, or a
 *     missile to a Launcher linked to the base (`attach_rider`, rules 2, 4a);
 *   - Detach a rider from a host stored here — it stays in the base as its own piece (rule 5,
 *     `detach_rider`);
 *   - Put a Defense Radar attached to the base itself back into the base's storage
 *     (founder, 2026-12-16: "Let's give an option for either" — R2-5, `detach_radar_to_base`);
 *   - Combine a Troops or Space Fighter with another of its type in the same base, four at most,
 *     and split a group stored here (R2-7; `combine_units` / `split_group`, through `GroupDialog`).
 *     A group shows as "Troops #3 ×4" with its pooled health.
 *   - "Place on the board" (founder, 2026-12-25: a clear Place button for what is in a base): it
 *     switches to the board and starts placing the piece there, on a cell touching the base only
 *     (rule 2) — the board's own place-and-confirm flow (`src/lib/placeRequest.ts`).
 * Detaching anything from a piece on the board — the radar onto a free cell beside its base
 * included — happens on the board, where the cells are.
 *
 * This replaces the old "Dormant Units" roster, which listed every switched-off unit with a
 * Mobilize button that went through `toggle_unit`.
 *
 * Layout (founder, 2026-12-16 redesign): each base is its OWN card on the Military page, between
 * "Not placed yet" and "On the board"; every stored unit is one row (UnitRow) with its actions in
 * one "⋯" menu. A status line shows in the card of the base that was acted on.
 */
export function BaseStorage() {
  const { units, facilities, unitTypes, hostingCompat, refresh, gameState } = useGameData();
  const [busy, setBusy] = useState(false);
  // What the last action did, shown in the card of the base it was done in.
  const [status, setStatus] = useState<{ baseId: number; status: ActionStatus } | null>(null);
  const [attaching, setAttaching] = useState<{ baseId: number; unit: Unit } | null>(null);
  const [renaming, setRenaming] = useState<Unit | null>(null);
  const [grouping, setGrouping] = useState<{ baseId: number; mode: 'combine' | 'split'; unit: Unit } | null>(null);

  const groups = useMemo(() => groupStoredByBase(units ?? [], facilities ?? []), [units, facilities]);
  const typeStats = useMemo(() => {
    const map: Record<string, UnitType> = {};
    (unitTypes ?? []).forEach((t) => { map[t.unit_type] = t; });
    return map;
  }, [unitTypes]);

  /** One server call, its answer on the base's status line, and a re-read when it worked. */
  const run = async (
    baseId: number,
    call: () => PromiseLike<{ data: unknown; error: { message?: string } | null }>,
    fallback: string,
  ) => {
    setBusy(true);
    setStatus(null);
    try {
      const { data, error } = await call();
      const next = actionStatus(data, error, fallback);
      setStatus({ baseId, status: next });
      if (next.tone === 'success') await refresh();
    } catch (err) {
      setStatus({ baseId, status: { tone: 'error', message: err instanceof Error ? err.message : String(err) } });
    } finally {
      setBusy(false);
    }
  };

  const actions: BaseActions = {
    detach: (baseId, rider) => run(
      baseId,
      () => supabase.rpc('detach_rider', { p_rider_id: rider.global_id }),
      `${unitName(rider)} is detached and stays in the base.`,
    ),
    radarIntoBase: (baseId, radar) => run(
      baseId,
      () => supabase.rpc('detach_radar_to_base', { p_rider_id: radar.global_id }),
      `${unitName(radar)} is back in the base.`,
    ),
    attach: (baseId, u) => setAttaching({ baseId, unit: u }),
    rename: (u) => setRenaming(u),
    group: (baseId, mode, u) => setGrouping({ baseId, mode, unit: u }),
  };

  return (
    <>
      {groups.length === 0 ? (
        <section style={c.card} aria-label="Military Bases">
          <p style={{ ...c.hint, padding: '14px 16px' }}>You have no Military Base. Build one to keep units off the board.</p>
        </section>
      ) : (
        groups.map((g) => (
          <BaseCard
            key={g.baseId}
            group={g}
            units={units ?? []}
            typeStats={typeStats}
            isRider={(type) => isRiderType(hostingCompat ?? [], type)}
            busy={busy}
            status={status?.baseId === g.baseId ? status.status : null}
            onDismiss={() => setStatus(null)}
            actions={actions}
          />
        ))
      )}

      {grouping && (
        <GroupDialog
          mode={grouping.mode}
          unit={grouping.unit}
          units={units ?? []}
          typeMaxHealth={typeStats[grouping.unit.unit_type]?.max_health}
          currentInterval={gameState?.interval ?? null}
          onClose={() => setGrouping(null)}
          onDone={async (next) => {
            setStatus({ baseId: grouping.baseId, status: next });
            await refresh();
          }}
        />
      )}

      {attaching && (
        <AttachDialog
          rider={attaching.unit}
          onClose={() => setAttaching(null)}
          onAttached={async (next) => {
            setStatus({ baseId: attaching.baseId, status: next });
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
    </>
  );
}

/** What a base is for, now that everything stored is dormant (founder, 2026-12-25). */
const BASE_HINT = 'Units in a base cost no upkeep. They can still attach, combine and split here, and be placed on a cell next to the base.';

interface BaseActions {
  detach: (baseId: number, rider: Unit) => void;
  /** A radar on the base itself, back into its storage (R2-5). */
  radarIntoBase: (baseId: number, radar: Unit) => void;
  attach: (baseId: number, u: Unit) => void;
  rename: (u: Unit) => void;
  /** Combine or split a group of Troops or Space Fighters stored here (R2-7). */
  group: (baseId: number, mode: 'combine' | 'split', u: Unit) => void;
}

interface BaseCardProps {
  group: BaseGroup;
  units: readonly Unit[];
  typeStats: Record<string, UnitType>;
  isRider: (unitType: string) => boolean;
  busy: boolean;
  status: ActionStatus | null;
  onDismiss: () => void;
  actions: BaseActions;
}

function BaseCard({ group, units, typeStats, isRider, busy, status, onDismiss, actions }: BaseCardProps) {
  const headingId = useId();
  const { base, baseId } = group;
  const name = base ? facilityName(base) : 'A Military Base that is no longer yours';
  const notes: string[] = [];
  if (base && !base.is_active) notes.push('Inactive: it cannot take in more units.');
  if (base && !(Number.isInteger(base.q) && Number.isInteger(base.r))) notes.push('Not on the board yet.');
  const count = group.stored.length;

  const baseOnBoard = !!base && Number.isInteger(base.q) && Number.isInteger(base.r);
  const menuFor = (u: Unit, riders: Unit[]): MenuItem[] => {
    const items: MenuItem[] = [];
    // First, the thing most often wanted. The board limits it to cells touching the base.
    if (baseOnBoard) {
      items.push({ key: 'place', label: 'Place on the board', onSelect: () => requestPlacement(u.global_id) });
    }
    if (isRider(u.unit_type)) {
      items.push({ key: 'attach', label: 'Attach', onSelect: () => actions.attach(baseId, u) });
    }
    if (canGroup(u.unit_type)) {
      if (combinePartners(u, units, null).length > 0) {
        items.push({ key: 'combine', label: 'Combine', onSelect: () => actions.group(baseId, 'combine', u) });
      }
      if (groupSizeOf(u) > 1) {
        items.push({ key: 'split', label: 'Split', onSelect: () => actions.group(baseId, 'split', u) });
      }
    }
    for (const r of riders) {
      items.push({ key: `detach-${r.global_id}`, label: `Detach ${unitName(r)}`, onSelect: () => actions.detach(baseId, r) });
    }
    items.push({ key: 'rename', label: 'Rename', onSelect: () => actions.rename(u) });
    // While a call is running, nothing else starts.
    return busy ? items.map((i) => ({ ...i, disabledReason: i.disabledReason ?? 'Working…' })) : items;
  };

  return (
    <section style={c.card} aria-labelledby={headingId}>
      <div style={c.head}>
        <span style={c.titleRow}>
          <h2 id={headingId} style={c.title}>{name}</h2>
          {/* Hidden until asked for, as on the other pages (founder, 2026-12-16). */}
          {base && (
            <InfoTooltip label={`About ${name}`} maxWidth={320}>
              <p style={c.tip}>{BASE_HINT}</p>
            </InfoTooltip>
          )}
        </span>
        <span style={c.count}>{count === 0 ? 'empty' : `${count} stored`}</span>
      </div>
      {notes.map((n) => <p key={n} style={c.note}>{n}</p>)}
      <div style={c.status}><ActionStatusLine status={status} onDismiss={onDismiss} /></div>

      {group.baseRiders.length > 0 && (
        <ul style={{ ...c.list, padding: '0 16px 8px' }} aria-label={`Attached to ${name}`}>
          {group.baseRiders.map((r) => (
            <li key={r.global_id} style={baseRiderRow}>
              <span>{unitName(r)} is attached to the base</span>
              {base && r.unit_type === RADAR_TYPE && (
                <button
                  type="button"
                  style={smallBtn}
                  disabled={busy}
                  aria-label={`Put ${unitName(r)} back into ${name}`}
                  onClick={() => actions.radarIntoBase(baseId, r)}
                >
                  Back into the base
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {count === 0 ? (
        <p style={c.empty}>Nothing stored here.</p>
      ) : (
        <>
          <UnitListHead />
          <ul style={c.list} aria-labelledby={headingId}>
            {group.stored.map((u) => {
              const riders = attachedRiders(units, { kind: 'unit', id: u.global_id });
              return (
                <UnitRow
                  key={u.global_id}
                  unit={u}
                  stats={typeStats[u.unit_type]}
                  rider={isRider(u.unit_type)}
                  notes={riders.length > 0 ? [`Carrying ${riderSummary(riders)}`] : []}
                  menu={menuFor(u, riders)}
                />
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

const baseRiderRow = { display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.82rem', color: '#ccc', padding: '2px 0' } as const;
const smallBtn = { background: '#222', border: '1px solid #555', color: '#e0e0e0', borderRadius: '4px', padding: '2px 8px', cursor: 'pointer', fontSize: '0.75rem' } as const;
