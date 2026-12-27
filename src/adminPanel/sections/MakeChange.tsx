import { useEffect, useId, useState } from 'react';
import {
  HEALTH_RULE,
  POINTS_RULE,
  RESOURCE_RULE,
  TREASURY_RULE,
  formatChange,
  groupAfterHealth,
  heldResources,
  hostNationOrder,
  pieceLabel,
  previewChange,
  type ChangeRule,
} from '../../lib/adminAdjust';
import type { FacilityType, HostingCompat, UnitType } from '../../types';
import { typesInPlay } from '../../lib/tabledTypes';
import {
  addCombo,
  addPieces,
  addSettlement,
  fetchSettlementSuggestions,
  changeHealth,
  changePoints,
  changeResource,
  changeTreasury,
  removePiece,
  type AdminPiece,
  type NationOverview,
} from '../adminApi';
import type { AdminStatus } from '../adminUi';
import { comboChoices, militaryBases, ridersText, type ComboChoice } from '../comboChoices';
import { isMilitaryClass } from '../../lib/militaryState';
import { useLoadoutManifest } from '../useLoadoutManifest';
import { useMeasuredWidth } from '../useMeasuredWidth';
import { RemovalFallout } from '../RemovalFallout';
import { pieceKey, usePieces } from '../usePieces';
import {
  SETTLEMENT_RATES,
  fieldValue,
  readSettlementForm,
  settlementTypesFrom,
  type SettlementField,
  type SettlementSuggestions,
} from '../settlementForm';

/**
 * "Make a change" — the one place every change starts (founder, 2026-12-13: the old page had
 * everything "right there"; keep that, but make it one consistent way of working).
 *
 * Every kind of change is listed on the left, not hidden in a menu (a plain list — the founder
 * did not want pill buttons). Pick the kind, then the nation (and piece), type an amount, see the
 * result, Apply. When the box is too narrow for two columns the list becomes a dropdown. The server
 * records each change in the host's change log.
 *
 * Add pieces also offers the PRE-ATTACHED combinations the art pack draws (a Battleship with two
 * Cruise Missiles, a Military Base with a Defense Radar…) — founder's rule 1, 2026-12-15: the host
 * may start a nation with combinations; the store can never build one. A combination with a
 * military unit as its host may go straight into one of the nation's Military Bases, stored
 * dormant, instead of waiting unplaced.
 *
 * Add a settlement (founder, 2026-12-26): the host types type, name, health and the 16 consumption
 * rates, which start at the middle value of that type's settlements. It is added unplaced.
 */

/** Below this box width the kind list becomes a dropdown, rather than squeezing the form. */
const KIND_LIST_MIN_PX = 560;

export type ChangeKind = 'treasury' | 'points' | 'storage' | 'health' | 'add' | 'settlement' | 'remove';

const KINDS: { id: ChangeKind; label: string }[] = [
  { id: 'treasury', label: 'Treasury' },
  { id: 'points', label: 'Points' },
  { id: 'storage', label: 'Piece storage' },
  { id: 'health', label: 'Piece health' },
  { id: 'add', label: 'Add pieces' },
  { id: 'settlement', label: 'Add a settlement' },
  { id: 'remove', label: 'Remove a piece' },
];

const KIND_LABEL: Record<AdminPiece['kind'], string> = {
  facility: 'Facilities',
  unit: 'Units',
  settlement: 'Settlements',
};

const fmt = (n: number) => n.toLocaleString('en-US');

/** A combination's value in the Piece type list — prefixed, so it can never read as a type key. */
const COMBO_PREFIX = 'combo:';
const comboValue = (c: ComboChoice) => `${COMBO_PREFIX}${c.key}`;

export interface MakeChangeProps {
  nations: NationOverview[] | null;
  unitTypes: readonly UnitType[];
  facilityTypes: readonly FacilityType[];
  /** Which host carries which rider (`hosting_compat`) — narrows the combinations offered. */
  hostingCompat: readonly HostingCompat[];
  report: (status: AdminStatus) => void;
  /** After a change: re-read the nations and the change log. */
  onChanged: () => Promise<void> | void;
}

