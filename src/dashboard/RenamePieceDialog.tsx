import { useEffect, useId, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { classifyRpcMessage } from '../lib/rpcStatus';
import { PIECE_NAME_MAX, cleanPieceName } from '../lib/pieceNames';
import '../styles/economyStyles.css';

/**
 * Name one of your pieces: a facility (a Military Base or HQ included) or a unit. Playtest notes:
 * "Players can set custom names for facilities and military bases", then units too (2026-12-14).
 *
 * Writes through `rename_piece`, the server function that checks the piece is yours. Saving an
 * empty box clears the name, so the piece goes back to its "Copper Mine #3" / "Tank #2" label.
 */
export interface RenamePieceDialogProps {
  kind: 'facility' | 'unit';
  /** The piece's `global_id`. */
  id: number;
  /** Its current name, if it has one. */
  customName: string | null | undefined;
  /** The generated label it goes back to without a name: "Military Base #2", "Tank #2". */
  typeLabel: string;
  onClose: () => void;
  /** Called after a successful save, to re-read the game data. */
  onSaved: () => Promise<void> | void;
}

export function RenamePieceDialog({ kind, id: pieceId, customName, typeLabel, onClose, onSaved }: RenamePieceDialogProps) {
  const id = useId();
  const [text, setText] = useState(customName ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const shownName = customName?.trim() || typeLabel;

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = async (value: string) => {
    const clean = cleanPieceName(value);
    if (!clean.ok) {
      setError(clean.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('rename_piece', {
        p_kind: kind,
        p_id: pieceId,
        p_name: clean.name ?? '',
      });
      if (rpcError) setError(rpcError.message);
      else if (classifyRpcMessage(data) === 'error') setError(String(data).replace(/^CRITICAL ERROR:\s*/, ''));
      else {
        await onSaved();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <h4 id={`${id}-title`}>Rename {shownName}</h4>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(text);
          }}
        >
          <div className="input-group">
            <label htmlFor={`${id}-name`}>Name</label>
            <input
              ref={inputRef}
              id={`${id}-name`}
              type="text"
              value={text}
              maxLength={PIECE_NAME_MAX}
              placeholder={typeLabel}
              aria-describedby={`${id}-help`}
              aria-invalid={error !== null}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <p id={`${id}-help`} className="sub-text" style={{ margin: '6px 0 0' }}>
            Up to {PIECE_NAME_MAX} characters. Leave it empty to go back to &ldquo;{typeLabel}&rdquo;.
          </p>
          {error && (
            <p role="alert" style={{ color: '#ff8a80', margin: '8px 0 0' }}>
              {error}
            </p>
          )}
          <div className="modal-actions" style={{ marginTop: '15px' }}>
            {customName?.trim() && (
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => void save('')}>
                Remove name
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
