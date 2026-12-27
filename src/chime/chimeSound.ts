import { CHIME_NOTES, CHIME_VOLUME, type ChimeKind } from './chimeRules';

/**
 * Plays the chime with the Web Audio API — a synthesised bell, so there is no sound file to download.
 *
 * Browsers will not play sound until the person has interacted with the page, so the AudioContext is
 * created (or resumed) on their first click or key press ({@link unlockChimeAudio}). A chime that
 * comes before that is skipped silently rather than queued.
 */
let ctx: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor: typeof AudioContext | undefined =
    globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  return ctx;
}

/** Call from a user gesture: makes later chimes audible. Safe to call often. */
export function unlockChimeAudio(): void {
  const c = audioContext();
  if (c && c.state === 'suspended') void c.resume().catch(() => {});
}

export function playChime(kind: ChimeKind): void {
  const c = audioContext();
  if (!c || c.state !== 'running') return;
  const start = c.currentTime + 0.02;
  for (const note of CHIME_NOTES[kind]) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.value = note.freq;
    const t = start + note.at;
    // A bell: a quick rise, then a long fade.
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(CHIME_VOLUME, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + note.length);
    osc.connect(gain).connect(c.destination);
    osc.start(t);
    osc.stop(t + note.length + 0.05);
  }
}
