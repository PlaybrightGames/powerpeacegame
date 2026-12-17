import { describe, it, expect } from 'vitest';
import {
  canLink,
  cluster,
  clusterContaining,
  areAdjacent,
  isFactoryType,
  facilityResources,
  type LinkPiece,
  MAX_LINK_MEMBERS,
  linkAtCapacity,
  linkRefusal, hasLinkPartner, tradeLinkFrom } from './linking';

// Piece builders — default to adjacent (cells (0,0) and (1,0), distance 1), same nation & planet.
function facility(over: Partial<LinkPiece> = {}): LinkPiece {
  return {
    category: 'facility',
    isFactory: false,
    typeName: 'Oil Well',
    nationId: 'A',
    planetId: 'p0',
    q: 0,
    r: 0,
    resources: ['Oil'],
    ...over,
  };
}
function settlement(over: Partial<LinkPiece> = {}): LinkPiece {
  return { category: 'settlement', typeName: 'City', nationId: 'A', planetId: 'p0', q: 1, r: 0, ...over };
}

// A second facility placed on the touching cell (1,0) by default.
const at = (p: LinkPiece): LinkPiece => ({ ...p, q: 1, r: 0 });

describe('helpers', () => {
  it('isFactoryType recognises the four factory tiers only', () => {
    expect(isFactoryType('Tier I Factory')).toBe(true);
    expect(isFactoryType('Tier IV Factory')).toBe(true);
    expect(isFactoryType('Tier II Research Station')).toBe(false);
    expect(isFactoryType('Oil Well')).toBe(false);
  });

  it('facilityResources drops null/blank tokens', () => {
    expect(facilityResources('Oil', null)).toEqual(['Oil']);
    expect(facilityResources('Fuel', 'Oil')).toEqual(['Fuel', 'Oil']);
    expect(facilityResources(null, null)).toEqual([]);
    expect(facilityResources('  ', 'Energy')).toEqual(['Energy']);
  });
});

describe('areAdjacent', () => {
  it('true only for touching cells on the same planet', () => {
    expect(areAdjacent(facility({ q: 0, r: 0 }), facility({ q: 1, r: 0 }))).toBe(true);
    expect(areAdjacent(facility({ q: 0, r: 0 }), facility({ q: 2, r: 0 }))).toBe(false); // 2 away
    expect(areAdjacent(facility({ q: 0, r: 0 }), facility({ q: 0, r: 0 }))).toBe(false); // same cell
    expect(areAdjacent(facility({ q: 0, r: 0, planetId: 'p0' }), facility({ q: 1, r: 0, planetId: 'p1' }))).toBe(false);
  });
});

describe('canLink — preconditions', () => {
  it('requires the same nation', () => {
    expect(canLink(facility(), at(facility({ nationId: 'B' })))).toBe(false);
  });
  it('requires adjacency', () => {
    expect(canLink(facility({ q: 0, r: 0 }), facility({ q: 3, r: 0 }))).toBe(false);
  });
  it('is symmetric', () => {
    const oilWell = facility();
    const refinery = at(facility({ typeName: 'Oil Refinery', resources: ['Fuel', 'Oil'] }));
    expect(canLink(oilWell, refinery)).toBe(canLink(refinery, oilWell));
  });
});

describe('canLink — type rules', () => {
  it('two settlements never link', () => {
    expect(canLink(settlement({ q: 0, r: 0 }), settlement({ q: 1, r: 0 }))).toBe(false);
  });

  it('a factory is a hub: links to any facility, settlement, or factory', () => {
    const fac = facility({ isFactory: true, typeName: 'Tier II Factory', resources: [] });
    expect(canLink(fac, at(facility({ typeName: 'Solar Power Plant', resources: ['Energy'] })))).toBe(true);
    expect(canLink(fac, at(settlement()))).toBe(true);
    expect(canLink(fac, at(facility({ isFactory: true, typeName: 'Tier IV Factory', resources: [] })))).toBe(true);
  });

  it('a (non-factory) facility always links to a settlement', () => {
    expect(canLink(facility({ typeName: 'Solar Power Plant', resources: ['Energy'] }), at(settlement()))).toBe(true);
  });

  it('two regular facilities of the SAME type link (even with no resources)', () => {
    expect(canLink(facility(), at(facility()))).toBe(true); // two Oil Wells
    const base = facility({ typeName: 'Military Base', resources: [] });
    expect(canLink(base, at(facility({ typeName: 'Military Base', resources: [] })))).toBe(true);
  });


  it('supply chains link via output↔input (coal mine → coal power plant)', () => {
    const coalMine = facility({ typeName: 'Coal Mine', resources: ['Coal'] });
    const coalPlant = at(facility({ typeName: 'Coal Power Plant', resources: ['Energy', 'Coal'] }));
    expect(canLink(coalMine, coalPlant)).toBe(true); // share Coal
  });

  it('same-output producers link (all power plants share Energy)', () => {
    const solar = facility({ typeName: 'Solar Power Plant', resources: ['Energy'] });
    const nuclear = at(facility({ typeName: 'Nuclear Power Plant', resources: ['Energy', 'Uranium'] }));
    expect(canLink(solar, nuclear)).toBe(true); // share Energy — a known/accepted consequence
  });

});

