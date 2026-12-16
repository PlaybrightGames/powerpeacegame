import { describe, it, expect } from 'vitest';
import type { AdminPiece, DisputedAttack } from './adminApi';
import {
  damageText,
  describeAttacker,
  describeVictim,
  disputeHeadline,
  reasonText,
  victimNationsToLookUp,
  victimRef,
} from './disputes';

/** A disputed attack as `combat_exchanges` returns it: Nation A's tank hit Nation B's factory. */
function dispute(overrides: Partial<DisputedAttack> = {}): DisputedAttack {
  return {
    id: 1,
    created_at: '2026-12-15T12:00:00Z',
    aggressor_nation: 'A',
    victim_nation: 'B',
    aggressor_label: 'Tank (ID: 3)',
    damage: 25,
    victim_unit: null,
    victim_facility: 41,
    victim_settlement: null,
    ...overrides,
  };
}

const FACTORY: AdminPiece = {
  kind: 'facility',
  global_id: 41,
  piece_type: 'Factory',
  type_id: 3,
  custom_name: null,
  health: 75,
  max_health: 100,
  planet_id: 'p0',
  resources: {},
};

const piecesOf = (nation: string, pieces: AdminPiece[]) => new Map([[nation, pieces]]);

describe('victimRef', () => {
  it('points at whichever victim column is set', () => {
    expect(victimRef(dispute())).toEqual({ kind: 'facility', global_id: 41 });
    expect(victimRef(dispute({ victim_facility: null, victim_unit: 9 }))).toEqual({ kind: 'unit', global_id: 9 });
    expect(victimRef(dispute({ victim_facility: null, victim_settlement: 4 }))).toEqual({ kind: 'settlement', global_id: 4 });
  });

  it('is null once the server has cleared it — the piece was destroyed', () => {
    expect(victimRef(dispute({ victim_facility: null }))).toBeNull();
  });
});

describe('victimNationsToLookUp', () => {
  it('lists each nation hit once, and skips attacks whose piece is already gone', () => {
    const rows = [
      dispute({ id: 1, victim_nation: 'C' }),
      dispute({ id: 2, victim_nation: 'B' }),
      dispute({ id: 3, victim_nation: 'C', victim_facility: 50 }),
      dispute({ id: 4, victim_nation: 'D', victim_facility: null }),
      dispute({ id: 5, victim_nation: null }),
    ];
    expect(victimNationsToLookUp(rows)).toEqual(['B', 'C']);
  });

  it('orders nation ids the way the host page does (numerically)', () => {
    const rows = [dispute({ victim_nation: '10' }), dispute({ victim_nation: '2' })];
    expect(victimNationsToLookUp(rows)).toEqual(['2', '10']);
  });
});

describe('describeVictim', () => {
  it('names a piece still on the board, with its health now', () => {
    const v = describeVictim(dispute(), piecesOf('B', [FACTORY]));
    expect(v.status).toBe('live');
    expect(v.text).toBe('Factory #3 · health now 75 of 100');
  });

  it('includes the piece\'s own name, and leaves out a maximum the server does not give', () => {
    const named = { ...FACTORY, custom_name: 'North', max_health: null };
    expect(describeVictim(dispute(), piecesOf('B', [named])).text).toBe('Factory #3 “North” · health now 75');
  });

  it('says so when the health is not recorded', () => {
    expect(describeVictim(dispute(), piecesOf('B', [{ ...FACTORY, health: null }])).text).toBe('Factory #3 · health unknown');
  });

  it('matches the KIND as well as the id — a unit and a facility can share a number', () => {
    const truck: AdminPiece = { ...FACTORY, kind: 'unit', piece_type: 'Truck', type_id: 9 };
    const v = describeVictim(dispute(), piecesOf('B', [truck]));
    expect(v).toEqual({ status: 'gone', text: 'A facility, no longer on the board' });
  });

  it('says a piece is gone when its nation was read and it is not there', () => {
    expect(describeVictim(dispute(), piecesOf('B', []))).toEqual({ status: 'gone', text: 'A facility, no longer on the board' });
  });

  it('says a piece is gone when the server cleared the reference', () => {
    expect(describeVictim(dispute({ victim_facility: null }), new Map())).toEqual({
      status: 'gone',
      text: 'A piece, no longer on the board',
    });
  });

  it('uses the server\'s label for what was hit when the row carries one', () => {
    expect(describeVictim(dispute({ victim_facility: null, victim_label: 'Factory #3' }), new Map()).text).toBe(
      'Factory #3, no longer on the board',
    );
  });

  it('never calls a piece gone when its nation could not be read', () => {
    const v = describeVictim(dispute(), new Map());
    expect(v).toEqual({ status: 'unknown', text: 'A facility (its current state could not be read)' });
  });
});

describe('the rest of the line', () => {
  it('names the attacker by the server\'s label, or says it is gone', () => {
    expect(describeAttacker(dispute())).toBe('Tank (ID: 3)');
    expect(describeAttacker(dispute({ aggressor_label: null }))).toBe('A piece no longer on the board');
    expect(describeAttacker(dispute({ aggressor_label: '  ' }))).toBe('A piece no longer on the board');
  });

  it('says who attacked whom, without assuming either nation is recorded', () => {
    expect(disputeHeadline(dispute())).toBe('Nation A attacked Nation B');
    expect(disputeHeadline(dispute({ aggressor_nation: null, victim_nation: null }))).toBe(
      'An unrecorded nation attacked an unrecorded nation',
    );
  });

  it('gives the damage, grouped by thousands', () => {
    expect(damageText(dispute())).toBe('25 damage');
    expect(damageText(dispute({ damage: 1200 }))).toBe('1,200 damage');
    expect(damageText(dispute({ damage: null }))).toBe('Damage not recorded');
  });

  it('quotes the reason, says when none was given, and stays silent when the row has no reason at all', () => {
    expect(reasonText(dispute({ dispute_reason: 'the tank was 5 cells away' }))).toBe('“the tank was 5 cells away”');
    expect(reasonText(dispute({ dispute_reason: null }))).toBe('None given');
    expect(reasonText(dispute({ dispute_reason: '   ' }))).toBe('None given');
    expect(reasonText(dispute())).toBeNull();
  });
});
