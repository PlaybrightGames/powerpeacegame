import { useState } from 'react';
import type { BoardSettings } from './boardSettings';

/**
 * Display-settings panel for the `/board` view.
 *
 * A single unobtrusive control that expands to hold "how the board looks"
 * toggles (camera spin, background, labels). Styled to match the board's
 * situation-display instrument language — a crisp hairline-framed panel with
 * labelled rows and segmented controls, no rounded card, no tracked-uppercase
 * headings, no raw range slider. Presentational: it renders the current
 * `settings` and reports changes via `onChange`; persistence lives in
 * `boardSettings.ts`.
 */

interface SettingsMenuProps {
  settings: BoardSettings;
  /** Report a partial change (e.g. `{ spinSpeed: 0 }`). */
  onChange: (patch: Partial<BoardSettings>) => void;
  /**
   * Put the camera back on the whole board. The board remembers where you left it, so without a
   * way out one close-up became the view it opened on: "it is very difficult to see all the
   * planets at once" (founder, 2026-12-02).
   */
  onResetView?: () => void;
  /**
   * Opens the host's cell-painting tool. Pass it ONLY for the host: absent, the row is not drawn,
   * so a player never sees a control the server would refuse anyway.
   */
  onPaintCells?: () => void;
  /**
   * The host's switch for their own board controls (founder, 2026-12-17). Pass it ONLY for the
   * host: absent, the row is not drawn.
   */
  showAdminControls?: boolean;
}

// Discrete spin rates. `Slow` matches the persisted default (0.2) so a preset is
// always the active one; `Fast` preserves the full range the old slider allowed.
const SPIN_PRESETS: { label: string; value: number }[] = [
  { label: 'Off', value: 0 },
  { label: 'Slow', value: 0.2 },
  { label: 'Normal', value: 0.4 },
  { label: 'Fast', value: 0.8 },
];

const PANEL_ID = 'board-settings-panel';

export function SettingsMenu({ settings, onChange, onResetView, onPaintCells, showAdminControls }: SettingsMenuProps) {
  const [open, setOpen] = useState(false);

  return (
    <div style={WRAP_STYLE}>
      {/* Always in the DOM (id stays valid for aria-controls); display:none when
          closed removes it from view and the accessibility tree. */}
      <div
        id={PANEL_ID}
        role="group"
        aria-label="Display settings"
        style={{ ...PANEL_STYLE, display: open ? 'block' : 'none' }}
      >
        <div style={HEADER_STYLE}>Display</div>
        <div style={BODY_STYLE}>
          {onResetView && (
            <Row label="View">
              <button type="button" onClick={onResetView} style={ACTION_BTN_STYLE}>
                Reset view
              </button>
            </Row>
          )}
          {showAdminControls && (
            <Row label="Admin">
              <Segmented
                label="Admin controls"
                options={[
                  { label: 'On', value: true },
                  { label: 'Off', value: false },
                ]}
                value={settings.adminControls}
                onSelect={(v) => onChange({ adminControls: v })}
              />
            </Row>
          )}
          {onPaintCells && (
            <Row label="Host">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onPaintCells();
                }}
                style={ACTION_BTN_STYLE}
              >
                Paint cells
              </button>
            </Row>
          )}
          <Row label="Camera">
            <Segmented
              label="Camera spin"
              options={SPIN_PRESETS}
              value={settings.spinSpeed}
              onSelect={(v) => onChange({ spinSpeed: v })}
            />
          </Row>
          <Row label="Borders">
            <Segmented
              label="Nation borders"
              options={[
                { label: 'Show', value: true },
                { label: 'Hide', value: false },
              ]}
              value={settings.showBorders}
              onSelect={(v) => onChange({ showBorders: v })}
            />
          </Row>
          <Row label="Backdrop">
            <Segmented
              label="Background"
              options={[
                { label: 'Space', value: true },
                { label: 'Black', value: false },
              ]}
              value={settings.showStars}
              onSelect={(v) => onChange({ showStars: v })}
            />
          </Row>
          {/* One tri-state control: clock with the gauge ring, clock alone, or
              hidden. Drives the two persisted booleans behind the scenes. */}
          <Row label="Timer">
            <Segmented
              label="Interval clock"
              options={[
                { label: 'Gauge', value: 'gauge' },
                { label: 'Plain', value: 'plain' },
                { label: 'Hide', value: 'hide' },
              ]}
              value={!settings.showClock ? 'hide' : settings.showGauge ? 'gauge' : 'plain'}
              onSelect={(v) =>
                onChange(
                  v === 'hide'
                    ? { showClock: false }
                    : v === 'gauge'
                      ? { showClock: true, showGauge: true }
                      : { showClock: true, showGauge: false },
                )
              }
            />
          </Row>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={PANEL_ID}
        aria-label="Display settings"
        style={TOGGLE_STYLE}
      >
        <SlidersIcon />
      </button>
    </div>
  );
}

