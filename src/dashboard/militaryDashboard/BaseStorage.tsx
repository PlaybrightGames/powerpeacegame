import { useId, useMemo, useState } from 'react';
import type { Unit, UnitType } from '../../types';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { facilityName, unitName, unitTypeLabel } from '../../lib/pieceNames';
import { RADAR_TYPE, isRiderType, unitState } from '../../lib/militaryState';
import { canGroup, combinePartners, groupSizeOf } from '../../lib/unitGroups';
import { RenamePieceDialog } from '../RenamePieceDialog';
import { InfoTooltip } from '../InfoTooltip';
import { AttachDialog } from './AttachDialog';
import type { MenuItem } from './ActionMenu';
import { UnitRow } from './UnitRow';
import { cardStyles as c } from './cardStyles';
import { GroupDialog } from './GroupDialog';
import { ActionStatusLine } from './ActionStatusLine';
import {
  actionStatus,
  attachedRiders,
  groupNeedsActivation,
  groupStoredByBase,
  riderSummary,
  type ActionStatus,
  type BaseGroup,
} from './militaryRoster';

/**
 * The pieces in your Military Bases, base by base (founder's military rules, 2026-12-15).
 *
 * A stored piece is off the board (rule 12). In a base it is either DORMANT (no upkeep, cannot be
 * placed) or ACTIVATED (rule 2: it may be placed in a cell touching the base, and missiles and radars
 * may attach inside the base). From here a player can:
 *   - Activate / Deactivate a stored piece (`set_unit_active`);
 *   - Attach an activated missile, ICBM or radar to an activated host in the same base, a radar to
 *     the base itself, or a missile to a Launcher linked to the base (`attach_rider`, rules 2, 4a);
 *   - Detach a rider from a host stored here — it stays in the base as its own piece (rule 5,
 *     `detach_rider`);
 *   - Put a Defense Radar attached to the base itself back into the base's storage, activated
 *     (founder, 2026-12-16: "Let's give an option for either" — R2-5, `detach_radar_to_base`);
 *   - Combine an activated Troops or Space Fighter with another of its type activated in the same
 *     base, four at most, and split an activated group stored here (R2-7, R3-9: "this is fine as
 *     long as they are activated in the base"; `combine_units` / `split_group`, through
 *     `GroupDialog`). A dormant one says to activate it first. A group shows as "Troops #3 ×4" with
 *     its pooled health.
 * Placing a piece next to its base, and detaching anything from a piece on the board — the radar
 * onto a free cell beside its base included — happen on the board, where the cells are.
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
    setActive: (baseId, u, active) => run(
      baseId,
      () => supabase.rpc('set_unit_active', { p_unit_id: u.global_id, p_active: active }),
      active ? `${unitName(u)} is active.` : `${unitName(u)} is dormant.`,
    ),
    detach: (baseId, rider) => run(
      baseId,
      () => supabase.rpc('detach_rider', { p_rider_id: rider.global_id }),
      `${unitName(rider)} is detached and stays in the base.`,
    ),
    radarIntoBase: (baseId, radar) => run(
      baseId,
      () => supabase.rpc('detach_radar_to_base', { p_rider_id: radar.global_id }),
      `${unitName(radar)} is back in the base, active.`,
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

/** Founder's wording, 2026-12-16. */
const BASE_HINT = 'Activate units to be able to combine pieces and place on the board. Dormant units cost no upkeep.';

interface BaseActions {
  setActive: (baseId: number, u: Unit, active: boolean) => void;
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

  const menuFor = (u: Unit, riders: Unit[]): MenuItem[] => {
    const dormant = unitState(u) === 'stored_dormant';
    const items: MenuItem[] = [];
    items.push(dormant
      ? { key: 'activate', label: 'Activate', onSelect: () => actions.setActive(baseId, u, true) }
      : { key: 'deactivate', label: 'Deactivate', onSelect: () => actions.setActive(baseId, u, false) });
    if (isRider(u.unit_type) && !dormant) {
      items.push({ key: 'attach', label: 'Attach', onSelect: () => actions.attach(baseId, u) });
    }
    if (canGroup(u.unit_type)) {
      // R3-9 (founder, 2026-12-16): combining and splitting in a base is "fine as long as they are
      // activated in the base" — a dormant one is told why, in the menu.
      if (dormant) {
        items.push({ key: 'combine', label: 'Combine or split', onSelect: () => {}, disabledReason: groupNeedsActivation(u) });
      } else {
        if (combinePartners(u, units, null).length > 0) {
          items.push({ key: 'combine', label: 'Combine', onSelect: () => actions.group(baseId, 'combine', u) });
        }
        if (groupSizeOf(u) > 1) {
          items.push({ key: 'split', label: 'Split', onSelect: () => actions.group(baseId, 'split', u) });
        }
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
        <ul style={c.list} aria-labelledby={headingId}>
          {group.stored.map((u) => {
            const riders = attachedRiders(units, { kind: 'unit', id: u.global_id });
            return (
              <UnitRow
                key={u.global_id}
                unit={u}
                stats={typeStats[u.unit_type]}
                rider={isRider(u.unit_type)}
                tag={unitState(u) === 'stored_dormant' ? 'Dormant' : 'Active'}
                notes={riders.length > 0 ? [`Carrying ${riderSummary(riders)}`] : []}
                menu={menuFor(u, riders)}
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}

const baseRiderRow = { display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.82rem', color: '#ccc', padding: '2px 0' } as const;
const smallBtn = { background: '#222', border: '1px solid #555', color: '#e0e0e0', borderRadius: '4px', padding: '2px 8px', cursor: 'pointer', fontSize: '0.75rem' } as const;
