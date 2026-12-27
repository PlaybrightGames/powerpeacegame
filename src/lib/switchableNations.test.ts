import { describe, it, expect } from 'vitest';
import { switchableNations } from './switchableNations';

describe('switchableNations', () => {
  const scores = [
    { id: 'C', isactive: true },
    { id: 'A', isactive: true },
    { id: 'Z', isactive: false },
    { id: 'K', isactive: null },
  ];

  it('offers only the playing nations, in order', () => {
    expect(switchableNations(scores, 'A')).toEqual([
      { id: 'A', playing: true },
      { id: 'C', playing: true },
    ]);
  });

  it('keeps the nation the host is on, even when it is not playing', () => {
    expect(switchableNations(scores, 'Z')).toEqual([
      { id: 'A', playing: true },
      { id: 'C', playing: true },
      { id: 'Z', playing: false },
    ]);
  });

  it('copes with no scores yet', () => {
    expect(switchableNations(undefined, 'B')).toEqual([{ id: 'B', playing: false }]);
  });
});
