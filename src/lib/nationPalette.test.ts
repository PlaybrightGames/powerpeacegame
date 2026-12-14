import { describe, it, expect } from 'vitest';
import {
  NATION_PALETTE,
  NO_NATION_COLOR,
  OWN_ROW_BACKGROUND,
  chosenColorsFrom,
  colorDistance,
  colorTakenBy,
  contrastRatio,
  nationColor,
  paletteEntry,
} from './nationPalette';
import { nationColors } from '../styleConstants';

// The dark surfaces nation colours are drawn on: the panels, the leaderboard (and its highlighted
// own-nation row), the board chrome.
const DARK_BACKGROUNDS = ['#0d1117', '#111111', '#0b0f14', OWN_ROW_BACKGROUND];

describe('NATION_PALETTE', () => {
  it('offers enough colours for every one of the 26 nations, with room to choose', () => {
    expect(NATION_PALETTE.length).toBeGreaterThanOrEqual(26 + 10);
  });

  it('is #rrggbb lowercase, with unique colours and unique names', () => {
    for (const c of NATION_PALETTE) expect(c.hex).toMatch(/^#[0-9a-f]{6}$/); // the DB check, too
    expect(new Set(NATION_PALETTE.map((c) => c.hex)).size).toBe(NATION_PALETTE.length);
    expect(new Set(NATION_PALETTE.map((c) => c.name)).size).toBe(NATION_PALETTE.length);
  });

  it('is readable as text on every dark surface (WCAG AA, 4.5:1)', () => {
    for (const c of NATION_PALETTE) {
      for (const bg of DARK_BACKGROUNDS) {
        expect(contrastRatio(c.hex, bg), `${c.name} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('never offers two colours that look alike', () => {
    for (let i = 0; i < NATION_PALETTE.length; i++) {
      for (let j = i + 1; j < NATION_PALETTE.length; j++) {
        const [a, b] = [NATION_PALETTE[i], NATION_PALETTE[j]];
        expect(colorDistance(a.hex, b.hex), `${a.name} vs ${b.name}`).toBeGreaterThanOrEqual(0.07);
      }
    }
  });
});

describe('colour maths', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('measures no distance between a colour and itself, and a lot between black and white', () => {
    expect(colorDistance('#53bbfe', '#53bbfe')).toBe(0);
    expect(colorDistance('#000000', '#ffffff')).toBeCloseTo(1, 2);
  });
});

describe('nationColor', () => {
  it('uses the host\'s choice, then the default, then neutral', () => {
    expect(nationColor('A', { A: '#f1498d' })).toBe('#f1498d');
    expect(nationColor('A', {})).toBe(nationColors.A);
    expect(nationColor('A')).toBe(nationColors.A);
    expect(nationColor(null)).toBe(NO_NATION_COLOR);
    expect(nationColor('??')).toBe(NO_NATION_COLOR);
  });

  it('reads the choices from the shared nation_scores rows, skipping nations without one', () => {
    expect(
      chosenColorsFrom([
        { id: 'A', piece_color: '#f1498d' },
        { id: 'B', piece_color: null },
        { id: 'C' },
      ]),
    ).toEqual({ A: '#f1498d' });
    expect(chosenColorsFrom(undefined)).toEqual({});
  });
});

describe('paletteEntry / colorTakenBy', () => {
  it('names a palette colour, whatever its case', () => {
    expect(paletteEntry('#F1498D')?.name).toBe('Deep Rose');
    expect(paletteEntry('#123456')).toBeNull();
    expect(paletteEntry(null)).toBeNull();
  });

  it('says which other nation has a colour, never the nation asking', () => {
    const chosen = { A: '#f1498d', B: '#53bbfe' };
    expect(colorTakenBy('#53BBFE', chosen, 'A')).toBe('B');
    expect(colorTakenBy('#53bbfe', chosen, 'B')).toBeNull();
    expect(colorTakenBy('#ffffff', chosen, 'A')).toBeNull();
  });
});
