import { describe, it, expect, beforeEach } from 'vitest';
import { BoxGeometry, Color, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import {
  applyTeamColor,
  clearTeamColorCache,
  MARKER_LINEAR,
  MARKER_TOLERANCE,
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
});
