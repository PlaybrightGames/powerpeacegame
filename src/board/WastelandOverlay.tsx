/**
 * WastelandOverlay — the scorched ground a Nuclear Warhead leaves behind (founder, 2026-12-25): the 7
 * cells it hits are wasteland for the rest of the game.
 *
 * WHY IT IS DRAPED, NOT FLAT. A flat hexagon floating over sculpted art either hovers over valleys or
 * is swallowed by hills, and a see-through disc on a planet with water reads as a puddle (the lesson
 * behind `LinkHintOverlay`). So the burn is painted into a 2D texture — the cells, their scorch, and
 * the edge — and laid on a mesh whose every vertex is dropped onto the planet's real surface by a ray.
 * It follows the ground the player is looking at, art or procedural, and is shaded by the same light.
 *
 * It lives inside the tile's spinning group, so it turns with the planet. `surface` is the group that
 * holds ONLY the planet's drawing (never pieces), so the rays land on the ground.
 *
 * THE LOOK is "charred" (founder's pick, 2026-12-25, from three drawn on the real board): burnt
 * grey-brown ground, darker toward the strike, with a dark rim around the area.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Raycaster,
  SRGBColorSpace,
  Vector3,
  type Group,
  type Mesh,
  type Object3D,
} from 'three';
import type { Axial } from '../lib/hex';
import { wastelandAreas, wastelandFootprint, type Footprint } from './wastelandGeometry';
import { indexMeshesForClicks } from './clickIndex';

export interface WastelandOverlayProps {
  /** Every wasteland cell on this planet. Touching cells are drawn as one burnt area. */
  cells: readonly Axial[];
  /** The group holding only the planet's drawing — what the rays land on. */
  surface: RefObject<Object3D | null>;
  cellSize: number;
}

