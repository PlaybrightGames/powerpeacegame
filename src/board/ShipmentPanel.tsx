import { arrivalIntervalLabel, formatIntervals } from '../lib/gameClock';
import type { BoardPieceRow } from './livePieces';
import type { PlacementStatus } from './placementModel';
import type { RouteCell, RouteChoice } from './shipmentRouting';
import type { Stock } from '../lib/inventory';

/**
 * ShipmentPanel — send cargo from a structure you clicked on the board.
 *
 * The flow the founder specified, in the order they specified it: click the facility you are
 * shipping FROM, say what and on what, click where it should go, pick from the routes that appear,
 * send. Each step only appears once the one before it can be answered, so the panel reads as a
 * sentence rather than a form with half its fields disabled.
 *
 * Two rules are surfaced rather than merely enforced:
 *   - **a carrier has to be standing next to the facility.** Cargo is handed over the fence, so a
 *     structure with nothing adjacent cannot ship, and the panel says that instead of showing an
 *     empty dropdown;
 *   - **the destination is any cell**, a building or bare ground — so it is chosen by clicking the
 *     board, not typed. The panel waits, and reports the cell once it has one.
 *
 * Presentation only: every decision (which carriers qualify, which routes exist, what a refusal
 * says) is made in `shipmentRouting.ts` and handed here. Accessibility follows `PlacementBar`:
 * route choices are real buttons carrying `aria-pressed`, and outcomes are announced — benign ones
 * politely via `role="status"`, failures assertively via `role="alert"`.
 */

/** `195000` → `3m 15s`. Whole seconds: a convoy's ETA is not a stopwatch. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}


/** One line of the manifest being loaded. Amount stays a string: it is a text input mid-edit. */
export interface CargoLine {
  resource: string;
  amount: string;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A line is loadable once it names a resource and a positive amount. */
export function cargoLineReady(line: CargoLine): boolean {
  return line.resource !== '' && Number(line.amount) > 0;
}

export interface ShipmentPanelProps {
  /**
   * What the panel is doing. `ship` loads cargo out of a structure onto a neighbouring carrier;
   * `move` sends a piece somewhere, whether or not it is carrying anything — the founder's
   * "move / re-route" case. The steps that do not apply are not shown rather than disabled: a
   * greyed-out cargo picker on a tank is noise, not information.
   */
  variant?: 'ship' | 'move' | 'deliver';
  /** The piece clicked — a structure when shipping, the unit itself when moving. */
  origin: BoardPieceRow | null;
  /** Carriers standing on a neighbouring cell — the only ones that can be loaded. */
  carriers: readonly BoardPieceRow[];
  selectedCarrierId: number | null;
  onSelectCarrier: (id: number | null) => void;
  /**
   * The number a player knows a piece by — its per-type `type_id` ("Truck 2"), which is what the
   * dashboard shows. Defaults to the board id, which only the database cares about.
   */
  numberFor?: (piece: BoardPieceRow) => number;
  /** DELIVER: who the cargo can go to — buildings, towns or carriers on a neighbouring cell, any nation's. */
  targets?: readonly { key: string; label: string }[];
  selectedTarget?: string | null;
  onSelectTarget?: (key: string | null) => void;

  /**
   * What the origin actually has in store, with amounts — the only resources worth offering. A
   * dropdown of every resource in the game invited shipping copper from a factory holding none,
   * which the server then refused.
   */
  resources: readonly Stock[];
  /** The manifest being built. A shipment may carry SEVERAL resources, so this is a list. */
  cargo: readonly CargoLine[];
  onCargoChange: (cargo: CargoLine[]) => void;

  /** Set once the player clicks a destination cell. */
  destination: RouteCell | null;
  /**
   * Where the destination is, IN WORDS — "next to Tier I Factory #2", "open ground on Planet
   * Magister". Cells are never shown (founder: hidden in all cases).
   */
  destinationNote?: string | null;
  /** Routes on offer between the carrier and that cell, cheapest first. */
  choices: readonly RouteChoice[];
  selectedChoice: number | null;
  onSelectChoice: (index: number) => void;

