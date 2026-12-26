import { useRef } from 'react';
import { DELETED_CELL, type CellTerrain } from '../lib/cellLabels';
import type { PaintLayer } from '../lib/cellPaint';
import { MAX_BRUSH_RADIUS } from '../lib/cellPaint';
import {
  NATION_IDS,
  PAINTABLE_TERRAINS,
  TERRAIN_LABEL,
  TERRAIN_SWATCH,
  DELETED_SWATCH,
  UNCLAIMED_SWATCH,
  ownerSwatch,
  saveSummary,
} from './cellPaintStyle';

/**
 * CellPaintPanel — the HOST's tool for painting every cell's terrain and owner by hand.
 *
 * Holds no state and does no I/O: the board owns the label drafts, the undo history and the save.
 * That keeps it renderable and checkable in jsdom, like `PlacementBar`.
 *
 * How the host uses it: click a planet to start editing it, pick Terrain or Owners, pick a value,
 * then click cells (Brush) or click inside an area (Fill). Save writes that planet; Export downloads
 * every planet's labels as a file to keep with the art.
 */

export type PaintTool = 'brush' | 'fill';

export interface PaintStatus {
  tone: 'success' | 'error' | 'notice';
  message: string;
}

export interface CellPaintPanelProps {
  /** The planet being edited, or null before the host has clicked one. */
  planetName: string | null;
  /** Cells that differ from what is saved. */
  changes: number;
  /** Whether this planet has EVER been saved for the art on screen. */
  everSaved: boolean;
  /** The art changed since these labels were painted (same key, different picture). */
  artChanged: boolean;
  layer: PaintLayer;
  onLayerChange: (layer: PaintLayer) => void;
  terrain: CellTerrain;
  onTerrainChange: (terrain: CellTerrain) => void;
  owner: string | null;
  onOwnerChange: (owner: string | null) => void;
  tool: PaintTool;
  onToolChange: (tool: PaintTool) => void;
  radius: number;
  onRadiusChange: (radius: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  saving: boolean;
  onExport: () => void;
  /** Receives the TEXT of the file the host picked. */
  onImport: (text: string) => void;
  /** Resets ONLY the layer being painted: terrain back to the art, or every owner cleared. */
  onStartOver: () => void;
  status: PaintStatus | null;
  onClose: () => void;
  /** The host's nation colours, so the owner swatches match the board. */
  chosenColors?: Readonly<Record<string, string>>;
  /**
   * Read-only: whether the server holds each planet's cell heights for the art on screen (line of
   * sight, R3-5). Heights ship as migrations from the art step (`tools/bake-heights.ts`), never from
   * here — so this only reports.
   */
  heights?: readonly PaintStatus[];
}


/** A picked file's text. FileReader rather than `Blob.text()`, which not every runtime has. */
function readText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

const BRUSH_SIZES = Array.from({ length: MAX_BRUSH_RADIUS + 1 }, (_, r) => r);
const brushSizeLabel = (r: number) => (r === 0 ? '1 cell' : `${1 + 3 * r * (r + 1)} cells`);

export function CellPaintPanel(props: CellPaintPanelProps) {
  const {
    planetName,
    changes,
    everSaved,
    artChanged,
    layer,
    terrain,
    owner,
    tool,
    radius,
    status,
    heights = [],
  } = props;
  const fileRef = useRef<HTMLInputElement>(null);
  const editing = planetName !== null;

  return (
    <section aria-label="Paint cells" style={PANEL_STYLE}>
      <div style={HEADER_STYLE}>
        <span>Paint cells · host</span>
        <button type="button" onClick={props.onClose} style={SMALL_BTN} aria-label="Stop painting cells">
          Done
        </button>
      </div>

      <div style={BODY_STYLE}>
        <p style={PLANET_STYLE}>
          {editing ? (
            <>
              <strong>{planetName}</strong>
              <span style={DIM}> · {saveSummary(changes, everSaved)}</span>
            </>
          ) : (
            <span style={DIM}>Click a planet to start painting it.</span>
          )}
        </p>
        {editing && artChanged && (
          <p role="note" style={WARN_STYLE}>
            This planet&rsquo;s art has changed since it was painted. Check the cells before saving.
          </p>
        )}

        <fieldset style={FIELDSET}>
          <legend style={LEGEND}>Paint</legend>
          <div style={ROW}>
            {(['terrain', 'owner'] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={layer === l}
                onClick={() => props.onLayerChange(l)}
                style={toggle(layer === l)}
              >
                {l === 'terrain' ? 'Terrain' : 'Owners'}
              </button>
            ))}
          </div>
        </fieldset>

        {layer === 'terrain' ? (
          <fieldset style={FIELDSET}>
            <legend style={LEGEND}>Terrain</legend>
            <div style={GRID_4}>
              {PAINTABLE_TERRAINS.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={terrain === t}
                  onClick={() => props.onTerrainChange(t)}
                  style={toggle(terrain === t)}
                >
                  <span aria-hidden="true" style={chip(TERRAIN_SWATCH[t])} />
                  {TERRAIN_LABEL[t]}
                </button>
              ))}
            </div>
            {/* Founder, 2026-12-25: remove the cells that hang off a planet's edge. Saving takes any
                piece standing on a deleted cell off the board; painting a terrain back restores it. */}
            <button
              type="button"
              aria-pressed={terrain === DELETED_CELL}
              onClick={() => props.onTerrainChange(DELETED_CELL)}
              style={{ ...toggle(terrain === DELETED_CELL), width: '100%', marginTop: 6 }}
            >
              <span aria-hidden="true" style={chip(DELETED_SWATCH)} />
              Delete cell
            </button>
            {terrain === DELETED_CELL && (
              <p style={HINT}>
                A deleted cell leaves the board: nothing can move, build or stand on it. Saving takes
                any piece on it off the board. Paint a terrain on it to bring it back.
              </p>
            )}
          </fieldset>
        ) : (
          <fieldset style={FIELDSET}>
            <legend style={LEGEND}>Owner</legend>
            <button
              type="button"
              aria-pressed={owner === null}
              onClick={() => props.onOwnerChange(null)}
              style={{ ...toggle(owner === null), width: '100%', marginBottom: 6 }}
            >
              <span aria-hidden="true" style={chip(UNCLAIMED_SWATCH)} />
              Unclaimed
            </button>
            <div style={GRID_6}>
              {NATION_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={owner === id}
                  aria-label={`Nation ${id}`}
                  onClick={() => props.onOwnerChange(id)}
                  style={toggle(owner === id)}
                >
                  <span aria-hidden="true" style={chip(ownerSwatch(id, props.chosenColors))} />
                  {id}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset style={FIELDSET}>
          <legend style={LEGEND}>Tool</legend>
          <div style={ROW}>
            <button type="button" aria-pressed={tool === 'brush'} onClick={() => props.onToolChange('brush')} style={toggle(tool === 'brush')}>
              Brush
            </button>
            <button type="button" aria-pressed={tool === 'fill'} onClick={() => props.onToolChange('fill')} style={toggle(tool === 'fill')}>
              Fill area
            </button>
          </div>
          {tool === 'brush' ? (
            <div style={{ ...ROW, marginTop: 6 }} role="group" aria-label="Brush size">
              {BRUSH_SIZES.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={radius === r}
                  onClick={() => props.onRadiusChange(r)}
                  style={toggle(radius === r)}
                >
                  {brushSizeLabel(r)}
                </button>
              ))}
            </div>
          ) : (
            <p style={HINT}>Repaints every connected cell that matches the one you click.</p>
          )}
        </fieldset>