/** A small seeded random source, so the scorch looks the same on every screen and every load. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TEX = 1024;

/** Paint one area's burn: the scorched cells and their rim. */
function paint(fp: Footprint): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEX;
  const ctx = canvas.getContext('2d')!;
  const px = (x: number, z: number): [number, number] => [
    ((x - fp.minX) / fp.size) * TEX,
    ((z - fp.minZ) / fp.size) * TEX,
  ];
  const scale = TEX / fp.size;

  const areaPath = () => {
    ctx.beginPath();
    for (const h of fp.hexes) {
      h.corners.forEach(([x, z], i) => {
        const [u, v] = px(x, z);
        if (i === 0) ctx.moveTo(u, v);
        else ctx.lineTo(u, v);
      });
      ctx.closePath();
    }
  };
  const rimPath = () => {
    ctx.beginPath();
    for (const [a, b] of fp.rim) {
      ctx.moveTo(...px(a[0], a[1]));
      ctx.lineTo(...px(b[0], b[1]));
    }
  };

  // The scorched ground, clipped to the cells.
  ctx.save();
  areaPath();
  ctx.clip();
  ctx.fillStyle = 'rgba(104, 92, 82, 0.94)';
  ctx.fillRect(0, 0, TEX, TEX);
  const r = rng(fp.hexes.length * 7919 + Math.round(fp.centre[0] * 1000) + Math.round(fp.centre[1] * 37));
  // Blotches: uneven burn, darker toward the strike, so it is not a flat plate of grey.
  const [cu, cv] = px(fp.centre[0], fp.centre[1]);
  const heart = ctx.createRadialGradient(cu, cv, 0, cu, cv, scale * 2.6);
  heart.addColorStop(0, 'rgba(18, 14, 12, 0.55)');
  heart.addColorStop(1, 'rgba(8, 6, 5, 0)');
  ctx.fillStyle = heart;
  ctx.fillRect(0, 0, TEX, TEX);
  for (let i = 0; i < 260; i++) {
    const x = r() * TEX, y = r() * TEX, rad = (0.05 + r() * 0.22) * scale;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const light = r() < 0.35;
    const tone = light ? '150, 136, 122' : '24, 19, 16';
    g.addColorStop(0, `rgba(${tone}, ${light ? 0.4 : 0.45})`);
    g.addColorStop(1, `rgba(${tone}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Fine soot grain.
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.35)' : 'rgba(140,130,120,0.12)';
    ctx.fillRect(r() * TEX, r() * TEX, 1.5, 1.5);
  }
  // A few dull embers.
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(${120 + r() * 50}, ${40 + r() * 20}, 20, ${0.25 + r() * 0.3})`;
    ctx.beginPath();
    ctx.arc(r() * TEX, r() * TEX, 1 + r() * 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // The rim: a dark burnt edge with a thin pale line inside it, thick enough to read at board distance.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(16, 12, 10, 0.9)';
  ctx.lineWidth = 22;
  rimPath();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(130, 116, 104, 0.7)';
  ctx.lineWidth = 6;
  rimPath();
  ctx.stroke();
  return finish(canvas);
}

function finish(canvas: HTMLCanvasElement): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Grid resolution of the draped mesh: enough to follow a hill, cheap to drop onto the ground. */
const SEGMENTS = 64;
/**
 * How far above the ground the drape sits. The planets are ~50 units across; this is a hair, but it
 * keeps the art's small block steps from poking through between samples.
 */
const HOVER = 0.03;
/**
 * Each vertex takes the HIGHEST of a few rays around it (centre + 4 around, half a grid step out), so
 * the drape lies over the tops of the art's voxel steps instead of cutting through them and hiding.
 */
const PROBES: [number, number][] = [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]];

/** A grid over the footprint, every vertex dropped onto `surface`. Null until the ground is there. */
function drape(fp: Footprint, root: Object3D, surface: Object3D): BufferGeometry | null {
  root.updateWorldMatrix(true, false);
  const down = new Vector3(0, -1, 0).transformDirection(root.matrixWorld);
  const ray = new Raycaster();
  (ray as Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
  const n = SEGMENTS + 1;
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const origin = new Vector3();
  // Only what is actually DRAWN: a ray test does not skip hidden meshes, and some planet art carries
  // hidden helper geometry (a stray drum around the disc) that would lift the burn into the air.
  const ground: Object3D[] = [];
  surface.traverseVisible((o) => {
    if ((o as Mesh).isMesh) ground.push(o);
  });
  let hits = 0;
  let fallback = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = fp.minX + (i / SEGMENTS) * fp.size;
      const z = fp.minZ + (j / SEGMENTS) * fp.size;
      const step = fp.size / SEGMENTS;
      let y = NaN;
      for (const [dx, dz] of PROBES) {
        origin.set(x + dx * step, 50, z + dz * step);
        root.localToWorld(origin);
        ray.set(origin, down);
        const hit = ray.intersectObjects(ground, false)[0];
        if (!hit) continue;
        const hy = root.worldToLocal(hit.point.clone()).y + HOVER;
        if (Number.isNaN(y) || hy > y) y = hy;
      }
      if (!Number.isNaN(y)) {
        hits++;
        fallback = y;
      }
      const o = (j * n + i) * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
      // CanvasTexture flips Y: canvas row 0 (min z) is v = 1.
      uv[(j * n + i) * 2] = i / SEGMENTS;
      uv[(j * n + i) * 2 + 1] = 1 - j / SEGMENTS;
    }
  }
  if (hits === 0) return null;
  for (let k = 1; k < pos.length; k += 3) if (Number.isNaN(pos[k])) pos[k] = fallback;
  const index: number[] = [];
  for (let j = 0; j < SEGMENTS; j++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('uv', new BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** A cheap signature of what the surface holds, so the drape is redone when the art arrives. */
function surfaceSignature(surface: Object3D): string {
  let meshes = 0, verts = 0;
  surface.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && m.geometry?.getAttribute('position')) {
      meshes++;
      verts += m.geometry.getAttribute('position').count;
    }
  });
  return `${meshes}:${verts}`;
}

export function WastelandOverlay({ cells, surface, cellSize }: WastelandOverlayProps) {
  const root = useRef<Group>(null);
  const fps = useMemo(() => wastelandAreas(cells).map((a) => wastelandFootprint(a, cellSize)), [cells, cellSize]);
  const textures = useMemo(() => fps.map((fp) => paint(fp)), [fps]);
  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);

  const [geos, setGeos] = useState<(BufferGeometry | null)[]>([]);
  const signature = useRef('');
  const nextCheck = useRef(0);
  useFrame(({ clock }) => {
    const s = surface.current;
    const g = root.current;
    if (!s || !g || clock.elapsedTime < nextCheck.current) return;
    nextCheck.current = clock.elapsedTime + 1;
    const sig = surfaceSignature(s);
    if (sig === signature.current || sig.startsWith('0:')) return;
    signature.current = sig;
    indexMeshesForClicks(s);
    setGeos((old) => {
      old.forEach((geo) => geo?.dispose());
      return fps.map((fp) => drape(fp, g, s));
    });
  });
  // New cells → drape again on the next check.
  useEffect(() => {
    signature.current = '';
  }, [fps]);

  return (
    <group ref={root}>
      {geos.map((geo, i) => {
        const tex = textures[i];
        if (!geo || !tex) return null;
        return (
          <mesh key={i} geometry={geo} raycast={() => null} renderOrder={3}>
            <meshStandardMaterial
              map={tex}
              transparent
              roughness={1}
              metalness={0}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
            />
          </mesh>
        );
      })}
    </group>
  );
}
