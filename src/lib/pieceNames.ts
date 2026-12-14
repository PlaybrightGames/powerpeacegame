/**
 * What a player's piece is called on screen.
 *
 * Players can name their facilities (Military Bases and HQs are facilities too) and their units.
 * The name lives in `facilities.custom_name` / `units.custom_name`; null means "never named", and
 * the screen shows the generated label ("Copper Mine #3", "Tank #2") instead. The only way to set
 * it is the `rename_piece` RPC, which checks the piece is yours and applies the same rules as
 * {@link cleanPieceName}: trimmed, blank clears it, at most {@link PIECE_NAME_MAX} characters.
 */

/** Must match the cap in `rename_piece` (supabase migration 20260817232000_custom_piece_names). */
export const PIECE_NAME_MAX = 60;

export interface NameableFacility {
  facility_type: string | null;
  type_id: number | string | null;
  custom_name?: string | null;
}

/** The generated label, which never changes: "Military Base #2". */
export function facilityTypeLabel(f: NameableFacility): string {
  return `${f.facility_type ?? 'Facility'} #${f.type_id ?? '?'}`;
}

/** The player's name for it if they gave one, otherwise the generated label. */
export function facilityName(f: NameableFacility): string {
  return f.custom_name?.trim() || facilityTypeLabel(f);
}

/**
 * For lists and pickers, where a bare name would not say which piece it is:
 * "Fort Ada (Military Base #2)", or just "Military Base #2" when it has no name.
 */
export function facilityNameWithType(f: NameableFacility): string {
  const name = f.custom_name?.trim();
  return name ? `${name} (${facilityTypeLabel(f)})` : facilityTypeLabel(f);
}

export interface NameableUnit {
  unit_type: string | null;
  type_id: number | string | null;
  custom_name?: string | null;
}

/** The generated label, which never changes: "Tank #2". */
export function unitTypeLabel(u: NameableUnit): string {
  return `${u.unit_type ?? 'Unit'} #${u.type_id ?? '?'}`;
}

/** The player's name for it if they gave one, otherwise the generated label. */
export function unitName(u: NameableUnit): string {
  return u.custom_name?.trim() || unitTypeLabel(u);
}

/** "Old Ironsides (Tank #2)", or just "Tank #2" when it has no name. */
export function unitNameWithType(u: NameableUnit): string {
  const name = u.custom_name?.trim();
  return name ? `${name} (${unitTypeLabel(u)})` : unitTypeLabel(u);
}

/**
 * The unit a shipment is riding on, for "Currently on: …". The shipment row only carries the
 * unit's type and global id, so the unit is looked up; when it is not in the list (not loaded, or
 * gone) the type is shown with `missing` in place of its number, as these lines always did.
 */
export function carrierName(
  unitType: string | null,
  carrier: NameableUnit | null | undefined,
  missing: string,
): string {
  return carrier ? unitNameWithType(carrier) : `${unitType ?? 'Unit'} #${missing}`;
}

export type CleanName = { ok: true; name: string | null } | { ok: false; error: string };

/** What the server will store: trimmed text, or null (clear the name) when blank. */
export function cleanPieceName(input: string): CleanName {
  const name = input.trim();
  if (name === '') return { ok: true, name: null };
  if (name.length > PIECE_NAME_MAX) return { ok: false, error: `Names can be at most ${PIECE_NAME_MAX} characters.` };
  return { ok: true, name };
}