        <div style={ROW}>
          <button type="button" onClick={props.onUndo} disabled={!props.canUndo} style={SMALL_BTN}>
            Undo
          </button>
          <button type="button" onClick={props.onRedo} disabled={!props.canRedo} style={SMALL_BTN}>
            Redo
          </button>
          <button type="button" onClick={props.onStartOver} disabled={!editing} style={SMALL_BTN}>
            {layer === 'terrain' ? 'Reset terrain to art' : 'Clear all owners'}
          </button>
        </div>

        <button
          type="button"
          onClick={props.onSave}
          disabled={!editing || props.saving}
          style={SAVE_STYLE}
        >
          {props.saving ? 'Saving…' : editing ? `Save ${planetName}` : 'Save'}
        </button>

        <div style={ROW}>
          <button type="button" onClick={props.onExport} style={SMALL_BTN}>
            Export file
          </button>
          <button type="button" onClick={() => fileRef.current?.click()} style={SMALL_BTN}>
            Import file
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            aria-label="Import a cell-label file"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) props.onImport(await readText(file));
            }}
          />
        </div>

        {heights.length > 0 && (
          <section aria-label="Cell heights" style={{ display: 'grid', gap: 2 }}>
            <p style={{ ...DIM, margin: 0 }}>Cell heights (line of sight) — set by the art step, not painted:</p>
            <ul style={{ margin: 0, paddingLeft: 16, display: 'grid', gap: 2 }}>
              {heights.map((h, i) => (
                <li key={i} style={{ ...statusStyle(h), fontSize: 12 }}>
                  {h.message}
                </li>
              ))}
            </ul>
          </section>
        )}

        <p role="status" aria-live="polite" style={statusStyle(status)}>
          {status?.message ?? ''}
        </p>
      </div>
    </section>
  );
}