  onSend: () => void;
  /**
   * Contract debts this exact delivery could pay off, when there are any. Present only on a
   * `deliver`, and only when the cargo going to that nation actually matches something owed — so
   * the settle button appears exactly when it means something and is absent the rest of the time.
   */
  settle?: { contractIds: number[]; owed: number } | null;
  /** Deliver AND credit the named contract (`deliver_for_contract`) rather than just unloading. */
  onSendForContract?: (contractId: number) => void;
  onCancel: () => void;
  status: PlacementStatus | null;
  busy: boolean;
  /** Length of one interval, so travel time can be quoted in the game's own unit. */
  /** The interval now running, for "arrives interval N". Null before game state arrives. */
  /** The game's current time as a fractional interval (`gameTime()`). */
  nowInterval: number;
}

const PANEL_ID = 'board-shipment-panel';

export function ShipmentPanel({
  variant = 'ship',
  origin,
  carriers,
  selectedCarrierId,
  onSelectCarrier,
  numberFor = (piece) => piece.id,
  targets = [],
  selectedTarget = null,
  onSelectTarget = () => {},
  resources,
  cargo,
  onCargoChange,
  destination,
  destinationNote = null,
  choices,
  selectedChoice,
  onSelectChoice,
  onSend,
  settle = null,
  onSendForContract,
  onCancel,
  status,
  busy,
  nowInterval,
}: ShipmentPanelProps) {
  if (!origin) return null;

  const moving = variant === 'move';
  const delivering = variant === 'deliver';
  const verb = moving ? 'Move' : delivering ? 'Deliver from' : 'Ship from';
  const originLabel = `${origin.type_key ?? origin.kind} #${numberFor(origin)}`;
  const loadable = cargo.filter(cargoLineReady);
  const canSend =
    !busy &&
    (delivering
      ? // Delivering needs something to hand over and someone next door to take it.
        selectedTarget !== null && loadable.length > 0
      : destination !== null &&
        selectedChoice !== null &&
        // Moving needs nothing loaded and no carrier chosen — the piece IS the carrier.
        (moving || (selectedCarrierId !== null && loadable.length > 0)));

  const setLine = (i: number, patch: Partial<CargoLine>) =>
    onCargoChange(cargo.map((line, n) => (n === i ? { ...line, ...patch } : line)));

  return (
    <div style={WRAP} id={PANEL_ID} role="group" aria-label={`${verb} ${originLabel}`}>
      <div style={HEADER}>
        <h2 style={TITLE}>
          {verb} {originLabel}
        </h2>
        <button type="button" style={CLOSE} onClick={onCancel} aria-label={moving ? 'Cancel move' : delivering ? 'Cancel delivery' : 'Cancel shipment'}>
          ×
        </button>
      </div>

      <div style={BODY}>
        {/* ── 1. what ─────────────────────────────────────────────────────── */}
        {!moving && (<>
        {/* A shipment can carry SEVERAL resources — the manifest is a list, not one field. The
            first line becomes `create_shipment`; each further line is an `add_shipment_resource`
            call against the shipment it minted. */}
        <label style={LABEL} id="ship-cargo-label">
          Cargo
        </label>
        <div role="group" aria-labelledby="ship-cargo-label" style={{ display: 'grid', gap: 4 }}>
          {cargo.map((line, i) => (
            <div key={i} style={ROW}>
              <select
                aria-label={`Resource ${i + 1}`}
                style={{ ...FIELD, flex: 1 }}
                value={line.resource}
                onChange={(e) => setLine(i, { resource: e.target.value })}
              >
                <option value="">{resources.length > 0 ? 'Choose a resource…' : 'Nothing in storage'}</option>
                {resources.map((s) => (
                  <option key={s.resource} value={s.resource}>
                    {s.resource}: {s.amount.toLocaleString()}
                  </option>
                ))}
              </select>
              <input
                aria-label={`Amount ${i + 1}`}
                type="number"
                min={1}
                max={resources.find((s) => s.resource === line.resource)?.amount}
                style={{ ...FIELD, width: 78 }}
                value={line.amount}
                onChange={(e) => setLine(i, { amount: e.target.value })}
              />
              {cargo.length > 1 && (
                <button
                  type="button"
                  style={CLOSE}
                  aria-label={`Remove cargo line ${i + 1}`}
                  onClick={() => onCargoChange(cargo.filter((_, n) => n !== i))}
                >
                  ×
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            style={ADD}
            onClick={() => onCargoChange([...cargo, { resource: '', amount: '1' }])}
          >
            + Add another resource
          </button>
        </div>

        {delivering ? (
          <>
            {/* ── 2. to whom ─────────────────────────────────────────────────── */}
            <label style={LABEL} htmlFor="ship-target">
              Deliver to
            </label>
            {targets.length === 0 ? (
              <p style={NOTE} role="status">
                Nothing next to it to deliver to. Park it beside a building, a town or another carrier.
              </p>
            ) : (
              <select
                id="ship-target"
                style={FIELD}
                value={selectedTarget ?? ''}
                onChange={(e) => onSelectTarget(e.target.value === '' ? null : e.target.value)}
              >
                <option value="">Choose who receives it…</option>
                {targets.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            )}
          </>
        ) : (
          <>
        {/* ── 2. on what ──────────────────────────────────────────────────── */}
        <label style={LABEL} htmlFor="ship-carrier">
          Carrier
        </label>
        {carriers.length === 0 ? (
          <p style={NOTE} role="status">
            No carrier is standing next to this {origin.kind}. Move a truck, barge or transport onto
            an adjacent cell to load it.
          </p>
        ) : (
          <select
            id="ship-carrier"
            style={FIELD}
            value={selectedCarrierId ?? ''}
            onChange={(e) => onSelectCarrier(e.target.value === '' ? null : Number(e.target.value))}
          >
            <option value="">Choose a carrier…</option>
            {carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.type_key} #{numberFor(c)}
              </option>
            ))}
          </select>
        )}

          </>
        )}
        </>)}

        {!delivering && (
          <>
        {/* ── 3. where to ─────────────────────────────────────────────────── */}
        <label style={LABEL}>Destination</label>
        <p style={NOTE} role="status">
          {destination
            ? capitalize(destinationNote ?? 'open ground')
            : 'Click any cell on the board — a building or open ground.'}
        </p>

        {/* ── 4. which way ────────────────────────────────────────────────── */}
        {choices.length > 0 && (
          <>
            <label style={LABEL} id="ship-routes-label">
              Route
            </label>
            <div role="group" aria-labelledby="ship-routes-label" style={{ display: 'grid', gap: 4 }}>
              {choices.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  style={{ ...CHOICE, ...(selectedChoice === i ? CHOICE_ON : null) }}
                  aria-pressed={selectedChoice === i}
                  onClick={() => onSelectChoice(i)}
                >
                  <span>
                    {i === 0 ? 'Fastest' : `Alternative ${i}`} · {c.cells.length} cells
                  </span>
                  <span style={CHOICE_META}>
                    {formatIntervals(c.intervals)} · arrives{' '}
                    {arrivalIntervalLabel(nowInterval + c.intervals)}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

          </>
        )}

        {delivering && settle && settle.contractIds.length > 0 ? (
          <>
            <p style={NOTE}>
              {`You owe this nation ${settle.owed} of what you are carrying.`}
            </p>
            {/* One button per contract rather than a picker: there are rarely more than two or
                three open with the same nation, and a button says what it will do. */}
            {settle.contractIds.map((id) => (
              <button
                key={id}
                type="button"
                style={{ ...SEND, ...(canSend ? null : SEND_OFF) }}
                onClick={() => onSendForContract?.(id)}
                disabled={!canSend}
              >
                {busy ? 'Delivering…' : `Deliver & settle contract #${id}`}
              </button>
            ))}
            <button
              type="button"
              style={{ ...SEND, ...SEND_PLAIN, ...(canSend ? null : SEND_OFF) }}
              onClick={onSend}
              disabled={!canSend}
            >
              {busy ? 'Delivering…' : 'Deliver — not for a contract'}
            </button>
          </>
        ) : (
          <button type="button" style={{ ...SEND, ...(canSend ? null : SEND_OFF) }} onClick={onSend} disabled={!canSend}>
            {busy ? (delivering ? 'Delivering…' : 'Sending…') : delivering ? 'Deliver' : 'Send'}
          </button>
        )}

        {status && (
          <p
            style={{ ...NOTE, color: status.tone === 'error' ? '#ff9a9a' : TEXT_DIM }}
            role={status.tone === 'error' ? 'alert' : 'status'}
            aria-live={status.tone === 'error' ? 'assertive' : 'polite'}
          >
            {status.message}
          </p>
        )}
      </div>
    </div>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
// Local palette copy, matching the convention in PlacementBar/LivePieceLegend: the board's chrome
// deliberately stays out of the global stylesheet.
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0';
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';

/**
 * Bottom-left, NOT top-left — and this is load-bearing.
 *
 * `BoardLayer` mounts the whole board at `zIndex: 0` and paints the dashboard chrome above it in
 * its own stacking context, on purpose. Anything the board puts under that chrome is visible but
 * unclickable: the panel rendered perfectly at `top: 70` and every control in it was dead, because
 * the dashboard's nav was catching the clicks. `PlacementBar` has always lived bottom-right for the
 * same reason, whether or not that was ever written down.
 *
 * So board chrome belongs in the bottom band, clear of the host's. `bottom: 150` clears the live
 * piece legend beneath it, and the height is capped so a long manifest scrolls inside the panel
 * rather than growing up into the nav and losing its own header to it.
 */
const WRAP: React.CSSProperties = {
  position: 'absolute',
  bottom: 150,
  left: 26,
  width: 300,
  // Floored: on a short viewport `calc(100vh - 260px)` collapses the panel to nothing.
  maxHeight: 'max(220px, calc(100vh - 260px))',
  overflowY: 'auto',
  borderRadius: 10,
  background: 'rgba(10,14,20,0.92)',
  border: '1px solid rgba(255,255,255,0.12)',
  backdropFilter: 'blur(6px)',
  fontFamily: FONT,
  color: TEXT,
  // The board's chrome lives in a pointer-TRANSPARENT layer so clicks fall through to the planet;
  // every interactive panel has to opt back in, exactly as PlacementBar does. Without this line
  // nothing in here is clickable — not the close button, not the route choices, not Send.
  pointerEvents: 'auto',
};

const HEADER: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '10px 12px',
  borderBottom: '1px solid rgba(255,255,255,0.09)',
};

const TITLE: React.CSSProperties = { margin: 0, fontSize: 12.5, fontWeight: 600 };

/**
 * Big enough to hit. The first version was an 18px glyph with 2px of padding — about ten pixels
 * wide, which reads as "the close button is broken" and fails WCAG 2.5.8's 24px minimum target.
 * Size is set explicitly rather than left to the glyph.
 */
const CLOSE: React.CSSProperties = {
  background: 'none',
  border: 'none',
  color: TEXT_DIM,
  fontSize: 17,
  lineHeight: 1,
  cursor: 'pointer',
  width: 28,
  height: 28,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 6,
  flex: '0 0 auto',
};

const BODY: React.CSSProperties = { padding: '10px 12px 12px', display: 'grid', gap: 6 };

const LABEL: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: TEXT_DIM,
  letterSpacing: '0.02em',
  textTransform: 'uppercase',
};

const ROW: React.CSSProperties = { display: 'flex', gap: 6 };

const FIELD: React.CSSProperties = {
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.14)',
  borderRadius: 6,
  color: TEXT,
  fontSize: 12.5,
  padding: '5px 7px',
  fontFamily: FONT,
};

const NOTE: React.CSSProperties = { margin: 0, fontSize: 11.5, color: TEXT_DIM, lineHeight: 1.4 };

const CHOICE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 2,
  background: 'rgba(255,255,255,0.05)',
  border: '1px solid rgba(255,255,255,0.14)',
  borderRadius: 6,
  color: TEXT,
  fontSize: 12,
  padding: '6px 8px',
  cursor: 'pointer',
  textAlign: 'left',
  fontFamily: FONT,
};

const CHOICE_ON: React.CSSProperties = {
  background: 'rgba(42,111,176,0.35)',
  borderColor: 'rgba(120,180,240,0.7)',
};

const CHOICE_META: React.CSSProperties = { fontSize: 11, color: TEXT_DIM };

const SEND: React.CSSProperties = {
  marginTop: 4,
  background: '#2a6fb0',
  border: '1px solid rgba(255,255,255,0.2)',
  borderRadius: 6,
  color: '#fff',
  fontSize: 12.5,
  fontWeight: 600,
  padding: '7px 10px',
  cursor: 'pointer',
  fontFamily: FONT,
};

const ADD: React.CSSProperties = {
  background: 'none',
  border: '1px dashed rgba(255,255,255,0.22)',
  borderRadius: 6,
  color: TEXT_DIM,
  fontSize: 11.5,
  padding: '4px 8px',
  cursor: 'pointer',
  fontFamily: FONT,
};

const SEND_OFF: React.CSSProperties = { background: 'rgba(255,255,255,0.08)', color: TEXT_DIM, cursor: 'not-allowed' };
/** The "just unload it" twin of SEND: same shape, no accent, so the contract button leads. */
const SEND_PLAIN: React.CSSProperties = { background: 'rgba(255,255,255,0.10)', color: '#e8e8e8' };
