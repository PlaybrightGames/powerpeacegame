import { useEffect, useId, useRef, useState } from 'react';
import { POINTS_RULE, RESOURCE_RULE, TREASURY_RULE, healthRuleFor, heldResources, pieceLabel } from '../../lib/adminAdjust';
import { groupSizeOf } from '../../lib/unitGroups';
import { nationColor, type ChosenColors } from '../../lib/nationPalette';
import { typesInPlay } from '../../lib/tabledTypes';
import type { FacilityType, UnitType } from '../../types';
import {
  addPieces,
  changeHealth,
  changePoints,
  changeResource,
  changeTreasury,
  removePiece,
  setNation,
  type AdminPiece,
  type NationOverview,
} from '../adminApi';
import { ChangeField, ColorPicker, Switch, type AdminStatus } from '../adminUi';
import type { PieceRef } from '../adminApi';
import { RemovalFallout } from '../RemovalFallout';
import { pieceKey, usePieces } from '../usePieces';

/**
 * Everything about one nation, in the dashboard's usual pop-up (founder, 2026-12-13: "when you
 * click on the nation, it gives you all the info and all the options"). Opened from the nations
 * table; never the default view.
 *
 * Kept calm on purpose (mockup B was "too busy"): three tabs, and the pieces list is one line per
 * piece until the host opens one.
 */

export type NationWindowTab = 'money' | 'pieces' | 'colour';
type Tab = NationWindowTab;
type PieceFilter = 'all' | AdminPiece['kind'];

const fmt = (n: number) => n.toLocaleString('en-US');

export interface NationWindowProps {
  nation: NationOverview;
  chosen: ChosenColors;
  unitTypes: readonly UnitType[];
  facilityTypes: readonly FacilityType[];
  report: (status: AdminStatus) => void;
  onChanged: () => Promise<void> | void;
  onClose: () => void;
  /** The tab it opens on; Money & points unless asked. */
  initialTab?: NationWindowTab;
  /**
   * A piece to open in the Pieces tab, so the host can go straight to it (the disputed-attack list that
   * used this was removed 2026-12-17; the window still supports it).
   */
  focusPiece?: PieceRef | null;
}

export function NationWindow({
  nation,
  chosen,
  unitTypes,
  facilityTypes,
  report,
  onChanged,
  onClose,
  initialTab = 'money',
  focusPiece = null,
}: NationWindowProps) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [saving, setSaving] = useState(false);

  // Move focus into the window when it opens, so keyboard and screen-reader users land in it.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const { pieces, reload: reloadPieces } = usePieces(nation.id, true, report);

  const save = async (isActive: boolean, color: string | null, success: string) => {
    setSaving(true);
    const r = await setNation(nation.id, isActive, color);
    setSaving(false);
    if (!r.ok) report({ tone: 'error', message: r.error });
    else {
      report({ tone: 'success', message: success });
      await onChanged();
    }
  };

  const done = async (r: { ok: true } | { ok: false; error: string }, success: string, alsoPieces = false) => {
    if (!r.ok) {
      report({ tone: 'error', message: r.error });
      return { ok: false };
    }
    report({ tone: 'success', message: success });
    await Promise.all([onChanged(), alsoPieces ? reloadPieces() : undefined]);
    return { ok: true };
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'money', label: 'Money & points' },
    { id: 'pieces', label: `Pieces${pieces ? ` (${pieces.length})` : ''}` },
    { id: 'colour', label: 'Color' },
  ];

  return (
    <div
      className="ap-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="ap-modal" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <div className="ap-modal-head">
          <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1} style={{ color: nationColor(nation.id, chosen), outline: 'none' }}>
            Nation {nation.id}
          </h2>
          <Switch
            checked={nation.is_active}
            disabled={saving}
            label={`Nation ${nation.id} playing`}
            showLabel={nation.is_active ? 'Playing' : 'Not playing'}
            onChange={(on) =>
              void save(on, nation.piece_color, on ? `Nation ${nation.id} is playing.` : `Nation ${nation.id} is no longer playing. Its data is kept.`)
            }
          />
        </div>

        <div className="ap-stats">
          <span className="ap-stat">
            <span>Treasury</span>
            <span className="ap-gold">${fmt(nation.treasury)}</span>
          </span>
          <span className="ap-stat">
            <span>Per interval</span>
            <span className={nation.interval_income >= 0 ? 'ap-pos' : 'ap-neg'}>
              {nation.interval_income >= 0 ? '+' : '−'}${fmt(Math.abs(nation.interval_income))}
            </span>
          </span>
          <span className="ap-stat">
            <span>Points</span>
            <span>{fmt(nation.points)}</span>
          </span>
          <span className="ap-stat">
            <span>Players</span>
            <span>{nation.players}</span>
          </span>
        </div>

        <div className="ap-subtabs" role="tablist" aria-label={`Nation ${nation.id}`}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${id}-tab-${t.id}`}
              aria-controls={`${id}-panel`}
              aria-selected={tab === t.id}
              className="ap-subtab"
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="ap-tabpanel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`}>
          {tab === 'money' && (
            <>
              <ChangeField
                label="Treasury"
                current={nation.treasury}
                rule={TREASURY_RULE}
                optionalReason
                onApply={async (delta, reason) =>
                  done(await changeTreasury(nation.id, delta, reason), `Nation ${nation.id}'s treasury changed.`)
                }
              />
              <ChangeField
                label="Points"
                current={nation.points}
                rule={POINTS_RULE}
                needsReason
                onApply={async (delta, reason) =>
                  done(await changePoints(nation.id, delta, reason), `Nation ${nation.id}'s points changed. The reason is in their feed.`)
                }
              />
            </>
          )}

          {tab === 'pieces' && (
            <PiecesTab
              nationId={nation.id}
              pieces={pieces}
              unitTypes={unitTypes}
              facilityTypes={facilityTypes}
              done={done}
              focusPiece={focusPiece}
            />
          )}

          {tab === 'colour' && (
            <>
              <ColorPicker
                nationId={nation.id}
                value={nation.piece_color}
                chosen={chosen}
                disabled={saving}
                onChange={(color) => void save(nation.is_active, color, `Nation ${nation.id}'s color changed.`)}
              />
              <p className="ap-hint">Every board and leaderboard uses this color.</p>
            </>
          )}
        </div>

        <div className="ap-modal-foot">
          <button type="button" className="ap-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

