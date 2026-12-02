import { describe, it, expect } from 'vitest';
import { canEnter, canRest, movementBudget, stepCost, type UnitTypeStats } from './cost';
import { DEFAULT_TUNING } from './tuning';

const T = DEFAULT_TUNING;

describe('canEnter', () => {
  it('keeps surface off water and sea off land', () => {
    expect(canEnter('surface', 'ocean', T)).toBe(false);
    expect(canEnter('surface', 'plain', T)).toBe(true);
    expect(canEnter('sea', 'ocean', T)).toBe(true);
    expect(canEnter('sea', 'plain', T)).toBe(false);
  });

  it('lets air go anywhere', () => {
    expect(canEnter('air', 'ocean', T)).toBe(true);
    expect(canEnter('air', 'mountain', T)).toBe(true);
    expect(canEnter('air', 'space', T)).toBe(true);
  });
});

describe('stepCost', () => {
  it('charges just the hex step for flat, plain, level ground', () => {
    expect(stepCost(0, 0, 'plain', 'surface', T)).toBe(T.hexStepCost);
  });

  it('adds a surcharge only for difficult flat terrain', () => {
    // forest surcharge is 1 on top of the hex step
    expect(stepCost(0, 0, 'forest', 'surface', T)).toBe(T.hexStepCost + 1);
    // swamp surcharge is 2
    expect(stepCost(0, 0, 'swamp', 'surface', T)).toBe(T.hexStepCost + 2);
  });

  it('charges a mountain via ELEVATION (one layer), not a terrain surcharge (no double-charge)', () => {
    // climbing one layer into a mountain: step + climb, and mountain has no surcharge.
    const cost = stepCost(0, 1, 'mountain', 'surface', T);
    expect(cost).toBe(T.hexStepCost + T.vertical.climbPerLayer);
    expect(T.terrainSurcharge.mountain).toBeUndefined();
  });

  it('charges climbing but not descending (descent is free)', () => {
    const up = stepCost(0, 1, 'plain', 'surface', T);
    const down = stepCost(1, 0, 'plain', 'surface', T);
    expect(up).toBe(T.hexStepCost + T.vertical.climbPerLayer);
    expect(down).toBe(T.hexStepCost); // just the hex step — descent adds nothing
  });

  it('treats an adjacency steeper than maxStepLayers as an impassable cliff', () => {
    // maxStepLayers is 1, so a 2-layer change in one step is a cliff, in either direction.
    expect(stepCost(0, 2, 'mountain', 'surface', T)).toBe(Infinity);
    expect(stepCost(2, 0, 'plain', 'surface', T)).toBe(Infinity);
    // ...and even a flyer changes altitude one layer at a time.
    expect(stepCost(5, 7, 'space', 'air', T)).toBe(Infinity);
  });

  it('lets air ignore ground terrain surcharge but still pay its own one-layer altitude change', () => {
    // Over a swamp, a flyer pays NO surcharge — just the step (level flight)...
    expect(stepCost(5, 5, 'swamp', 'air', T)).toBe(T.hexStepCost);
    // ...and its own climb when it changes altitude by one layer.
    expect(stepCost(5, 6, 'swamp', 'air', T)).toBe(
      T.hexStepCost + T.vertical.climbPerLayer,
    );
  });

  it('returns Infinity for an impassable move', () => {
    expect(stepCost(0, 0, 'ocean', 'surface', T)).toBe(Infinity);
  });
});

describe('unit stats (DB-owned, from unit_types)', () => {
  it('reads the movement budget from a unit type\'s speed', () => {
    const plane: UnitTypeStats = { speed: 12, domain: 'air' };
    const ship: UnitTypeStats = { speed: 6, domain: 'sea' };
    expect(movementBudget(plane)).toBe(12);
    expect(movementBudget(plane)).toBeGreaterThan(movementBudget(ship));
  });

  it('carries the domain that drives stepCost rules', () => {
    const ship: UnitTypeStats = { speed: 6, domain: 'sea' };
    // a sea unit can cross ocean but not land, per its domain
    expect(stepCost(0, 0, 'ocean', ship.domain, T)).toBe(T.hexStepCost);
    expect(stepCost(0, 0, 'plain', ship.domain, T)).toBe(Infinity);
  });
});

describe('canRest — where a journey may END', () => {
  const T = DEFAULT_TUNING;

  it('lets a truck stop on any land it can drive on, and never on water', () => {
    for (const t of ['plain', 'forest', 'desert', 'hill', 'mountain', 'snow', 'swamp'] as const) {
      expect(canRest('surface', t, T)).toBe(true);
    }
    expect(canRest('surface', 'ocean', T)).toBe(false);
  });

  it('lets a BOAT stop only on water — the opposite rule, not the same one', () => {
    // The founder's check: "boats/barges are ONLY allowed on water".
    expect(canRest('sea', 'ocean', T)).toBe(true);
    for (const t of ['plain', 'forest', 'mountain'] as const) expect(canRest('sea', t, T)).toBe(false);
  });

  it('lets a FLYER cross water but never come to rest on it', () => {
    expect(canEnter('air', 'ocean', T)).toBe(true);   // crossing is fine...
    expect(canRest('air', 'ocean', T)).toBe(false);   // ...stopping is not
    for (const t of ['plain', 'forest', 'mountain', 'snow'] as const) {
      expect(canRest('air', t, T)).toBe(true);
    }
  });
});