describe('cross-nation trade-link', () => {
  const tradeLink = (a: string, b: string) => (a === 'A' && b === 'B') || (a === 'B' && b === 'A');

  it('different-nation eligible neighbours do NOT link without a trade-link', () => {
    expect(canLink(facility(), at(facility({ nationId: 'B' })))).toBe(false);
  });

  it('DO link when an active trade-link joins their nations', () => {
    expect(canLink(facility(), at(facility({ nationId: 'B' })), { tradeLink })).toBe(true);
  });

  it('a trade-link only helps the two named nations', () => {
    expect(canLink(facility(), at(facility({ nationId: 'C' })), { tradeLink })).toBe(false);
  });

  it('cluster merges a cross-nation pair only when the trade-link is passed', () => {
    const a = facility({ id: 'a' });
    const b = at(facility({ id: 'b', nationId: 'B' }));
    expect(cluster([a, b], { tradeLink }).map((g) => g.length).sort()).toEqual([2]);
    expect(cluster([a, b]).map((g) => g.length).sort()).toEqual([1, 1]);
  });
});

describe('cluster', () => {
  // three Oil Wells in a row: (0,0)-(1,0)-(2,0). Ends aren't adjacent (distance 2).
  const well = (id: string, q: number, r: number, over: Partial<LinkPiece> = {}): LinkPiece =>
    facility({ id, q, r, ...over });
  const sizes = (groups: LinkPiece[][]): number[] => groups.map((g) => g.length).sort((a, b) => a - b);

  it('empty input → no clusters', () => {
    expect(cluster([])).toEqual([]);
  });

  it('a lone piece is its own size-1 cluster', () => {
    const groups = cluster([well('a', 0, 0)]);
    expect(groups).toHaveLength(1);
    expect(groups[0][0].id).toBe('a');
  });

  it('two adjacent eligible pieces form one cluster', () => {
    expect(sizes(cluster([well('a', 0, 0), well('b', 1, 0)]))).toEqual([2]);
  });

  it('two non-adjacent pieces stay in separate clusters', () => {
    expect(sizes(cluster([well('a', 0, 0), well('b', 3, 0)]))).toEqual([1, 1]);
  });

  it('a chain A–B–C is ONE cluster (transitive, though A and C do not touch)', () => {
    const groups = cluster([well('a', 0, 0), well('b', 1, 0), well('c', 2, 0)]);
    expect(sizes(groups)).toEqual([3]);
    expect(new Set(groups[0].map((p) => p.id))).toEqual(new Set(['a', 'b', 'c']));
  });

  it('adjacency without eligibility does not merge (two adjacent settlements)', () => {
    const s1: LinkPiece = settlement({ id: 's1', q: 0, r: 0 });
    const s2: LinkPiece = settlement({ id: 's2', q: 1, r: 0 });
    expect(sizes(cluster([s1, s2]))).toEqual([1, 1]);
  });

  it('a different-nation neighbour is not pulled in', () => {
    const groups = cluster([well('a', 0, 0), well('b', 1, 0), well('c', 2, 0, { nationId: 'B' })]);
    expect(sizes(groups)).toEqual([1, 2]); // A–B together, C (nation B) alone
  });

  it('two separate networks resolve to two clusters', () => {
    // A–B adjacent; D–E adjacent; the two pairs far apart.
    const groups = cluster([
      well('a', 0, 0), well('b', 1, 0),
      well('d', 10, 0), well('e', 11, 0),
    ]);
    expect(sizes(groups)).toEqual([2, 2]);
  });

  it('clusterContaining returns the network of a given piece', () => {
    const a = well('a', 0, 0);
    const b = well('b', 1, 0);
    const lone = well('z', 20, 0);
    const net = clusterContaining(a, [a, b, lone]);
    expect(new Set(net.map((p) => p.id))).toEqual(new Set(['a', 'b']));
    expect(clusterContaining(lone, [a, b, lone]).map((p) => p.id)).toEqual(['z']);
  });
});

