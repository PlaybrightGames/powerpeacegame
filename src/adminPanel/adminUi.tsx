/**
 * adminUi.tsx — the small pieces the host page is built from, so it works one way everywhere: the
 * same change control, the same status line, the same colour picker, the same on/off switch.
 */
import { useId, useState } from 'react';
import { formatChange, previewChange, type ChangeRule } from '../lib/adminAdjust';
import { NATION_PALETTE, colorTakenBy, paletteEntry, type ChosenColors } from '../lib/nationPalette';
import { nationColors } from '../styleConstants';

export interface AdminStatus {
  tone: 'success' | 'error' | 'notice';
  message: string;
}

/**
 * The page's one status line. Errors are announced assertively (role="alert"); success and
 * notices politely, so a stream of confirmations never interrupts the host.
 */
export function StatusLine({ status, onDismiss }: { status: AdminStatus | null; onDismiss: () => void }) {
  if (!status) return <div role="status" aria-live="polite" />;
  return (
    <div role={status.tone === 'error' ? 'alert' : 'status'} className={`ap-status ap-status-${status.tone}`}>
      <span>
        {status.tone === 'error' && <strong>Error: </strong>}
        {status.message}
      </span>
      <button type="button" className="ap-link" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString('en-US');

export interface ChangeFieldProps {
  /** What is being changed, e.g. "Treasury" or "Steel". */
  label: string;
  current: number;
  rule: ChangeRule;
  /** Shown after the current value, e.g. "of 10". */
  suffix?: string;
  /** Points need a reason: it is what the nation reads in its feed. */
  needsReason?: boolean;
  /** Treasury may take an optional reason, kept in the host's change log. */
  optionalReason?: boolean;
  disabled?: boolean;
  /** Apply the change. Resolves with the result; the field clears itself on success. */
  onApply: (delta: number, reason: string) => Promise<{ ok: boolean }>;
}

/**
 * "Change treasury · now $1,000" → type a change → see the result → Apply. Every +/- adjustment in
 * the nation window uses it (founder decision, 2026-12-13: show current, type a change).
 */
export function ChangeField({ label, current, rule, suffix, needsReason, optionalReason, disabled, onApply }: ChangeFieldProps) {
  const id = useId();
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const preview = previewChange(current, text, rule);
  const reasonMissing = !!needsReason && reason.trim() === '';
  const canApply = preview.kind === 'ok' && !reasonMissing && !busy && !disabled;
  const lower = label.toLowerCase();

  const apply = async () => {
    if (preview.kind !== 'ok' || reasonMissing) return;
    setBusy(true);
    const result = await onApply(preview.delta, reason);
    setBusy(false);
    if (result.ok) {
      setText('');
      setReason('');
    }
  };

  return (
    <form
      className="ap-change"
      onSubmit={(e) => {
        e.preventDefault();
        void apply();
      }}
    >
      <div className="ap-label" id={`${id}-label`} style={{ marginBottom: 4 }}>
        Change {lower} · now {fmt(current)}
        {suffix ? ` ${suffix}` : ''}
      </div>
      <div className="ap-row ap-row-center">
        <input
          className="ap-input ap-input-num"
          inputMode="numeric"
          placeholder="+ or -"
          value={text}
          disabled={disabled}
          aria-label={`Change ${lower} by`}
          aria-describedby={`${id}-preview`}
          aria-invalid={preview.kind === 'invalid'}
          onChange={(e) => setText(e.target.value)}
        />
        {(needsReason || optionalReason) && (
          <input
            className="ap-input"
            style={{ flex: '1 1 12em' }}
            placeholder={needsReason ? 'Reason (shown in the nation’s feed)' : 'Reason (optional, for your log)'}
            value={reason}
            disabled={disabled}
            aria-label={needsReason ? `Reason for the ${lower} change` : `Reason for the ${lower} change (optional)`}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
        <button type="submit" className="ap-btn ap-btn-primary" disabled={!canApply}>
          {busy ? 'Applying…' : 'Apply'}
        </button>
      </div>
      <p id={`${id}-preview`} className={`ap-preview ${preview.kind === 'invalid' ? 'ap-preview-bad' : ''}`} aria-live="polite">
        {preview.kind === 'ok' && (
          <>
            {fmt(current)} {formatChange(preview.delta)} → <strong>{fmt(preview.result)}</strong>
            {reasonMissing ? ' · add a reason' : ''}
          </>
        )}
        {preview.kind === 'invalid' && preview.message}
      </p>
    </form>
  );
}

/** An on/off switch drawn over a real checkbox, so keyboard and screen reader get the native control. */
export function Switch({
  checked,
  onChange,
  label,
  showLabel,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The accessible name, e.g. "Nation C playing". */
  label: string;
  /** Visible text beside the switch; omit in a table, where the column header says it. */
  showLabel?: string;
  disabled?: boolean;
}) {
  return (
    <label className="ap-switch">
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className="ap-switch-track" aria-hidden="true" />
      {showLabel && <span aria-hidden="true">{showLabel}</span>}
    </label>
  );
}

export interface ColorPickerProps {
  nationId: string;
  /** This nation's chosen colour, or null for its default. */
  value: string | null;
  /** Every nation's chosen colour — a colour another nation has is offered but disabled. */
  chosen: ChosenColors;
  onChange: (color: string | null) => void;
  disabled?: boolean;
}

/**
 * The curated palette as swatches (native radios underneath). A color another nation has is dimmed
 * AND crossed out — the X is the cue that survives color blindness (founder, 2026-12-14); the
 * radio's name says who has it.
 */
export function ColorPicker({ nationId, value, chosen, onChange, disabled }: ColorPickerProps) {
  const name = useId();
  const current = paletteEntry(value);
  return (
    <fieldset className="ap-swatches" disabled={disabled}>
      <legend className="ap-label" style={{ marginBottom: 8 }}>
        Color · {value ? current?.name ?? value : 'Default'}
      </legend>
      <label title={`Default (${nationColors[nationId] ?? 'grey'})`}>
        <input
          type="radio"
          className="ap-swatch-input"
          name={name}
          checked={value === null}
          onChange={() => onChange(null)}
          aria-label="Default color"
        />
        <span className="ap-swatch" style={{ background: nationColors[nationId] ?? '#888' }} />
      </label>
      {NATION_PALETTE.map((c) => {
        const takenBy = colorTakenBy(c.hex, chosen, nationId);
        return (
          <label key={c.hex} title={takenBy ? `${c.name} — used by Nation ${takenBy}` : c.name}>
            <input
              type="radio"
              className="ap-swatch-input"
              name={name}
              value={c.hex}
              checked={value?.toLowerCase() === c.hex}
              disabled={!!takenBy}
              onChange={() => onChange(c.hex)}
              aria-label={takenBy ? `${c.name}, used by Nation ${takenBy}` : c.name}
            />
            <span className="ap-swatch" style={{ background: c.hex }} />
          </label>
        );
      })}
    </fieldset>
  );
}
