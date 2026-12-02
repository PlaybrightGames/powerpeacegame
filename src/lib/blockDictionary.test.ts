import { describe, it, expect } from 'vitest';
import {
  classifyBlock,
  normalizeBlockName,
  DEFAULT_BLOCK_DICTIONARY,
  type BlockDictionary,
} from './blockDictionary';
import { TERRAIN_TYPES } from './terrain';

/** Every block name present in the two test planets, after suffix-stripping. */
const ACRA_AND_MAGISTER_BLOCKS = [
  'Stone', 'Brown_Wool', 'Stationary_Water', 'Terracotta', 'Lime_Wool', 'Brown_Concrete',
  'Green_Terracotta', 'Green_Concrete_Powder', 'Lime_Concrete', 'Lime_Concrete_Powder',
  'Light_Terracotta', 'White_Terracotta', 'Orange_Terracotta', 'Light_Concrete',
  'Lime_Terracotta', 'Granite', 'Diorite', 'Andesite', 'Brown_Concrete_Powder',
  'Brown_Terracotta', 'Cyan_Terracotta', 'Podzol', 'Dirt', 'Moss_Block', 'Grass_Block',
  'Red_Sandstone', 'Sand', 'Gravel', 'Gray_Concrete', 'Cyan_Concrete', 'Blue_Concrete',
  'Green_Concrete', 'Yellow_Concrete', 'White_Concrete', 'Light_Concrete_Powder',
  'Yellow_Concrete_Powder', 'Clay', 'White_Concrete_Powder', 'Blue_Terracotta',
];

describe('normalizeBlockName', () => {
  it("strips Blender's duplicate-name suffix", () => {
    expect(normalizeBlockName('Light_Terracotta.001')).toBe('Light_Terracotta');
    expect(normalizeBlockName('Light_Concrete_Powder.002')).toBe('Light_Concrete_Powder');
  });

  it('leaves a plain name alone, trimming whitespace', () => {
    expect(normalizeBlockName('  Green_Terracotta ')).toBe('Green_Terracotta');
  });

  it('does not eat a name that legitimately ends in a number', () => {
    expect(normalizeBlockName('Sandstone2')).toBe('Sandstone2');
  });

  it("strips the suffix three.js leaves behind after it deletes the dot", () => {
    // Regression: GLTFLoader sanitises node names and removes `.`, so the bake sees
    // `Light_Terracotta001`. Matching only `.001` dropped every duplicate silently —
    // the first real Acra bake reported 20 samples typed by colour because of this.
    expect(normalizeBlockName('Light_Terracotta001')).toBe('Light_Terracotta');
    expect(classifyBlock('Light_Terracotta001')).toBe(classifyBlock('Light_Terracotta'));
  });
});

describe('classifyBlock', () => {
  it('maps a known block to its terrain type', () => {
    expect(classifyBlock('Stationary_Water')).toBe('ocean');
    expect(classifyBlock('Green_Terracotta')).toBe('forest');
    expect(classifyBlock('Stone')).toBe('mountain');
  });

  it('classifies a duplicate-suffixed name the same as the original', () => {
    expect(classifyBlock('Light_Terracotta.001')).toBe(classifyBlock('Light_Terracotta'));
  });

  it('returns null for a block it does not cover, rather than guessing', () => {
    expect(classifyBlock('Netherrack')).toBeNull();
  });

  it('prefers an exact match over the duplicate-suffix strip', () => {
    const custom: BlockDictionary = { Block123: 'swamp', Block: 'plain' };
    expect(classifyBlock('Block123', custom)).toBe('swamp');
  });

  it("strips three.js's duplicate-node suffix", () => {
    // Regression: GLTFParser appends `_1` when two nodes share a name, so Magister's water
    // arrives as `Stationary_Water_1`. Unstripped, 634 samples typed as snow instead of ocean.
    expect(normalizeBlockName('Stationary_Water_1')).toBe('Stationary_Water');
    expect(classifyBlock('Stationary_Water_1')).toBe('ocean');
    expect(classifyBlock('Green_Concrete_2')).toBe('forest');
  });

  it('accepts a caller-supplied dictionary', () => {
    const custom: BlockDictionary = { Brown_Wool: 'plain' };
    expect(classifyBlock('Brown_Wool', custom)).toBe('plain');
    expect(classifyBlock('Stone', custom)).toBeNull();
  });
});

describe('the default dictionary covers the shipped art', () => {
  it.each(ACRA_AND_MAGISTER_BLOCKS)('%s is mapped', (block) => {
    expect(classifyBlock(block)).not.toBeNull();
  });

  it('only ever maps to a real terrain type', () => {
    for (const type of Object.values(DEFAULT_BLOCK_DICTIONARY)) {
      expect(TERRAIN_TYPES).toContain(type);
    }
  });
});
