import React, { useId, useMemo, useState } from 'react';
import type { Unit, UnitType } from '../../types';
import { useGameData } from '../../GameContext';
import { supabase } from '../../supabaseClient';
import { facilityNameWithType, unitName, unitTypeLabel } from '../../lib/pieceNames';
import { RADAR_TYPE, isRiderType, unitState } from '../../lib/militaryState';
import { canGroup, combinePartners, groupSizeOf } from '../../lib/unitGroups';
import { RenamePieceDialog } from '../RenamePieceDialog';
import { UnitStatList } from './UnitStatList';
import { AttachDialog } from './AttachDialog';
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
 */
export function BaseStorage() {
  const { units, facilities, unitTypes, hostingCompat, refresh, gameState } = useGameData();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ActionStatus | null>(null);
  const [attaching, setAttaching] = useState<Unit | null>(null);
  const [renaming, setRenaming] = useState<Unit | null>(null);
  const [grouping, setGrouping] = useState<{ mode: 'combine' | 'split'; unit: Unit } | null>(null);

  const groups = useMemo(() => groupStoredByBase(units ?? [], facilities ?? []), [units, facilities]);
  const typeStats = useMemo(() => {
    const map: Record<string, UnitType> = {};
    (unitTypes ?? []).forEach((t) => { map[t.unit_type] = t; });
    return map;
  }, [unitTypes]);
  const storedCount = groups.reduce((n, g) => n + g.stored.length, 0);

  /** One server call, its answer on the status line, and a re-read when it worked. */
  const run = async (
    call: () => PromiseLike<{ data: unknown; error: { message?: string } | null }>,
    fallback: string,
  ) => {
    setBusy(true);
    setStatus(null);
    try {
      const { data, error } = await call();
      const next = actionStatus(data, error, fallback);
      setStatus(next);
      if (next.tone === 'success') await refresh();
    } catch (err) {
      setStatus({ tone: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const setActive = (u: Unit, active: boolean) =>
    run(
      () => supabase.rpc('set_unit_active', { p_unit_id: u.global_id, p_active: active }),
      active ? `${unitName(u)} is activated.` : `${unitName(u)} is dormant.`,
    );

  const detach = (rider: Unit) =>
    run(
      () => supabase.rpc('detach_rider', { p_rider_id: rider.global_id }),
      `${unitName(rider)} is detached and stays in the base.`,
    );

  const radarIntoBase = (radar: Unit) =>
    run(
      () => supabase.rpc('detach_radar_to_base', { p_rider_id: radar.global_id }),
      `${unitName(radar)} is back in the base, activated.`,
    );

  return (
    <section style={s.container} aria-labelledby="base-storage-title">
      <div style={s.header}>
        <div>
          <h2 id="base-storage-title" style={s.title}>In your Military Bases</h2>
          <div style={s.subtitle}>
            {busy ? 'Working…' : `${storedCount} stored · ${groups.filter((g) => g.base).length} bases`}
          </div>
        </div>
      </div>

      <ActionStatusLine status={status} onDismiss={() => setStatus(null)} />

      {groups.length === 0 ? (
        <p style={s.empty}>You have no Military Base. Build one to keep units off the board.</p>
      ) : (
        groups.map((g) => (
          <BaseCard
            key={g.baseId}
            group={g}
            units={units ?? []}
            typeStats={typeStats}
            isRider={(type) => isRiderType(hostingCompat ?? [], type)}
            busy={busy}
            onSetActive={setActive}
            onAttach={setAttaching}
            onDetach={detach}
            onRadarIntoBase={radarIntoBase}
            onRename={setRenaming}
            onGroup={(mode, unit) => setGrouping({ mode, unit })}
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
            setStatus(next);
            await refresh();
          }}
        />
      )}

      {attaching && (
        <AttachDialog
          rider={attaching}
          onClose={() => setAttaching(null)}
          onAttached={async (next) => {
            setStatus(next);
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

interface BaseCardProps {
  group: BaseGroup;
  units: readonly Unit[];
  typeStats: Record<string, UnitType>;
  isRider: (unitType: string) => boolean;
  busy: boolean;
  onSetActive: (u: Unit, active: boolean) => void;
  onAttach: (u: Unit) => void;
  onDetach: (rider: Unit) => void;
  /** A radar on the base itself, back into its storage (R2-5). */
  onRadarIntoBase: (radar: Unit) => void;
  onRename: (u: Unit) => void;
  /** Combine or split a group of Troops or Space Fighters stored here (R2-7). */
  onGroup: (mode: 'combine' | 'split', u: Unit) => void;
}

function BaseCard({ group, units, typeStats, isRider, busy, onSetActive, onAttach, onDetach, onRadarIntoBase, onRename, onGroup }: BaseCardProps) {
  const headingId = useId();
  const { base } = group;
  const name = base ? facilityNameWithType(base) : `Military Base (no longer yours, #${group.baseId})`;
  const notes: string[] = [];
  if (base && !base.is_active) notes.push('Inactive: it cannot take in more units.');
  if (base && !(Number.isInteger(base.q) && Number.isInteger(base.r))) notes.push('Not on the board yet.');

  return (
    <div style={s.base}>
      <h3 id={headingId} style={s.baseTitle}>{name}</h3>
      {notes.map((n) => <p key={n} style={s.baseNote}>{n}</p>)}

      {group.baseRiders.length > 0 && (
        <div style={s.riders}>
          <p style={s.baseNote}>
            Attached to the base: {group.baseRiders.map(unitName).join(', ')}.
            {base
              ? ' Put it back into the base’s storage here — or open the base on the board to put it on a free cell next to it.'
              : ''}
          </p>
          {base && (
            <ul style={s.riderList}>
              {group.baseRiders
                .filter((r) => r.unit_type === RADAR_TYPE)
                .map((r) => (
                  <li key={r.global_id} style={s.riderItem}>
                    <span>{unitName(r)}</span>
                    <button
                      type="button"
                      style={s.smallBtn}
                      disabled={busy}
                      aria-label={`Put ${unitName(r)} back into ${name}`}
                      onClick={() => onRadarIntoBase(r)}
                    >
                      Back into the base
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      {group.stored.length === 0 ? (
        <p style={s.nothing}>Nothing stored here.</p>
      ) : (
        <ul style={s.list} aria-labelledby={headingId}>
          {group.stored.map((u) => (
            <StoredUnitRow
              key={u.global_id}
              unit={u}
              riders={attachedRiders(units, { kind: 'unit', id: u.global_id })}
              stats={typeStats[u.unit_type]}
              rider={isRider(u.unit_type)}
              canCombine={combinePartners(u, units, null).length > 0}
              busy={busy}
              onSetActive={onSetActive}
              onAttach={onAttach}
              onDetach={onDetach}
              onRename={onRename}
              onGroup={onGroup}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

interface StoredUnitRowProps {
  unit: Unit;
  riders: Unit[];
  stats: UnitType | undefined;
  /** A missile, ICBM or radar: useless on its own, it must be placed or attached (rule 3). */
  rider: boolean;
  /** Another activated unit of its type in this base could join it (R2-7). */
  canCombine: boolean;
  busy: boolean;
  onSetActive: (u: Unit, active: boolean) => void;
  onAttach: (u: Unit) => void;
  onDetach: (rider: Unit) => void;
  onRename: (u: Unit) => void;
  onGroup: (mode: 'combine' | 'split', u: Unit) => void;
}

function StoredUnitRow({ unit: u, riders, stats, rider, canCombine, busy, onSetActive, onAttach, onDetach, onRename, onGroup }: StoredUnitRowProps) {
  const dormant = unitState(u) === 'stored_dormant';
  const label = unitName(u);
  const size = groupSizeOf(u);
  const hint = dormant
    ? `Dormant: no upkeep. Activate it to place it next to the base${rider ? ' or attach it' : ''}.`
    : `Activated: place it on the board in a cell touching this base${rider ? ', or attach it here' : ''}.`;

  return (
    <li style={s.row}>
      <div style={s.unitCol}>
        {u.custom_name?.trim() && <div style={s.unitName}>{u.custom_name.trim()}</div>}
        <div style={s.badges}>
          <span style={s.badge}>{unitTypeLabel(u)}</span>
          <span style={dormant ? s.dormantTag : s.activeTag}>{dormant ? 'Dormant' : 'Activated'}</span>
        </div>
        <p style={s.hint}>{hint}</p>
        {/* R3-9 (founder, 2026-12-16): combining and splitting in a base is "fine as long as they are
            activated in the base" — a dormant one is told why the buttons are not there. */}
        {canGroup(u.unit_type) && dormant && <p style={s.hint}>{groupNeedsActivation(u)}</p>}
        {riders.length > 0 && (
          <div style={s.riders}>
            <div style={s.ridersTitle}>Carrying: {riderSummary(riders)}</div>
            <ul style={s.riderList}>
              {riders.map((r) => (
                <li key={r.global_id} style={s.riderItem}>
                  <span>{unitName(r)}</span>
                  <button
                    type="button"
                    style={s.smallBtn}
                    disabled={busy}
                    aria-label={`Detach ${unitName(r)} from ${label}`}
                    onClick={() => onDetach(r)}
                  >
                    Detach
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <UnitStatList stats={stats} health={u.health} groupSize={size} />

      <div style={s.actions}>
        <button
          type="button"
          style={dormant ? s.primaryBtn : s.secondaryBtn}
          disabled={busy}
          aria-label={`${dormant ? 'Activate' : 'Deactivate'} ${label}`}
          onClick={() => onSetActive(u, dormant)}
        >
          {dormant ? 'Activate' : 'Deactivate'}
        </button>
        {rider && !dormant && (
          <button
            type="button"
            style={s.secondaryBtn}
            disabled={busy}
            aria-label={`Attach ${label}`}
            aria-haspopup="dialog"
            onClick={() => onAttach(u)}
          >
            Attach
          </button>
        )}
        {canGroup(u.unit_type) && !dormant && canCombine && (
          <button
            type="button"
            style={s.secondaryBtn}
            disabled={busy}
            aria-label={`Combine ${label}`}
            aria-haspopup="dialog"
            onClick={() => onGroup('combine', u)}
          >
            Combine…
          </button>
        )}
        {canGroup(u.unit_type) && !dormant && size > 1 && (
          <button
            type="button"
            style={s.secondaryBtn}
            disabled={busy}
            aria-label={`Split ${label}`}
            aria-haspopup="dialog"
            onClick={() => onGroup('split', u)}
          >
            Split…
          </button>
        )}
        <button
          type="button"
          style={s.secondaryBtn}
          disabled={busy}
          aria-label={`Rename ${label}`}
          onClick={() => onRename(u)}
        >
          Rename
        </button>
      </div>
    </li>
  );
}

const s: Record<string, React.CSSProperties> = {
  // Full width, like the active roster above it (founder, 2026-12-03: both cards the same size).
  container: { backgroundColor: '#121212', color: '#e0e0e0', padding: '1.25rem', borderRadius: '8px', border: '1px solid #333', width: '100%', boxSizing: 'border-box' },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid #333', paddingBottom: '1rem' },
  title: { margin: 0, fontSize: '0.9rem', fontWeight: 700, textTransform: 'uppercase', color: '#bbb', letterSpacing: '0.05em' },
  subtitle: { fontSize: '0.85rem', color: '#aaa' },
  empty: { padding: '1.5rem', color: '#aaa', textAlign: 'center', margin: 0 },
  base: { border: '1px solid #2a2a2a', borderRadius: '6px', padding: '0.75rem 1rem', marginBottom: '0.75rem' },
  baseTitle: { margin: '0 0 6px', fontSize: '0.95rem', color: '#e0e0e0' },
  baseNote: { margin: '0 0 6px', fontSize: '0.8rem', color: '#ffcc80', lineHeight: 1.4 },
  nothing: { margin: '4px 0 0', fontSize: '0.85rem', color: '#aaa' },
  list: { listStyle: 'none', margin: 0, padding: 0 },
  // Wraps rather than scrolling sideways, so a 375px window still reaches the buttons.
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '12px 20px', padding: '10px 0', borderTop: '1px solid #222' },
  unitCol: { flex: '1 1 200px', minWidth: 0 },
  unitName: { color: '#e0e0e0', fontWeight: 600, fontSize: '0.9rem', marginBottom: '4px' },
  badges: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
  badge: { backgroundColor: '#1a1a1a', border: '1px solid #333', borderRadius: '4px', padding: '3px 8px', fontWeight: 600, fontSize: '0.8rem', color: '#d1b3ff' },
  dormantTag: { fontSize: '0.7rem', padding: '2px 6px', borderRadius: '3px', border: '1px solid #555', color: '#bbb', textTransform: 'uppercase' },
  activeTag: { fontSize: '0.7rem', padding: '2px 6px', borderRadius: '3px', border: '1px solid #2e7d32', color: '#a5e8bd', textTransform: 'uppercase' },
  hint: { margin: '6px 0 0', fontSize: '0.75rem', color: '#aaa', lineHeight: 1.4 },
  riders: { marginTop: '8px' },
  ridersTitle: { fontSize: '0.75rem', color: '#ccc', fontWeight: 600 },
  riderList: { listStyle: 'none', margin: '4px 0 0', padding: 0 },
  riderItem: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8rem', padding: '2px 0' },
  actions: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' },
  primaryBtn: { background: '#2e7d32', border: 'none', color: '#fff', borderRadius: '4px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.8rem' },
  secondaryBtn: { background: '#222', border: '1px solid #555', color: '#e0e0e0', borderRadius: '4px', padding: '6px 12px', cursor: 'pointer', fontSize: '0.8rem' },
  smallBtn: { background: '#222', border: '1px solid #555', color: '#e0e0e0', borderRadius: '4px', padding: '2px 8px', cursor: 'pointer', fontSize: '0.75rem' },
};
