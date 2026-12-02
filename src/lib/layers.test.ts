import { describe, it, expect } from 'vitest';
import {
  heightToLayer,
  layerToHeight,
  layerCount,
  verticalStepCost,
  type VerticalCost,
} from './layers';

describe('heightToLayer', () => {
  it('snaps to the nearest layer by default', () => {
    expect(heightToLayer(0, 1)).toBe(0);
    expect(heightToLayer(0.4, 1)).toBe(0);
    expect(heightToLayer(0.6, 1)).toBe(1);
    expect(heightToLayer(2.5, 1)).toBe(3); // Math.round rounds .5 up
  });

  it('respects a non-unit layer size', () => {
    // layerSize 0.5 → twice as many layers
    expect(heightToLayer(0.5, 0.5)).toBe(1);
    expect(heightToLayer(1.2, 0.5)).toBe(2); // 2.4 → 2
    expect(heightToLayer(1.3, 0.5)).toBe(3); // 2.6 → 3
  });

  it('supports floor and ceil modes', () => {
    expect(heightToLayer(1.9, 1, 'floor')).toBe(1);
    expect(heightToLayer(1.1, 1, 'ceil')).toBe(2);
  });

  it('handles negative heights (valleys / below datum)', () => {
    expect(heightToLayer(-0.6, 1)).toBe(-1);
    expect(heightToLayer(-1.9, 1, 'floor')).toBe(-2);
  });

  it('throws on a non-positive layer size', () => {
    expect(() => heightToLayer(1, 0)).toThrow();
    expect(() => heightToLayer(1, -1)).toThrow();
  });
});

describe('layerToHeight', () => {
  it('is the inverse of heightToLayer at layer boundaries', () => {
    for (const layer of [-3, -1, 0, 1, 5]) {
      expect(heightToLayer(layerToHeight(layer, 0.5), 0.5)).toBe(layer);
    }
  });
});

describe('layerCount', () => {
  it('counts inclusive layers across a range', () => {
    expect(layerCount(0, 10, 1)).toBe(11); // layers 0..10
    expect(layerCount(0, 2, 0.5)).toBe(5); // layers 0..4
  });

  it('is 1 for a range within a single layer', () => {
    expect(layerCount(0.1, 0.2, 1)).toBe(1);
  });

  it('is 0 for an inverted range', () => {
    expect(layerCount(5, 1, 1)).toBe(0);
  });
});

describe('verticalStepCost', () => {
  const cost: VerticalCost = { climbPerLayer: 1, descentPerLayer: 0.5 };

  it('is free to stay on the same layer', () => {
    expect(verticalStepCost(3, 3, cost)).toBe(0);
  });

  it('charges climbPerLayer per layer ascended', () => {
    expect(verticalStepCost(0, 1, cost)).toBe(1);
    expect(verticalStepCost(0, 3, cost)).toBe(3);
  });

  it('charges descentPerLayer per layer descended', () => {
    expect(verticalStepCost(1, 0, cost)).toBe(0.5);
    expect(verticalStepCost(3, 0, cost)).toBe(1.5);
  });

  it('climbing is dearer than the equivalent descent', () => {
    const up = verticalStepCost(0, 4, cost);
    const down = verticalStepCost(4, 0, cost);
    expect(up).toBeGreaterThan(down);
  });
});
