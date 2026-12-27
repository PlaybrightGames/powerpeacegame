import { describe, it, expect } from 'vitest';
import { cleanPresetName, presetNameProblem, presetSummaryLine, presetSavedLine, PRESET_NAME_MAX } from './presets';

const existing = [{ id: 1, name: 'Standard 12' }, { id: 2, name: 'Duel' }];

describe('preset names', () => {
  it('are trimmed and spaces collapsed, like the server', () => {
    expect(cleanPresetName('  Standard   twelve ')).toBe('Standard twelve');
  });
  it('must be given, short enough, and unique ignoring case', () => {
    expect(presetNameProblem('   ', existing)).toBe('Give the preset a name.');
    expect(presetNameProblem('x'.repeat(PRESET_NAME_MAX + 1), existing)).toMatch(/80 characters/);
    expect(presetNameProblem(' standard 12 ', existing)).toBe('A preset called "standard 12" already exists. Pick another name.');
    expect(presetNameProblem('Three-way', existing)).toBeNull();
  });
  it('a preset may keep its own name when renamed', () => {
    expect(presetNameProblem('STANDARD 12', existing, 1)).toBeNull();
    expect(presetNameProblem('Duel', existing, 1)).not.toBeNull();
  });
});

describe('preset descriptions', () => {
  it('summarise what a preset holds', () => {
    expect(presetSummaryLine({ nations_playing: 12, settlements: 57, facilities: 330, units: 1, painted_cells: 3100 }))
      .toBe('12 nations playing · 57 settlements · 330 facilities · 1 unit · 3,100 painted cells');
    expect(presetSummaryLine(null)).toBe('');
  });
  it('date every preset from the server and say who saved it', () => {
    // Shown in the host's own time zone; midday UTC is the same date almost everywhere.
    expect(presetSavedLine({ saved_at: '2026-12-27T12:00:00Z', saved_by: 'host' }, 'en-GB')).toMatch(/^Saved 2[67] Dec 2026, \d{1,2}:\d{2} [ap]m by host$/i);
    expect(presetSavedLine({ saved_at: '2026-12-27T05:48:00Z', saved_by: null }, 'en-GB')).not.toMatch(/by/);
  });
});
