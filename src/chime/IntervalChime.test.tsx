import { render } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const playChime = vi.fn();
vi.mock('./chimeSound', () => ({ playChime: (k: string) => playChime(k), unlockChimeAudio: () => {} }));
vi.mock('../GameContext', () => ({ useGameData: vi.fn() }));

import { IntervalChime } from './IntervalChime';
import { setChimeEnabled } from './chimePreference';
import { useGameData } from '../GameContext';
import type { Mock } from 'vitest';
const mockUseGameData = useGameData as unknown as Mock;

const clock = (cycle: number, interval: number, profile: unknown = { id: 'u' }) =>
  mockUseGameData.mockReturnValue({ gameState: { cycle, interval }, profile });

beforeEach(() => {
  playChime.mockReset();
  localStorage.clear();
});

describe('IntervalChime', () => {
  it('is silent when the page opens, then chimes as intervals and cycles end', () => {
    clock(3, 38);
    const { rerender } = render(<IntervalChime />);
    expect(playChime).not.toHaveBeenCalled();
    clock(3, 39);
    rerender(<IntervalChime />);
    expect(playChime).toHaveBeenLastCalledWith('interval');
    clock(4, 40);
    rerender(<IntervalChime />);
    expect(playChime).toHaveBeenLastCalledWith('cycle');
    expect(playChime).toHaveBeenCalledTimes(2);
  });

  it('stays quiet when muted on this device', () => {
    setChimeEnabled(false);
    clock(3, 38);
    const { rerender } = render(<IntervalChime />);
    clock(3, 39);
    rerender(<IntervalChime />);
    expect(playChime).not.toHaveBeenCalled();
  });

  it('stays quiet for someone not signed in', () => {
    clock(3, 38, null);
    const { rerender } = render(<IntervalChime />);
    clock(3, 39, null);
    rerender(<IntervalChime />);
    expect(playChime).not.toHaveBeenCalled();
  });
});
