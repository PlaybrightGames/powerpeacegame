/**
 * Turns a heightfield (game truth, `src/lib/heightfield.ts`) into planet
 * *appearance*: a **smooth, continuous terrain surface** draped over the
 * elevation field — a Google-Earth-style 3D map tile, not blocky steps.
 *
 * This is the "art" side of `ART_SPEC.md` §0/§3. The mesh samples the field's
 * *continuous* `sampleElevation(x,z)`, so it reads as smooth rolling terrain yet
 * still passes through every hex-centre value — a piece seated at
 * `groundElevationAt(q,r)` rests exactly on the surface (conformance is tested).
 *
 * Everything is generated from code + the seeded field: no external art, no
 * baked lighting/position (§0), no game rules. Uses three.js, so it lives under
 * `src/board/`, not `src/lib/`.
 */
import * as THREE from 'three';
import { axialToWorld, type Layout } from '../lib/hex';
import type { Heightfield } from '../lib/heightfield';
import { makeNoise2D, fbm2D } from '../lib/noise';

/** Highest world-space distance from centre a cell reaches — the tile radius. */
export function planetWorldRadius(field: Heightfield, layout: Layout): number {
  let max = 0;
  for (const cell of field.cells) {
    const p = axialToWorld({ q: cell.q, r: cell.r }, layout);
    max = Math.max(max, Math.hypot(p.x, p.z));
  }
  return max + layout.size; // + one hex so the rim corners are included
}

export interface SmoothTerrainOptions {
  /** Concentric rings from centre to rim — higher = smoother relief. */
  rings: number;
  /** Angular segments around — higher = rounder tile. */
  sectors: number;
  /** World-units per texture tile for the detail map. */
  uvScale: number;
  /**
   * Optional per-vertex colour override `(x, z, elevation, slopeUp) → colour`. When omitted the
   * satellite elevation ramp is used. Supply this to colour by **biome type** (game truth) so the
   * rendered surface matches the terrain the engine plays on — the same field that bakes to mapData.
   */
  colorFn?: (x: number, z: number, elevation: number, slopeUp: number, out: THREE.Color) => THREE.Color;
  /**
   * Explicit tile radius in world units. When set, the disc is built to exactly this radius instead
   * of the hex extent — so the planet's physical size is fixed (r=25) and independent of hex count.
   */
  tileRadius?: number;
}

// ── Satellite-style colour ramp ──────────────────────────────────────────────

interface ColorStop {
  t: number;
  color: THREE.Color;
}
const c = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

// Natural terrain stops keyed by `t` = height above sea, normalised to the peak.
const LAND_STOPS: ColorStop[] = [
  { t: 0.0, color: c(0.82, 0.76, 0.56) }, // shoreline sand
  { t: 0.06, color: c(0.5, 0.58, 0.33) }, // coastal grass
  { t: 0.22, color: c(0.32, 0.5, 0.26) }, // lowland green
  { t: 0.45, color: c(0.2, 0.38, 0.19) }, // forest
  { t: 0.64, color: c(0.44, 0.38, 0.28) }, // highland earth
  { t: 0.82, color: c(0.46, 0.44, 0.42) }, // bare rock
  { t: 1.0, color: c(0.95, 0.96, 0.98) }, // snow cap
];
const SHALLOW = c(0.16, 0.42, 0.5); // submerged shelf (seen through water)
const DEEP = c(0.05, 0.16, 0.3); // deep seabed
const ROCK = c(0.4, 0.38, 0.36); // cliff colour mixed in on steep slopes

function rampColor(stops: ColorStop[], t: number, out: THREE.Color): THREE.Color {
  if (t <= stops[0].t) return out.copy(stops[0].color);
  const last = stops[stops.length - 1];
  if (t >= last.t) return out.copy(last.color);
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i].t) {
      const a = stops[i - 1];
      const b = stops[i];
      const f = (t - a.t) / (b.t - a.t || 1);
      return out.copy(a.color).lerp(b.color, f);
    }
  }
  return out.copy(last.color);
}

/**
 * Colour a surface vertex like satellite terrain: elevation bands for land,
 * a depth gradient underwater, with extra rock blended in on steep slopes.
 * @param slopeUp surface normal's Y (1 = flat ground, 0 = vertical cliff).
 */
export function satelliteColor(
  elevation: number,
  seaLevelY: number,
  maxElevation: number,
  slopeUp: number,
  out = new THREE.Color(),
): THREE.Color {
  if (elevation < seaLevelY) {
    const d = seaLevelY > 0 ? Math.min(1, (seaLevelY - elevation) / seaLevelY) : 0;
    return out.copy(SHALLOW).lerp(DEEP, d);
  }
  const land = Math.max(1e-6, maxElevation - seaLevelY);
  const t = Math.min(1, (elevation - seaLevelY) / land);
  rampColor(LAND_STOPS, t, out);
  // Steep faces trend toward exposed rock (less on gentle ground / snow caps).
  const rockMix = THREE.MathUtils.smoothstep(slopeUp, 0.35, 0.72); // 0 steep → 1 flat
  return out.lerp(ROCK, (1 - rockMix) * 0.6 * (1 - THREE.MathUtils.smoothstep(t, 0.82, 1)));
}

