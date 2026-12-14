/**
 * useLinks — the stored trading links, for the board to draw.
 *
 * Links are world state: every nation's links are visible, exactly as every nation's pieces are
 * (`piece_links` has a read-for-authenticated policy). The board draws a line between joined cells,
 * which is the whole UI for the mechanic — nothing goes on the piece cards.
 *
 * Read once per board load and on demand after a write, in the same style as `useCellPainting`.
 * Links are a handful of rows, so this is nothing like the per-interval traffic the free tier has to
 * be careful about.
 */
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';
import type { StoredLink } from './linkLines';

interface LinkRow { id: number; planet_id: string; is_contract_link: boolean }
interface MemberRow { link_id: number; kind: 'facility' | 'settlement'; piece_id: number }

export interface LinksApi {
  /** Every stored link, with its members. */
  links: StoredLink[];
  /** The links on one planet. */
  linksFor: (planetId: string) => StoredLink[];
  /** The link a piece belongs to and how full it is, or null when the piece is free. */
  linkOf: (kind: string, pieceId: number) => { id: number; memberCount: number } | null;
  /** Re-read after a link is made or broken. */
  refresh: () => Promise<void>;
}

export function useLinks(): LinksApi {
  const [links, setLinks] = useState<StoredLink[]>([]);

  /**
   * Fetch and shape the rows. Deliberately pure of state: the effect below then owns the setState,
   * so the write is plainly after the await. Folding the two together made the hooks lint read it as
   * a synchronous setState in an effect, which cascades renders.
   */
  const load = useCallback(async (): Promise<StoredLink[]> => {
    const [{ data: rows, error: linkErr }, { data: members, error: memberErr }] = await Promise.all([
      supabase.from('piece_links').select('id, planet_id, is_contract_link'),
      supabase.from('piece_link_members').select('link_id, kind, piece_id'),
    ]);
    // Say so rather than quietly drawing nothing. The first time this ran against a database the
    // migration had not reached, the board showed no links and gave no clue why -- which reads
    // exactly like "the feature does not work" instead of "the table is not there yet".
    if (linkErr || memberErr) {
      console.warn('[links] could not read trading links:', (linkErr ?? memberErr)?.message);
      return [];
    }
    const byLink = new Map<number, { kind: 'facility' | 'settlement'; pieceId: number }[]>();
    for (const m of (members ?? []) as MemberRow[]) {
      const list = byLink.get(m.link_id) ?? [];
      list.push({ kind: m.kind, pieceId: m.piece_id });
      byLink.set(m.link_id, list);
    }
    return ((rows ?? []) as LinkRow[]).map((r) => ({
      id: r.id,
      planetId: r.planet_id,
      isContractLink: r.is_contract_link,
      members: byLink.get(r.id) ?? [],
    }));
  }, []);

  const refresh = useCallback(async () => { setLinks(await load()); }, [load]);

  useEffect(() => {
    let cancelled = false;
    load().then((rows) => { if (!cancelled) setLinks(rows); });
    return () => { cancelled = true; };
  }, [load]);

  const linksFor = useCallback(
    (planetId: string) => links.filter((l) => l.planetId === planetId),
    [links],
  );

  const linkOf = useCallback(
    (kind: string, pieceId: number) => {
      for (const l of links) {
        if (l.members.some((m) => m.kind === kind && m.pieceId === pieceId)) {
          return { id: l.id, memberCount: l.members.length };
        }
      }
      return null;
    },
    [links],
  );

  return { links, linksFor, linkOf, refresh };
}