// ── Styles ───────────────────────────────────────────────────────────────────
// The placement panel's look: dark glass, hairline borders, text at ≥4.5:1 on the panel.
const TEXT = '#e7ecf2';
const TEXT_DIM = '#a3b0bf';
const ACCENT = '#5ec2ff';

const PANEL_STYLE: React.CSSProperties = {
  position: 'absolute',
  bottom: 20,
  right: 68, // clears the 38px settings button + its 20px gutter, as PlacementBar does
  width: 300,
  maxHeight: 'calc(100vh - 140px)',
  overflowY: 'auto',
  background: 'rgba(13, 17, 23, 0.94)',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 5,
  color: TEXT,
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif',
  fontSize: 12.5,
  pointerEvents: 'auto',
  zIndex: 3,
};

const HEADER_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '9px 14px',
  borderBottom: '1px solid rgba(255,255,255,0.1)',
  fontWeight: 600,
  letterSpacing: 0.2,
};

const BODY_STYLE: React.CSSProperties = { padding: '11px 14px 13px', display: 'grid', gap: 10 };
const PLANET_STYLE: React.CSSProperties = { margin: 0 };
const DIM: React.CSSProperties = { color: TEXT_DIM };
const WARN_STYLE: React.CSSProperties = {
  margin: 0,
  padding: '6px 8px',
  borderRadius: 4,
  background: 'rgba(214,166,92,0.14)',
  border: '1px solid rgba(214,166,92,0.5)',
  color: '#f0d4a6',
};
const FIELDSET: React.CSSProperties = { margin: 0, padding: 0, border: 'none', minWidth: 0 };
const LEGEND: React.CSSProperties = {
  padding: 0,
  marginBottom: 5,
  color: TEXT_DIM,
  fontSize: 11,
  textTransform: 'uppercase',
  letterSpacing: 0.6,
};
const ROW: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6 };
const GRID_4: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 };
const GRID_6: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 4 };
const HINT: React.CSSProperties = { margin: '6px 0 0', color: TEXT_DIM };

const BTN_BASE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 8px',
  fontSize: 12,
  lineHeight: 1.1,
  borderRadius: 4,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const SMALL_BTN: React.CSSProperties = {
  ...BTN_BASE,
  color: TEXT,
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.18)',
};

function toggle(on: boolean): React.CSSProperties {
  return {
    ...BTN_BASE,
    color: TEXT,
    background: on ? 'rgba(94,194,255,0.18)' : 'rgba(255,255,255,0.04)',
    border: `1px solid ${on ? ACCENT : 'rgba(255,255,255,0.16)'}`,
    fontWeight: on ? 600 : 400,
  };
}

function chip(color: string): React.CSSProperties {
  return {
    display: 'inline-block',
    width: 10,
    height: 10,
    borderRadius: 2,
    background: color,
    border: '1px solid rgba(255,255,255,0.35)',
    flex: 'none',
  };
}

const SAVE_STYLE: React.CSSProperties = {
  ...BTN_BASE,
  width: '100%',
  padding: '8px 10px',
  fontSize: 13,
  fontWeight: 600,
  color: '#07121d',
  background: ACCENT,
  border: `1px solid ${ACCENT}`,
};

function statusStyle(status: PaintStatus | null): React.CSSProperties {
  const color =
    status?.tone === 'error' ? '#ff9a92' : status?.tone === 'success' ? '#8fe0c9' : TEXT_DIM;
  return { margin: 0, minHeight: 16, color };
}