export function MakeChange({
  nations,
  unitTypes: allUnitTypes,
  facilityTypes: allFacilityTypes,
  hostingCompat,
  report,
  onChanged,
}: MakeChangeProps) {
  // Tabled types are not part of this game; the server would refuse to build one anyway.
  const unitTypes = typesInPlay(allUnitTypes);
  const facilityTypes = typesInPlay(allFacilityTypes);
  const id = useId();
  const [boxWidth, boxRef] = useMeasuredWidth();
  const [kind, setKind] = useState<ChangeKind>('treasury');
  const [pickedNation, setPickedNation] = useState<string | null>(null);
  const [pickedPiece, setPickedPiece] = useState<string | null>(null);
  const [pickedResource, setPickedResource] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [pieceType, setPieceType] = useState('');
  const [count, setCount] = useState('1');
  const [pickedBase, setPickedBase] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  // Add a settlement: the suggestions (loaded the first time the kind is picked), and what was typed.
  const [suggestions, setSuggestions] = useState<SettlementSuggestions | null>(null);
  const [pickedSettlementType, setPickedSettlementType] = useState('');
  const [settlementName, setSettlementName] = useState('');
  const [typedFields, setTypedFields] = useState<Partial<Record<SettlementField, string>>>({});

  const list = hostNationOrder(nations ?? []);
  const playing = list.filter((n) => n.is_active);
  const notPlaying = list.filter((n) => !n.is_active);
  const nationId = pickedNation ?? playing[0]?.id ?? list[0]?.id ?? null;
  const nation = list.find((n) => n.id === nationId) ?? null;

  // Pre-attached combinations: the art pack's loadouts, narrowed to what the server accepts.
  const { manifest, error: manifestError } = useLoadoutManifest(kind === 'add');
  const combos = comboChoices(manifest, allUnitTypes, allFacilityTypes, hostingCompat);
  const combo = pieceType.startsWith(COMBO_PREFIX) ? (combos.find((c) => comboValue(c) === pieceType) ?? null) : null;
  const typeOptions = [...unitTypes.map((u) => u.unit_type), ...facilityTypes.map((f) => f.facility_type)];
  const chosenType = combo ? '' : (pieceType && !pieceType.startsWith(COMBO_PREFIX) ? pieceType : typeOptions[0] || '');
  // A military unit, or a combination with one as its host, may be stored in one of the nation's
  // bases — even one not on the board yet: the host stocks bases while setting up a game
  // (founder, 2026-12-26; players still cannot store into an unplaced base).
  const chosenIsMilitary = isMilitaryClass(unitTypes.find((u) => u.unit_type === chosenType));
  const offerBase = kind === 'add' && (combo ? combo.storable : chosenIsMilitary);

  const needsPiece = kind === 'storage' || kind === 'health' || kind === 'remove';
  const wantPieces = needsPiece || offerBase;
  const { pieces, reload: reloadPieces } = usePieces(nationId, wantPieces, report);
  const bases = offerBase ? militaryBases(pieces) : [];
  const base = bases.find((b) => String(b.global_id) === pickedBase) ?? null;
  // Storage only lists pieces that hold resources (settlements and facilities).
  const eligible = (pieces ?? []).filter((p) => (kind === 'storage' ? p.resources !== null : true));
  const piece = eligible.find((p) => pieceKey(p) === pickedPiece) ?? eligible[0] ?? null;
  const held = heldResources(piece?.resources);
  const resource = held.find((r) => r.column === pickedResource) ?? held.find((r) => r.amount > 0) ?? held[0] ?? null;

  const wantSuggestions = kind === 'settlement' && suggestions === null;
  useEffect(() => {
    if (!wantSuggestions) return;
    let current = true;
    void fetchSettlementSuggestions().then((r) => {
      if (!current) return;
      if (r.ok) setSuggestions(r.value ?? {});
      else report({ tone: 'error', message: r.error });
    });
    return () => {
      current = false;
    };
  }, [wantSuggestions, report]);
  const settlementTypes = settlementTypesFrom(suggestions);
  const settlementType = settlementTypes.includes(pickedSettlementType) ? pickedSettlementType : (settlementTypes[0] ?? '');
  const suggestion = suggestions?.[settlementType];
  const settlementValue = (f: SettlementField) => fieldValue(f, typedFields, suggestion);
  const typeField = (f: SettlementField, v: string) => setTypedFields((t) => ({ ...t, [f]: v }));


  const pickKind = (next: ChangeKind) => {
    setKind(next);
    setAmount('');
    setReason('');
    setConfirmRemove(false);
  };

  // What the amount changes, its current value, and the rule it must keep.
  let current: number | null = null;
  let rule: ChangeRule = TREASURY_RULE;
  let what = '';
  if (kind === 'treasury' && nation) {
    current = nation.treasury;
    what = 'Treasury';
  } else if (kind === 'points' && nation) {
    current = nation.points;
    rule = POINTS_RULE;
    what = 'Points';
  } else if (kind === 'storage' && resource) {
    current = resource.amount;
    rule = RESOURCE_RULE;
    what = resource.name;
  } else if (kind === 'health' && piece) {
    current = piece.health ?? 0;
    rule = HEALTH_RULE;
    what = 'Health';
  }
  const preview = current === null ? null : previewChange(current, amount, rule);
  // A group keeps only the members its health holds (admin_change_health, 20261216103000).
  const afterGroup = kind === 'health' && piece && preview?.kind === 'ok' ? groupAfterHealth(piece, preview.result) : null;
  const groupLoss = afterGroup && afterGroup.left < afterGroup.size ? afterGroup : null;
  const reasonMissing = kind === 'points' && reason.trim() === '';

  const finish = async (ok: boolean, error: string | undefined, success: string) => {
    if (!ok) {
      report({ tone: 'error', message: error ?? 'The change was refused.' });
      return;
    }
    report({ tone: 'success', message: success });
    setAmount('');
    setReason('');
    setConfirmRemove(false);
    // Re-read the pieces whenever they are listed — a combination adds units to them too.
    await Promise.all([onChanged(), wantPieces ? reloadPieces() : undefined]);
  };

  const apply = async () => {
    if (!nationId || busy) return;
    setBusy(true);
    try {
      if (kind === 'add' && combo) {
        const r = await addCombo(nationId, combo.host, combo.riders, base?.global_id ?? null);
        await finish(
          r.ok,
          r.ok ? undefined : r.error,
          base
            ? `Gave Nation ${nationId} ${combo.label}, stored dormant in ${pieceLabel(base)}.`
            : `Gave Nation ${nationId} ${combo.label}. It is not on the board until placed.`,
        );
        return;
      }
      if (kind === 'add') {
        const n = Number(count);
        if (!Number.isInteger(n) || n < 1 || !chosenType) {
          report({
            tone: 'error',
            message: 'Enter how many pieces to add (1 or more).',
          });
          return;
        }
        const r = await addPieces(chosenType, nationId, n, base?.global_id ?? null);
        await finish(
          r.ok,
          r.ok ? undefined : r.error,
          base
            ? `Gave Nation ${nationId} ${n} × ${chosenType}, stored dormant in ${pieceLabel(base)}.`
            : `Gave Nation ${nationId} ${n} × ${chosenType}. They are not on the board until placed.`,
        );
        return;
      }
      if (kind === 'settlement') {
        const read = readSettlementForm(settlementName, settlementValue);
        if (!read.ok) {
          report({ tone: 'error', message: read.message });
          return;
        }
        const r = await addSettlement(nationId, settlementType, read.args);
        if (r.ok) {
          setSettlementName('');
          setTypedFields({});
        }
        await finish(
          r.ok,
          r.ok ? undefined : r.error,
          `Gave Nation ${nationId} a ${settlementType}, “${read.args.name}”. It is not on the board until placed.`,
        );
        return;
      }
      if (kind === 'remove') {
        if (!piece) return;
        const r = await removePiece(piece);
        await finish(r.ok, r.ok ? undefined : r.error, `Removed ${pieceLabel(piece)} from Nation ${nationId}.`);
        return;
      }
      if (!preview || preview.kind !== 'ok' || reasonMissing) return;
      const delta = preview.delta;
      const after = `${what} ${formatChange(delta)} → ${fmt(preview.result)}`;
      if (kind === 'treasury') {
        const r = await changeTreasury(nationId, delta, reason);
        await finish(r.ok, r.ok ? undefined : r.error, `Nation ${nationId}: ${after}.`);
      } else if (kind === 'points') {
        const r = await changePoints(nationId, delta, reason);
        await finish(r.ok, r.ok ? undefined : r.error, `Nation ${nationId}: ${after}. The reason is in their feed.`);
      } else if (kind === 'storage' && piece && resource) {
        const r = await changeResource(piece, resource.column, delta);
        await finish(r.ok, r.ok ? undefined : r.error, `${pieceLabel(piece)}: ${after}.`);
      } else if (kind === 'health' && piece) {
        const r = await changeHealth(piece, delta);
        await finish(r.ok, r.ok ? undefined : r.error, `${pieceLabel(piece)}: ${after}.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const canApply =
    !busy &&
    !!nationId &&
    (kind === 'add'
      ? !!combo || !!chosenType
      : kind === 'settlement'
        ? !!settlementType && settlementName.trim() !== ''
        : kind === 'remove'
          ? !!piece
          : preview?.kind === 'ok' && !reasonMissing);

  const piecesLoading = needsPiece && pieces === null;
  const wide = boxWidth === 0 || boxWidth >= KIND_LIST_MIN_PX;

  return (
    <section className="ap-make" aria-labelledby={`${id}-title`} ref={boxRef}>
      <h2 id={`${id}-title`}>Make a change</h2>
      <div className={wide ? 'ap-make-grid' : undefined}>
        {wide ? (
          <fieldset className="ap-kind-list">
            <legend className="ap-label">What to change</legend>
            {KINDS.map((k) => (
              <label key={k.id} className="ap-kind-opt">
                <input type="radio" name={`${id}-kind`} value={k.id} checked={kind === k.id} onChange={() => pickKind(k.id)} />
                {k.label}
              </label>
            ))}
          </fieldset>
        ) : (
          <label className="ap-field ap-kind-select">
            <span className="ap-label">What to change</span>
            <select className="ap-select" value={kind} onChange={(e) => pickKind(e.target.value as ChangeKind)}>
              {KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (kind === 'remove' && !confirmRemove) setConfirmRemove(true);
            else void apply();
          }}
        >
          <div className="ap-row">
            <label className="ap-field">
              <span className="ap-label">Nation</span>
              <select
                className="ap-select"
                value={nationId ?? ''}
                onChange={(e) => {
                  setPickedNation(e.target.value);
                  setPickedPiece(null);
                  setPickedResource(null);
                  setPickedBase('');
                  setConfirmRemove(false);
                }}
              >
                {playing.length > 0 && (
                  <optgroup label="Playing">
                    {playing.map((n) => (
                      <option key={n.id} value={n.id}>
                        Nation {n.id}
                      </option>
                    ))}
                  </optgroup>
                )}
                {notPlaying.length > 0 && (
                  <optgroup label="Not playing">
                    {notPlaying.map((n) => (
                      <option key={n.id} value={n.id}>
                        Nation {n.id}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>

            {needsPiece && (
              <label className="ap-field">
                <span className="ap-label">Piece</span>
                <select
                  className="ap-select"
                  value={piece ? pieceKey(piece) : ''}
                  disabled={eligible.length === 0}
                  onChange={(e) => {
                    setPickedPiece(e.target.value);
                    setPickedResource(null);
                    setConfirmRemove(false);
                  }}
                >
                  {piecesLoading && <option value="">Loading…</option>}
                  {!piecesLoading && eligible.length === 0 && <option value="">No pieces</option>}
                  {(['facility', 'unit', 'settlement'] as const).map((k) => {
                    const group = eligible.filter((p) => p.kind === k);
                    if (group.length === 0) return null;
                    return (
                      <optgroup key={k} label={KIND_LABEL[k]}>
                        {group.map((p) => (
                          <option key={pieceKey(p)} value={pieceKey(p)}>
                            {pieceLabel(p)}
                            {p.custom_name ? ` “${p.custom_name}”` : ''}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </label>
            )}

            {kind === 'storage' && (
              <label className="ap-field">
                <span className="ap-label">Resource</span>
                <select
                  className="ap-select"
                  value={resource?.column ?? ''}
                  disabled={held.length === 0}
                  onChange={(e) => setPickedResource(e.target.value)}
                >
                  {held.length === 0 && <option value="">Nothing stored</option>}
                  {held.map((r) => (
                    <option key={r.column} value={r.column}>
                      {r.name} ({fmt(r.amount)})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {kind === 'add' && (
              <>
                <label className="ap-field">
                  <span className="ap-label">Piece type</span>
                  <select
                    className="ap-select"
                    value={combo ? comboValue(combo) : chosenType}
                    onChange={(e) => setPieceType(e.target.value)}
                  >
                    <optgroup label="Units">
                      {unitTypes.map((u) => (
                        <option key={u.unit_type} value={u.unit_type}>
                          {u.unit_type}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Facilities">
                      {facilityTypes.map((f) => (
                        <option key={f.facility_type} value={f.facility_type}>
                          {f.facility_type}
                        </option>
                      ))}
                    </optgroup>
                    {combos.length > 0 && (
                      <optgroup label="Pre-attached combinations">
                        {combos.map((c) => (
                          <option key={c.key} value={comboValue(c)}>
                            {c.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
                {!combo && (
                  <label className="ap-field">
                    <span className="ap-label">How many</span>
                    <input
                      className="ap-input"
                      style={{ width: 80 }}
                      type="number"
                      min={1}
                      value={count}
                      onChange={(e) => setCount(e.target.value)}
                    />
                  </label>
                )}
                {offerBase && (
                  <label className="ap-field">
                    <span className="ap-label">Where it goes</span>
                    <select className="ap-select" value={base ? String(base.global_id) : ''} onChange={(e) => setPickedBase(e.target.value)}>
                      <option value="">Not placed — the nation places it</option>
                      {pieces === null && (
                        <option value="loading" disabled>
                          Loading bases…
                        </option>
                      )}
                      {pieces !== null && bases.length === 0 && (
                        <option value="none" disabled>
                          No Military Base yet
                        </option>
                      )}
                      {bases.map((b) => (
                        // The host may stock a base that is not on the board yet (founder, 2026-12-26).
                        <option key={b.global_id} value={String(b.global_id)}>
                          Stored in {pieceLabel(b)}
                          {b.custom_name ? ` “${b.custom_name}”` : ''}
                          {b.planet_id ? '' : ' (not on the board yet)'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}

            {kind === 'settlement' && (
              <>
                <label className="ap-field">
                  <span className="ap-label">Type</span>
                  <select
                    className="ap-select"
                    value={settlementType}
                    disabled={settlementTypes.length === 0}
                    onChange={(e) => {
                      setPickedSettlementType(e.target.value);
                      setTypedFields({}); // a new type starts from its own suggested numbers
                    }}
                  >
                    {suggestions === null && <option value="">Loading…</option>}
                    {settlementTypes.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ap-field" style={{ flex: '1 1 12em' }}>
                  <span className="ap-label">Name</span>
                  <input
                    className="ap-input"
                    maxLength={60}
                    value={settlementName}
                    onChange={(e) => setSettlementName(e.target.value)}
                  />
                </label>
                <label className="ap-field">
                  <span className="ap-label">Health</span>
                  <input
                    className="ap-input ap-input-num"
                    inputMode="numeric"
                    value={settlementValue('health')}
                    onChange={(e) => typeField('health', e.target.value)}
                  />
                </label>
              </>
            )}

            {current !== null && (
              <label className="ap-field">
                <span className="ap-label">Change by</span>
                <input
                  className="ap-input ap-input-num"
                  inputMode="numeric"
                  placeholder="+ or -"
                  value={amount}
                  aria-describedby={`${id}-preview`}
                  aria-invalid={preview?.kind === 'invalid'}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
            )}

            {(kind === 'treasury' || kind === 'points') && (
              <label className="ap-field" style={{ flex: '1 1 14em' }}>
                <span className="ap-label">{kind === 'points' ? 'Reason (shown in their feed)' : 'Reason (optional)'}</span>
                <input className="ap-input" value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            )}

            {kind === 'remove' ? (
              confirmRemove ? (
                <div className="ap-row ap-row-center" role="group" aria-label="Confirm removal">
                  <button type="submit" className="ap-btn ap-btn-danger" disabled={!canApply}>
                    Yes, remove {piece ? pieceLabel(piece) : ''}
                  </button>
                  <button type="button" className="ap-btn" onClick={() => setConfirmRemove(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button type="submit" className="ap-btn ap-btn-danger" disabled={!canApply}>
                  Remove…
                </button>
              )
            ) : (
              <button type="submit" className="ap-btn ap-btn-primary" style={{ padding: '9px 20px' }} disabled={!canApply}>
                {busy ? 'Applying…' : kind === 'add' || kind === 'settlement' ? 'Add' : 'Apply'}
              </button>
            )}
          </div>

          <p
            id={`${id}-preview`}
            className={`ap-preview ${preview?.kind === 'invalid' ? 'ap-preview-bad' : ''}`}
            aria-live="polite"
          >
            {preview?.kind === 'ok' && current !== null && (
              <>
                {what} {fmt(current)} {formatChange(preview.delta)} → <strong>{fmt(preview.result)}</strong>
                {kind === 'health' && piece?.max_health ? ` of ${piece.max_health}` : ''}
                {groupLoss ? ` · ${groupLoss.size - groupLoss.left} of its ${groupLoss.size} members go` : ''}
                {reasonMissing ? ' · add a reason' : ''}
              </>
            )}
            {preview?.kind === 'invalid' && preview.message}
            {kind === 'add' &&
              nationId &&
              !combo &&
              `Adds ${count || 0} × ${chosenType} to Nation ${nationId}${
                base ? `, stored dormant in ${pieceLabel(base)}.` : '. They are not on the board until placed.'
              }`}
            {kind === 'add' &&
              nationId &&
              combo &&
              `Adds 1 × ${combo.host} with ${ridersText(combo.riders)} attached to Nation ${nationId}${
                base ? `, stored dormant in ${pieceLabel(base)}. It is not on the board.` : '. It is not on the board until placed.'
              }`}
            {kind === 'add' && manifestError && ` ${manifestError}`}
            {kind === 'settlement' &&
              nationId &&
              settlementType &&
              (suggestion && Object.keys(suggestion).length > 0
                ? `Adds a ${settlementType} to Nation ${nationId}, not on the board until placed. The numbers start at the middle of today's ${settlementType}s — change any of them.`
                : `Adds a ${settlementType} to Nation ${nationId}, not on the board until placed. There is no ${settlementType} yet to suggest numbers from.`)}
            {kind === 'remove' && piece && `Removes ${pieceLabel(piece)} from Nation ${nationId}. This cannot be undone.`}
            {kind === 'storage' &&
              !piecesLoading &&
              eligible.length === 0 &&
              `Nation ${nationId} has no facilities or settlements.`}
          </p>
          {kind === 'settlement' && (
            <fieldset className="ap-rate-grid">
              <legend className="ap-label">Uses each cycle</legend>
              {SETTLEMENT_RATES.map((r) => (
                <label key={r.column} className="ap-field">
                  <span className="ap-label">{r.label}</span>
                  <input
                    className="ap-input"
                    inputMode="numeric"
                    value={settlementValue(r.column)}
                    onChange={(e) => typeField(r.column, e.target.value)}
                  />
                </label>
              ))}
            </fieldset>
          )}
          {kind === 'remove' && piece && <RemovalFallout piece={piece} />}
        </form>
      </div>
    </section>
  );
}
