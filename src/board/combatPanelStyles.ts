/**
 * combatPanelStyles — the look shared by the board's combat panels (Launch, Attack, Incoming
 * missiles). A copy of the MilitaryPickerPanel / ShipmentPanel palette: the board's chrome
 * deliberately stays out of the global stylesheet. Every text colour is at least 4.5:1 on the
 * panel surface (WCAG 2.1 AA 1.4.3), and every control is at least 24px tall (2.5.8).
 *
 * Every panel opts back into pointer events: the dashboard chrome above the board is
 * pointer-events:none, and without this every control would be visible and dead.
 */
import type { CSSProperties } from 'react';

export const TEXT = '#e7ecf2';
export const TEXT_DIM = '#94a1b0';
/** Refusals and errors — 7.9:1 on the panel. */
export const TEXT_ERROR = '#ff9a9a';
/** An in-range verdict — 10.6:1 on the panel. */
export const TEXT_OK = '#8fe3a5';
/** An out-of-range verdict — 11.9:1 on the panel. */
export const TEXT_WARN = '#ffd27a';
export const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif';

/** The bottom band beside the legend, where every other board panel sits. */
export const PANEL: CSSProperties = {
  position: 'absolute',
  bottom: 150,
  left: 26,
  width: 320,
  // Floored: on a short viewport `calc(100vh - 260px)` collapses the panel to nothing.
  maxHeight: 'max(220px, calc(100vh - 260px))',
  overflowY: 'auto',
  borderRadius: 10,
  background: 'rgba(10,14,20,0.92)',
  border: '1px solid rgba(255,255,255,0.12)',
  backdropFilter: 'blur(6px)',
  fontFamily: FONT,
  color: TEXT,
  pointerEvents: 'auto',
};

export const HEADER: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '10px 12px',
  borderBottom: '1px solid rgba(255,255,255,0.09)',
};

export const TITLE: CSSProperties = { margin: 0, fontSize: 12.5, fontWeight: 600 };

/** 28px square: WCAG 2.5.8 wants at least 24, and a glyph-sized button reads as broken. */
export const CLOSE: CSSProperties = {
  background: 'none',
  border: 'none',
  color: TEXT_DIM,
  fontSize: 17,
  lineHeight: 1,
  cursor: 'pointer',
  width: 28,
  height: 28,
  flex: '0 0 auto',
};

export const BODY: CSSProperties = { padding: '10px 12px 12px', display: 'grid', gap: 8 };

export const NOTE: CSSProperties = { margin: 0, fontSize: 11.5, color: TEXT_DIM, lineHeight: 1.4 };

export const LINE: CSSProperties = { margin: 0, fontSize: 12.5, color: TEXT, lineHeight: 1.4 };

export const FIELDSET: CSSProperties = {
  margin: 0,
  padding: '6px 8px 8px',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 6,
  display: 'grid',
  gap: 4,
};

export const LEGEND: CSSProperties = {
  padding: '0 4px',
  fontSize: 11,
  fontWeight: 600,
  color: TEXT_DIM,
  letterSpacing: '0.02em',
  textTransform: 'uppercase',
};

/** A whole row at least 24px tall, so the radio is an easy target (WCAG 2.5.8). */
export const OPTION_ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 26 };

export const RADIO: CSSProperties = { margin: 0, width: 16, height: 16, flex: '0 0 auto' };

export const OPTION_LABEL: CSSProperties = { fontSize: 12.5, color: TEXT, cursor: 'pointer' };

export const BUTTON_ROW: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap' };

const BUTTON: CSSProperties = {
  minHeight: 30,
  padding: '7px 10px',
  borderRadius: 6,
  fontFamily: FONT,
  fontSize: 12.5,
  cursor: 'pointer',
};

/** The control that writes something, so it is the one that looks like it. */
export const CONFIRM: CSSProperties = {
  ...BUTTON,
  flex: 2,
  fontWeight: 600,
  color: '#07121d',
  background: '#5ec2ff',
  border: '1px solid #5ec2ff',
};

export const CANCEL: CSSProperties = {
  ...BUTTON,
  flex: 1,
  color: TEXT_DIM,
  background: 'rgba(255,255,255,0.06)',
  border: '1px solid rgba(255,255,255,0.18)',
};

/** A verdict's colour: in range, out of range. */
export const verdictColor = (ok: boolean): string => (ok ? TEXT_OK : TEXT_WARN);