// ── Smooth draped terrain surface ────────────────────────────────────────────

/**
 * Build a smooth terrain surface as an indexed polar disc grid, displaced by the
 * field's continuous elevation. Indexed (shared vertices) so `computeVertexNormals`
 * yields smooth shading; carries per-vertex satellite COLOUR and world-planar UV.
 */
export function buildSmoothTerrainGeometry(
  field: Heightfield,
  layout: Layout,
  opts: SmoothTerrainOptions,
): THREE.BufferGeometry {
  const { rings, sectors, uvScale, colorFn, tileRadius } = opts;
  const tileR = tileRadius ?? planetWorldRadius(field, layout);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushVert = (x: number, z: number) => {
    const y = field.sampleElevation(x, z);
    positions.push(x, y, z);
    uvs.push(x * uvScale, z * uvScale);
  };

  // Centre vertex (index 0), then `rings` concentric rings of `sectors` verts.
  pushVert(0, 0);
  const ringBase = (i: number) => 1 + (i - 1) * sectors; // first index of ring i (1..rings)
  const at = (i: number, j: number) => ringBase(i) + (((j % sectors) + sectors) % sectors);

  for (let i = 1; i <= rings; i++) {
    const r = (i / rings) * tileR;
    for (let j = 0; j < sectors; j++) {
      const theta = (j / sectors) * Math.PI * 2;
      pushVert(Math.cos(theta) * r, Math.sin(theta) * r);
    }
  }

  // Inner fan (centre → ring 1).
  for (let j = 0; j < sectors; j++) {
    indices.push(0, at(1, j), at(1, j + 1));
  }
  // Quad bands between successive rings. The split diagonal alternates per quad
  // (checkerboard) so the triangulation doesn't form one systematic diagonal
  // grain — which would read as streaks across the slowly spinning surface.
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < sectors; j++) {
      const a = at(i, j);
      const b = at(i, j + 1);
      const cc = at(i + 1, j);
      const d = at(i + 1, j + 1);
      if ((i + j) % 2 === 0) {
        indices.push(a, cc, d, a, d, b);
      } else {
        indices.push(a, cc, b, b, cc, d);
      }
    }
  }

  // Normals computed **analytically** from the elevation-field gradient, not
  // from the triangle mesh (`computeVertexNormals`). Mesh-derived normals expose
  // the grid's triangulation as diagonal hatching under grazing light — very
  // visible on a slowly spinning planet. The field gradient is smooth and
  // topology-independent, so the surface shades cleanly.
  const EPS = 0.02;
  const grad = (x: number, z: number) => {
    const hx = (field.sampleElevation(x + EPS, z) - field.sampleElevation(x - EPS, z)) / (2 * EPS);
    const hz = (field.sampleElevation(x, z + EPS) - field.sampleElevation(x, z - EPS)) / (2 * EPS);
    let nx = -hx, ny = 1, nz = -hz;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    return [nx, ny, nz] as const;
  };

  const vertCount = positions.length / 3;
  const normals = new Float32Array(positions.length);
  const colors = new Float32Array(positions.length);
  const col = new THREE.Color();
  for (let v = 0; v < vertCount; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    const [nx, ny, nz] = grad(x, z);
    normals[v * 3] = nx;
    normals[v * 3 + 1] = ny;
    normals[v * 3 + 2] = nz;
    if (colorFn) colorFn(x, z, y, ny, col);
    else satelliteColor(y, field.seaLevelY, field.params.maxElevation, ny, col);
    colors[v * 3] = col.r;
    colors[v * 3 + 1] = col.g;
    colors[v * 3 + 2] = col.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

// ── Procedural PBR detail textures (fine surface relief) ─────────────────────

function dataTexture(size: number, fill: (x: number, y: number) => [number, number, number, number]): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * size + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Tangent-space normal map from seeded fBm — fine relief so the surface isn't plastic. */
export function makeDetailNormalTexture(seed: number, size = 256, strength = 1.2): THREE.DataTexture {
  const noise = makeNoise2D(seed);
  const h = (x: number, y: number) => fbm2D(noise, (x / size) * 8, (y / size) * 8, { octaves: 4 });
  return dataTexture(size, (x, y) => {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
    const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    const nx = -dx, ny = -dy, nz = 1;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [
      Math.round(((nx / len) * 0.5 + 0.5) * 255),
      Math.round(((ny / len) * 0.5 + 0.5) * 255),
      Math.round(((nz / len) * 0.5 + 0.5) * 255),
      255,
    ];
  });
}

/** Procedural roughness map — mottled so highlights break up naturally. */
export function makeRoughnessTexture(seed: number, size = 256): THREE.DataTexture {
  const noise = makeNoise2D(seed + 7);
  return dataTexture(size, (x, y) => {
    const n = fbm2D(noise, (x / size) * 6, (y / size) * 6, { octaves: 3 });
    const v = Math.round((0.6 + n * 0.35) * 255);
    return [v, v, v, 255];
  });
}