/** A settings row: a quiet label on the left, its control on the right. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={ROW_STYLE}>
      <span aria-hidden="true" style={ROW_LABEL_STYLE}>
        {label}
      </span>
      {children}
    </div>
  );
}

/** A segmented control: mutually-exclusive options divided by hairlines. */
function Segmented<T extends string | number | boolean>({
  label,
  options,
  value,
  onSelect,
}: {
  label: string;
  options: { label: string; value: T }[];
  value: T;
  onSelect: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} style={SEG_GROUP_STYLE}>
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.label}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(o.value)}
            style={{
              ...SEG_BTN_STYLE,
              ...(i > 0 ? SEG_DIVIDER_STYLE : null),
              ...(active ? SEG_ACTIVE_STYLE : null),
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Simple sliders glyph (inline SVG — deliberately not an emoji icon). */
function SlidersIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <line x1="4" y1="8" x2="20" y2="8" />
      <circle cx="9" cy="8" r="2.4" fill="#0c0f14" />
      <line x1="4" y1="16" x2="20" y2="16" />
      <circle cx="15" cy="16" r="2.4" fill="#0c0f14" />
    </svg>
  );
}

// ── Styles — matches the board's neutral situation-display chrome ─────────────
const TEXT = '#e7ecf2';
const TEXT_DIM = '#94a1b0';
const HAIRLINE = 'rgba(255,255,255,0.09)';
const ACCENT = 'rgba(79, 191, 166, 0.16)'; // the board's live-signal teal, muted

const FONT =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';

const WRAP_STYLE: React.CSSProperties = {
  position: 'absolute',
  // Above the piece panel, which shares this corner and is painted later in the DOM — without this
  // the expanded panel opens UNDERNEATH it and its controls cannot be clicked at all.
  zIndex: 2,
  bottom: 20,
  right: 20,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: 9,
  pointerEvents: 'auto',
  fontFamily: FONT,
};

const PANEL_STYLE: React.CSSProperties = {
  width: 300,
  background: 'rgba(13, 17, 23, 0.94)',
  border: `1px solid ${HAIRLINE}`,
  borderRadius: 5,
  boxShadow: '0 14px 34px rgba(0,0,0,0.55)',
  overflow: 'hidden',
};

const HEADER_STYLE: React.CSSProperties = {
  padding: '10px 14px 9px',
  borderBottom: `1px solid ${HAIRLINE}`,
  color: TEXT,
  fontSize: 12.5,
  fontWeight: 600,
  letterSpacing: '0.01em',
};

const BODY_STYLE: React.CSSProperties = {
  padding: '13px 14px 14px',
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

const ROW_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 14,
};

const ROW_LABEL_STYLE: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  color: TEXT_DIM,
  letterSpacing: '0.01em',
};

/** A one-shot action, not a state — bordered like a segmented control, but never "active". */
const ACTION_BTN_STYLE: React.CSSProperties = {
  padding: '5px 10px',
  fontSize: 11.5,
  fontWeight: 500,
  lineHeight: 1,
  color: TEXT,
  background: 'rgba(255,255,255,0.045)',
  border: `1px solid ${HAIRLINE}`,
  borderRadius: 4,
  cursor: 'pointer',
  fontFamily: FONT,
};

const SEG_GROUP_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  border: `1px solid ${HAIRLINE}`,
  borderRadius: 4,
  overflow: 'hidden',
  background: 'rgba(255,255,255,0.015)',
};

const SEG_BTN_STYLE: React.CSSProperties = {
  padding: '5px 9px',
  fontSize: 11.5,
  fontWeight: 500,
  lineHeight: 1,
  color: TEXT_DIM,
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  fontFamily: FONT,
};

const SEG_DIVIDER_STYLE: React.CSSProperties = {
  borderLeft: `1px solid ${HAIRLINE}`,
};

const SEG_ACTIVE_STYLE: React.CSSProperties = {
  background: ACCENT,
  color: TEXT,
  fontWeight: 600,
};

const TOGGLE_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 38,
  height: 38,
  color: TEXT_DIM,
  background: 'rgba(13, 17, 23, 0.94)',
  border: `1px solid ${HAIRLINE}`,
  borderRadius: 4,
  cursor: 'pointer',
  boxShadow: '0 6px 18px rgba(0,0,0,0.45)',
};
