import { describe, it, expect } from 'vitest';
import { Color, Group, Mesh, MeshStandardMaterial, BoxGeometry } from 'three';
import { applyTint } from './applyTint';

const RED = '#e0473f';

describe('applyTint', () => {
  it('recolours every mesh under the root to the tint', () => {
    const root = new Group();
    const a = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ color: '#123456' }));
    const b = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ color: '#ffffff' }));
    root.add(a, b);

    applyTint(root, RED);

    const target = new Color(RED);
    expect((a.material as MeshStandardMaterial).color.getHex()).toBe(target.getHex());
    expect((b.material as MeshStandardMaterial).color.getHex()).toBe(target.getHex());
  });

  it('clones the material so the shared/original is never mutated', () => {
    const shared = new MeshStandardMaterial({ color: '#123456' });
    const original = shared.color.getHex();
    const mesh = new Mesh(new BoxGeometry(), shared);
    const root = new Group().add(mesh);

    applyTint(root, RED);

    // the mesh now points at a *different* material, tinted…
    expect(mesh.material).not.toBe(shared);
    expect((mesh.material as MeshStandardMaterial).color.getHex()).toBe(new Color(RED).getHex());
    // …and the source material is untouched (no bleed into other instances).
    expect(shared.color.getHex()).toBe(original);
  });

  it('handles multi-material meshes (array), cloning each slot', () => {
    const mats = [
      new MeshStandardMaterial({ color: '#111111' }),
      new MeshStandardMaterial({ color: '#222222' }),
    ];
    const mesh = new Mesh(new BoxGeometry(), mats);
    const root = new Group().add(mesh);

    applyTint(root, RED);

    const arr = mesh.material as MeshStandardMaterial[];
    expect(arr).toHaveLength(2);
    for (const m of arr) expect(m.color.getHex()).toBe(new Color(RED).getHex());
    for (const m of mats) expect(m.color.getHex()).not.toBe(new Color(RED).getHex()); // originals intact
  });

  it('ignores non-mesh objects without throwing', () => {
    const root = new Group();
    root.add(new Group()); // empty child, no mesh
    expect(() => applyTint(root, RED)).not.toThrow();
  });
});
