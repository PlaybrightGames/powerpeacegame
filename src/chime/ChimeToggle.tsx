import type { CSSProperties } from 'react';
import { setChimeEnabled, useChimeEnabled } from './chimePreference';
import { unlockChimeAudio } from './chimeSound';

/**
 * The speaker button that mutes / unmutes the end-of-interval chime on this device. A toggle button
 * (aria-pressed), named for what it controls; the icon is decoration.
 */
export function ChimeToggle({ className, style }: { className?: string; style?: CSSProperties }) {
  const on = useChimeEnabled();
  return (
    <button
      type="button"
      className={className}
      style={style}
      aria-pressed={on}
      aria-label="Interval chime"
      title={on ? 'Interval chime is on: click to mute' : 'Interval chime is muted: click to turn it on'}
      onClick={() => {
        if (!on) unlockChimeAudio();
        setChimeEnabled(!on);
      }}
    >
      <span aria-hidden="true">{on ? '🔊' : '🔇'}</span>
    </button>
  );
}
