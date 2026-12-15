import { describe, it, expect, beforeEach } from 'vitest';
import { BoxGeometry, Color, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import {
  applyTeamColor,
  clearTeamColorCache,
  MARKER_LINEAR,
  MARKER_TOLERANCE,
  RESOURCE_MARKER_HEX,
  RESOURCE_MARKER_LINEAR,
  TEAM_MARKER_HEX,
  teamColorMaterial,
} from './teamColor';

const BLUE = '#00bfff';
const GREEN = '#2bb32b';

/** Run a material's compile hook the way three does, and hand back what it built. */
function compile(material: MeshStandardMaterial) {
  const shader = {
    uniforms: {} as Record<string, { value: unknown }>,
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n}\n',
    vertexShader: '',
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

describe('teamColor', () => {
  beforeEach(() => clearTeamColorCache());

  it('knows the marker colour in the space the shader compares in', () => {
    // #CCCCCC is sRGB; three decodes the texture to linear before the swap runs, so the constant
    // the GLSL is written with has to be the LINEAR value or nothing ever matches.
    const linear = new Color().setHex(0xcccccc, SRGBColorSpace);
    expect(linear.r).toBeCloseTo(MARKER_LINEAR, 5);
    expect(TEAM_MARKER_HEX.toLowerCase()).toBe('#cccccc');
  });

  it('cannot mistake the next-nearest colour in the shipped art for the marker', () => {
    // #9EA5AA covers most of the rig and well textures. If the tolerance ever caught it, a whole
    // piece would turn the nation's colour instead of its marked panel.
    const near = new Color().setHex(0x9ea5aa, SRGBColorSpace);
    expect(Math.abs(near.r - MARKER_LINEAR)).toBeGreaterThan(MARKER_TOLERANCE * 5);
  });

  it('swaps the marker for the team colour in the fragment shader', () => {
    const patched = teamColorMaterial(new MeshStandardMaterial(), BLUE) as MeshStandardMaterial;
    const shader = compile(patched);
    expect(shader.fragmentShader).toContain('uniform vec3 uTeamColor;');
    expect(shader.fragmentShader).toContain('#include <map_fragment>');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb = uTeamColor;');
    // The swap must run AFTER the texture is sampled, or it tests the untextured base colour.
    const map = shader.fragmentShader.indexOf('#include <map_fragment>');
    expect(shader.fragmentShader.indexOf('diffuseColor.rgb = uTeamColor;')).toBeGreaterThan(map);
    expect((shader.uniforms.uTeamColor.value as Color).getHex()).toBe(new Color(BLUE).getHex());
  });

  it('never touches the loaded glTF — the material is cloned, not mutated', () => {
    // drei's <Clone> shares materials with the useGLTF cache, so recolouring in place would bleed
    // one nation's colour into every other piece drawn from the same file.
    const source = new MeshStandardMaterial({ color: '#808080' });
    const patched = teamColorMaterial(source, BLUE);
    expect(patched).not.toBe(source);
    expect(source.onBeforeCompile.toString()).not.toContain('uTeamColor');
  });

  it('gives every piece of one nation the same material, so the shader compiles once', () => {
    const source = new MeshStandardMaterial();
    expect(teamColorMaterial(source, BLUE)).toBe(teamColorMaterial(source, BLUE));
  });

  it('keeps nations apart — one colour must not decide the others', () => {
    const source = new MeshStandardMaterial();
    const blue = teamColorMaterial(source, BLUE);
    const green = teamColorMaterial(source, GREEN);
    expect(blue).not.toBe(green);
    // Different programs, or three serves them both from one cache entry and the first wins.
    expect(blue.customProgramCacheKey()).not.toBe(green.customProgramCacheKey());
    expect((compile(blue as MeshStandardMaterial).uniforms.uTeamColor.value as Color).getHex())
      .toBe(new Color(BLUE).getHex());
    expect((compile(green as MeshStandardMaterial).uniforms.uTeamColor.value as Color).getHex())
      .toBe(new Color(GREEN).getHex());
  });

  it('covers every mesh under the root, including multi-material ones', () => {
    const root = new Group();
    const one = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    const many = new Mesh(new BoxGeometry(), [new MeshStandardMaterial(), new MeshStandardMaterial()]);
    root.add(one, many);

    applyTeamColor(root, BLUE);

    expect(compile(one.material as MeshStandardMaterial).fragmentShader).toContain('uTeamColor');
    for (const m of many.material as MeshStandardMaterial[]) {
      expect(compile(m).fragmentShader).toContain('uTeamColor');
    }
  });

  it('is harmless on art with no marked region', () => {
    // The factories, barge and hydro plant ship no #CCCCCC (2026-12-02). The swap must still be
    // safe to apply: the branch simply never fires.
    const root = new Group();
    root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ color: '#433b35' })));
    expect(() => applyTeamColor(root, BLUE)).not.toThrow();
  });

  it('ignores a group with no meshes at all', () => {
    expect(() => applyTeamColor(new Group(), BLUE)).not.toThrow();
  });

  describe('the resource marker (mines)', () => {
    const STEEL = '#A89078';

    it('knows #FF0D00 in the space the shader compares in', () => {
      const linear = new Color().setHex(0xff0d00, SRGBColorSpace);
      expect(linear.r).toBeCloseTo(RESOURCE_MARKER_LINEAR[0], 5);
      expect(linear.g).toBeCloseTo(RESOURCE_MARKER_LINEAR[1], 5);
      expect(linear.b).toBeCloseTo(RESOURCE_MARKER_LINEAR[2], 5);
      expect(RESOURCE_MARKER_HEX.toLowerCase()).toBe('#ff0d00');
    });

    it('cannot mistake the team marker, or the other colours in the mine art, for it', () => {
      // Every distinct colour the Mine and Pit Mine textures hold besides the marker (2026-12-15).
      for (const hex of [0xcccccc, 0x9ea5aa, 0x7e8488, 0x6d5b2b, 0x696969]) {
        const c = new Color().setHex(hex, SRGBColorSpace);
        const far = Math.max(
          Math.abs(c.r - RESOURCE_MARKER_LINEAR[0]),
          Math.abs(c.g - RESOURCE_MARKER_LINEAR[1]),
          Math.abs(c.b - RESOURCE_MARKER_LINEAR[2]),
        );
        expect(far).toBeGreaterThan(MARKER_TOLERANCE * 5);
      }
    });

    it('swaps both markers after the texture is sampled', () => {
      const patched = teamColorMaterial(new MeshStandardMaterial(), BLUE, STEEL) as MeshStandardMaterial;
      const shader = compile(patched);
      expect(shader.fragmentShader).toContain('uniform vec3 uResourceColor;');
      const map = shader.fragmentShader.indexOf('#include <map_fragment>');
      expect(shader.fragmentShader.indexOf('diffuseColor.rgb = uResourceColor;')).toBeGreaterThan(map);
      expect(shader.fragmentShader).toContain('diffuseColor.rgb = uTeamColor;');
      expect((shader.uniforms.uResourceColor.value as Color).getHex()).toBe(new Color(STEEL).getHex());
    });

    it('leaves a piece with no resource colour exactly as before', () => {
      const shader = compile(teamColorMaterial(new MeshStandardMaterial(), BLUE) as MeshStandardMaterial);
      expect(shader.fragmentShader).not.toContain('uResourceColor');
      expect(shader.uniforms.uResourceColor).toBeUndefined();
    });

    it('keeps two mines of one nation apart when they dig different resources', () => {
      // One file serves every Mine. If the resource were left out of the cache or program key, the
      // first mine drawn would paint every other mine its colour.
      const source = new MeshStandardMaterial();
      const steel = teamColorMaterial(source, BLUE, STEEL);
      const gold = teamColorMaterial(source, BLUE, '#FFEE55');
      expect(steel).not.toBe(gold);
      expect(steel.customProgramCacheKey()).not.toBe(gold.customProgramCacheKey());
      expect(teamColorMaterial(source, BLUE, STEEL)).toBe(steel);
    });

    it('reaches every mesh through applyTeamColor', () => {
      const root = new Group();
      const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
      root.add(mesh);
      applyTeamColor(root, BLUE, STEEL);
      expect(compile(mesh.material as MeshStandardMaterial).fragmentShader).toContain('uResourceColor');
    });
  });
});