// ── The rule as widened on 2026-12-14 ────────────────────────────────────────
// Two plain facilities used to need a shared type or a shared resource. The founder dropped that;
// the 3-piece cap is what stops the board turning into one big network instead.
describe('canLink — any adjacent pair, since the resource rule was dropped', () => {
  const fac = (q: number, typeName: string, resources: string[] = []): LinkPiece => ({
    id: q, category: 'facility', typeName, nationId: 'A', planetId: 'p', q, r: 0,
    isFactory: false, resources,
  });

  it('links two facilities that share neither type nor resource', () => {
    expect(canLink(fac(0, 'Oil Well', ['Oil']), fac(1, 'Farm', ['Food']))).toBe(true);
  });

  it('links two facilities with no resources at all', () => {
    expect(canLink(fac(0, 'Oil Well'), fac(1, 'Farm'))).toBe(true);
  });

  it('still refuses them when they are not neighbours', () => {
    expect(canLink(fac(0, 'Oil Well'), fac(3, 'Farm'))).toBe(false);
  });

  it('still refuses two settlements', () => {
    const town = (q: number): LinkPiece => ({
      id: q, category: 'settlement', typeName: 'City', nationId: 'A', planetId: 'p', q, r: 0,
    });
    expect(canLink(town(0), town(1))).toBe(false);
  });
});

describe('the 3-piece cap', () => {
  it('reports capacity at MAX_LINK_MEMBERS, not before', () => {
    expect(MAX_LINK_MEMBERS).toBe(3);
    expect(linkAtCapacity(2)).toBe(false);
    expect(linkAtCapacity(3)).toBe(true);
    expect(linkAtCapacity(4)).toBe(true); // defensive: never report a full link as joinable
  });

  it('explains a full link rather than silently refusing', () => {
    expect(linkRefusal(3, 2)).toMatch(/already holds 3 pieces/);
  });

  it('explains having nothing to link to, which is a different problem', () => {
    expect(linkRefusal(0, 0)).toMatch(/neighbouring cells/);
  });

  it('says nothing when the piece can simply join', () => {
    expect(linkRefusal(2, 1)).toBeNull();
  });
});

// Founder, 2026-12-17: "I only want the link option to show up if there is a piece next to it that
// it can create a valid link to."
describe('tradeLinkFrom', () => {
  const contracts = [{ id: 1, status: 'active' }, { id: 2, status: 'proposed' }, { id: 3, status: 'active' }];
  const clauses = [
    { contract_id: 1, family: 'grant', kind: 'trade_link', from_nation: 'A', to_nation: 'B' },
    { contract_id: 2, family: 'grant', kind: 'trade_link', from_nation: 'A', to_nation: 'C' },
    { contract_id: 3, family: 'grant', kind: 'build_rights', from_nation: 'A', to_nation: 'D' },
  ];
  const linked = tradeLinkFrom(contracts, clauses);
  it('allows the pair of an active trade_link contract, either way round', () => {
    expect(linked('A', 'B')).toBe(true);
    expect(linked('B', 'A')).toBe(true);
  });
  it('not a proposed one, nor another kind of grant', () => {
    expect(linked('A', 'C')).toBe(false);
    expect(linked('A', 'D')).toBe(false);
  });
});

describe('hasLinkPartner', () => {
  const at = (id: number, q: number, r: number, nationId = 'A', category: 'facility' | 'settlement' = 'facility') =>
    ({ id, category, typeName: '', nationId, planetId: 'p1', q, r });
  const me = at(1, 0, 0);
  it('finds a neighbour of the same nation', () => {
    expect(hasLinkPartner(me, [me, at(2, 1, 0)])).toBe(true);
  });
  it('regression: nothing next to it, nothing to offer — not even itself', () => {
    expect(hasLinkPartner(me, [me, at(2, 3, 0)])).toBe(false);
  });
  it('not a neighbour already in a full link', () => {
    expect(hasLinkPartner(me, [at(2, 1, 0)], { linkSize: () => 3 })).toBe(false);
    expect(hasLinkPartner(me, [at(2, 1, 0)], { linkSize: () => 2 })).toBe(true);
  });
  it('another nation only with an active trade link', () => {
    expect(hasLinkPartner(me, [at(2, 1, 0, 'B')])).toBe(false);
    expect(hasLinkPartner(me, [at(2, 1, 0, 'B')], { tradeLink: () => true })).toBe(true);
  });
  it('two settlements never', () => {
    expect(hasLinkPartner(at(1, 0, 0, 'A', 'settlement'), [at(2, 1, 0, 'A', 'settlement')])).toBe(false);
  });
});
