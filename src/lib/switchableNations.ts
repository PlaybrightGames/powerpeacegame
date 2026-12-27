/**
 * The nations the host's "Switch nation" dropdown offers (dashboard top bar): only the ones that are
 * playing (founder, 2026-12-26 — "the drop down of nations that already exists should be limited to
 * the nations that are turned on"). Switching nation is also how the host places a nation's pieces
 * on the board before the game starts.
 *
 * The nation the host is on now is always kept, even if it is not playing, so the dropdown still
 * shows where they are rather than silently showing another letter.
 */
export function switchableNations(
  nationScores: readonly { id: string; isactive: boolean | null }[] | null | undefined,
  current: string | null | undefined,
): { id: string; playing: boolean }[] {
  const playing = new Set((nationScores ?? []).filter((n) => n.isactive).map((n) => n.id));
  const ids = new Set(playing);
  if (current) ids.add(current);
  return [...ids].sort().map((id) => ({ id, playing: playing.has(id) }));
}