type Done = (r: { ok: true } | { ok: false; error: string }, success: string, alsoPieces?: boolean) => Promise<{ ok: boolean }>;

function PiecesTab({
  nationId,
  pieces,
  unitTypes,
  facilityTypes,
  done,
  focusPiece,
}: {
  nationId: string;
  pieces: AdminPiece[] | null;
  unitTypes: readonly UnitType[];
  facilityTypes: readonly FacilityType[];
  done: Done;
  focusPiece: PieceRef | null;
}) {
  const [filter, setFilter] = useState<PieceFilter>('all');
  const focusKey = focusPiece ? pieceKey(focusPiece) : null;
  const [open, setOpen] = useState<string | null>(focusKey);
  // Bring the piece asked for into view once the list has it (it may be far down a long list).
  const focusRowRef = useRef<HTMLButtonElement>(null);
  const focusListed = focusKey !== null && pieces !== null && pieces.some((p) => pieceKey(p) === focusKey);
  useEffect(() => {
    if (focusListed) focusRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focusListed]);
  const [addType, setAddType] = useState('');
  const [addCount, setAddCount] = useState('1');
  // Tabled types are not part of this game (the server refuses them) — the same list Make a change
  // offers. This list had been missed when facilities were tabled (2026-12-15).
  const inPlayUnits = typesInPlay(unitTypes);
  const inPlayFacilities = typesInPlay(facilityTypes);
  const typeOptions = [...inPlayUnits.map((u) => u.unit_type), ...inPlayFacilities.map((f) => f.facility_type)];
  const chosenType = addType || typeOptions[0] || '';

  if (pieces === null) return <p className="ap-empty">Loading pieces…</p>;
  const shown = pieces.filter((p) => filter === 'all' || p.kind === filter);

  return (
    <>
      {focusKey !== null && !focusListed && (
        <p className="ap-hint">The piece that was hit is no longer on the board, so there is no health to put back.</p>
      )}
      <div className="ap-row ap-row-center" style={{ marginBottom: 10 }}>
        <select className="ap-select" aria-label="Show pieces" value={filter} onChange={(e) => setFilter(e.target.value as PieceFilter)}>
          <option value="all">All pieces</option>
          <option value="facility">Facilities</option>
          <option value="unit">Units</option>
          <option value="settlement">Settlements</option>
        </select>
      </div>

      {shown.length === 0 ? (
        <p className="ap-empty">No pieces here yet.</p>
      ) : (
        <div className="ap-pieces">
          {shown.map((p) => {
            const key = pieceKey(p);
            const isOpen = open === key;
            const held = heldResources(p.resources).filter((r) => r.amount > 0);
            return (
              <div key={key}>
                <button
                  type="button"
                  className="ap-piece-row"
                  aria-expanded={isOpen}
                  ref={key === focusKey ? focusRowRef : undefined}
                  onClick={() => setOpen(isOpen ? null : key)}
                >
                  <span>
                    <strong>{p.piece_type}</strong> <span className="ap-num-id">#{p.type_id}</span>
                    {groupSizeOf(p) > 1 && (
                      <>
                        {' '}
                        <span className="ap-num-id">×{groupSizeOf(p)}</span>
                      </>
                    )}
                    {p.custom_name && <span className="ap-muted"> “{p.custom_name}”</span>}
                  </span>
                  <span className="ap-piece-meta">
                    Health {p.health ?? '—'}
                    {p.max_health ? `/${p.max_health}` : ''}
                    {held.length > 0 && ` · ${held.slice(0, 3).map((r) => `${r.name} ${fmt(r.amount)}`).join(' · ')}`}
                    {held.length > 3 && ' …'}
                  </span>
                </button>
                {isOpen && <PieceEditor piece={p} nationId={nationId} done={done} />}
              </div>
            );
          })}
        </div>
      )}

      <form
        className="ap-row"
        style={{ marginTop: 14 }}
        onSubmit={async (e) => {
          e.preventDefault();
          const n = Number(addCount);
          if (!Number.isInteger(n) || n < 1 || !chosenType) return;
          const r = await addPieces(chosenType, nationId, n);
          const result = await done(r, `Gave Nation ${nationId} ${n} × ${chosenType}. They are not on the board until placed.`, true);
          if (result.ok) setAddCount('1');
        }}
      >
        <label className="ap-field">
          <span className="ap-label">Add pieces</span>
          <select className="ap-select" value={chosenType} onChange={(e) => setAddType(e.target.value)} aria-label="Piece type to add">
            <optgroup label="Units">
              {inPlayUnits.map((u) => (
                <option key={u.unit_type} value={u.unit_type}>
                  {u.unit_type}
                </option>
              ))}
            </optgroup>
            <optgroup label="Facilities">
              {inPlayFacilities.map((f) => (
                <option key={f.facility_type} value={f.facility_type}>
                  {f.facility_type}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="ap-field">
          <span className="ap-label">How many</span>
          <input className="ap-input" style={{ width: 70 }} type="number" min={1} value={addCount} onChange={(e) => setAddCount(e.target.value)} />
        </label>
        <button type="submit" className="ap-btn">
          Add
        </button>
      </form>
    </>
  );
}

function PieceEditor({ piece, nationId, done }: { piece: AdminPiece; nationId: string; done: Done }) {
  const held = heldResources(piece.resources);
  const [column, setColumn] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const resource = held.find((r) => r.column === column) ?? held.find((r) => r.amount > 0) ?? held[0] ?? null;
  const label = pieceLabel(piece);
  const size = groupSizeOf(piece);
  const memberHealth = size > 1 && piece.max_health ? Math.round(piece.max_health / size) : null;

  return (
    <div className="ap-piece-edit" role="region" aria-label={label}>
      <ChangeField
        label="Health"
        current={piece.health ?? 0}
        rule={healthRuleFor(piece)}
        suffix={piece.max_health ? `of ${piece.max_health}` : undefined}
        onApply={async (delta) => done(await changeHealth(piece, delta), `${label}: health changed.`, true)}
      />
      {size > 1 && (
        <p className="ap-muted" style={{ margin: '0 0 8px' }}>
          A group of {size}: it keeps only the members its health holds
          {memberHealth ? ` (${memberHealth} health each)` : ''}. Taking health away can remove members; adding it back
          never brings them back.
        </p>
      )}
      {resource && (
        <>
          <label className="ap-field" style={{ marginBottom: 8, maxWidth: 260 }}>
            <span className="ap-label">Resource</span>
            <select className="ap-select" value={resource.column} onChange={(e) => setColumn(e.target.value)}>
              {held.map((r) => (
                <option key={r.column} value={r.column}>
                  {r.name} ({fmt(r.amount)})
                </option>
              ))}
            </select>
          </label>
          <ChangeField
            key={resource.column}
            label={resource.name}
            current={resource.amount}
            rule={RESOURCE_RULE}
            onApply={async (delta) => done(await changeResource(piece, resource.column, delta), `${label}: ${resource.name} changed.`, true)}
          />
        </>
      )}
      {confirmRemove ? (
        <div role="group" aria-label="Confirm removal">
          <p style={{ margin: '0 0 2px' }}>Remove {label} from Nation {nationId}? This cannot be undone.</p>
          <RemovalFallout piece={piece} />
          <div className="ap-row ap-row-center" style={{ marginTop: 8 }}>
            <button type="button" className="ap-btn ap-btn-danger" onClick={async () => void done(await removePiece(piece), `Removed ${label}.`, true)}>
              Yes, remove
            </button>
            <button type="button" className="ap-btn" onClick={() => setConfirmRemove(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="ap-btn ap-btn-danger" onClick={() => setConfirmRemove(true)}>
          Remove this piece…
        </button>
      )}
    </div>
  );
}
