/**
 * AcraMap.tsx — a top-down LABELLED map of Acra: our shared "builder tool".
 *
 * Renders the authored planet flat (north up) with biome colours + hillshade so the SHAPE reads
 * clearly, then overlays: (1) every named landform from the brief at its position, and (2) every
 * game piece we've placed. Purpose is communication — the founder can verify each documented feature
 * exists where it should and see where pieces sit, then point precisely at what's wrong.
 */
import { useEffect, useRef } from 'react';
import type { GeneratedAcra } from '../lib/acra';
import { PLANET_WORLD_RADIUS } from '../lib/planetPresets';

/** Normalised position on the disc: nx east+, nz south+ (north = −nz). |(nx,nz)| ≤ 1. */
export interface MapPoint {
  nx: number;
  nz: number;
}

export interface Placement extends MapPoint {
  kind: 'town' | 'truck' | 'barge';
  nation: 'A' | 'B';
}

/** Documented landforms from `Planet_Prompts.pdf`, keyed to where the generator places them. */
export interface Feature extends MapPoint {
  n: number; // label number
  name: string;
}

export const ACRA_FEATURES: Feature[] = [
  { n: 1, name: 'Central Sea', nx: 0.0, nz: -0.04 },
  { n: 2, name: 'Large Eastern Island', nx: 0.55, nz: 0.1 },
  { n: 3, name: 'Peninsular Plateau', nx: 0.22, nz: 0.26 },
  { n: 4, name: '2-tier Mesa', nx: 0.34, nz: -0.44 },
  { n: 5, name: 'Swampy Peninsula', nx: 0.04, nz: -0.58 },
  { n: 6, name: 'The Gorge (1-tile)', nx: 0.36, nz: 0.24 },
  { n: 7, name: 'Southern Cove', nx: 0.34, nz: 0.52 },
  { n: 8, name: 'Cape (N)', nx: -0.04, nz: -0.52 },
  { n: 9, name: 'NW Bay', nx: -0.42, nz: -0.42 },
  { n: 10, name: 'Sandstone Range', nx: -0.34, nz: -0.42 },
  { n: 11, name: 'Isl.1 W barrier', nx: -0.255, nz: 0.02 },
  { n: 12, name: 'Isl.2 NW barrier', nx: -0.21, nz: -0.16 },
  { n: 13, name: 'Isl.3 cove tropical', nx: 0.34, nz: 0.55 },
  { n: 14, name: 'Isl.4-6 archipelago', nx: 0.13, nz: 0.09 },
];

const SURFACE_COL: Record<string, [number, number, number]> = {
  beach: [217, 196, 138],
  sandbank: [201, 184, 132],
  jungle: [29, 74, 22],
  grass: [95, 133, 54],
  forest: [58, 97, 40],
  swamp: [63, 79, 42],
  mud: [110, 85, 53],
  savannah: [154, 143, 69],
  toxic: [201, 106, 30],
  sandstone: [192, 122, 52],
  brownRock: [107, 81, 56],
  rock: [122, 117, 108],
};

const NATION_COL = { A: '#3f82db', B: '#d84a3a' };
const KIND_GLYPH = { town: '▮', truck: '▪', barge: '◆' };

export function AcraMap({
  planet,
  placements,
  size = 460,
}: {
  planet: GeneratedAcra;
  placements: Placement[];
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const N = 300; // sample resolution (scaled up by CSS)
    canvas.width = N;
    canvas.height = N;
    const img = ctx.createImageData(N, N);
    const R = PLANET_WORLD_RADIUS;
    const maxDepth = 2.4 * planet.config.relief;
    const d = (R * 2) / N; // world step for hillshade neighbours

    for (let py = 0; py < N; py++) {
      for (let px = 0; px < N; px++) {
        const nx = (px / N) * 2 - 1;
        const nz = (py / N) * 2 - 1;
        const idx = (py * N + px) * 4;
        if (nx * nx + nz * nz > 1.0) {
          img.data[idx + 3] = 0; // transparent outside the disc
          continue;
        }
        const x = nx * R;
        const z = nz * R;
        const s = planet.sampleField(x, z);
        let r: number, g: number, b: number;
        if (!s.land) {
          const t = Math.max(0, Math.min(1, -s.elevation / maxDepth));
          // shallow teal → deep navy
          r = Math.round(60 + (10 - 60) * t);
          g = Math.round(140 + (40 - 140) * t);
          b = Math.round(150 + (70 - 150) * t);
        } else {
          const c = SURFACE_COL[s.surface] ?? [120, 120, 120];
          // hillshade: darken slopes facing away from a NW light.
          const eC = s.elevation;
          const eN = planet.field.sampleElevation(x, z - d);
          const eW = planet.field.sampleElevation(x - d, z);
          const slope = eC - eN + (eC - eW);
          const sh = Math.max(0.55, Math.min(1.25, 1 + slope * 0.35));
          r = Math.min(255, c[0] * sh);
          g = Math.min(255, c[1] * sh);
          b = Math.min(255, c[2] * sh);
        }
        img.data[idx] = r;
        img.data[idx + 1] = g;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [planet]);

  const toPct = (v: number) => ((v + 1) / 2) * 100;

  return (
    <div style={{ position: 'relative', width: size, height: size, flex: '0 0 auto' }}>
      <canvas
        ref={canvasRef}
        style={{ width: size, height: size, borderRadius: '50%', imageRendering: 'auto', background: '#05070d', display: 'block' }}
      />
      {/* quadrant compass */}
      {(['N', 'E', 'S', 'W'] as const).map((c, i) => {
        const pos = [
          { left: '50%', top: '1%' },
          { left: '97%', top: '50%' },
          { left: '50%', top: '97%' },
          { left: '1%', top: '50%' },
        ][i];
        return (
          <div key={c} style={{ position: 'absolute', transform: 'translate(-50%,-50%)', color: '#9db6d0', fontSize: 12, fontWeight: 700, ...pos }}>
            {c}
          </div>
        );
      })}
      {/* feature labels */}
      {ACRA_FEATURES.map((f) => (
        <div
          key={f.n}
          title={f.name}
          style={{
            position: 'absolute',
            left: `${toPct(f.nx)}%`,
            top: `${toPct(f.nz)}%`,
            transform: 'translate(-50%,-50%)',
            width: 17,
            height: 17,
            borderRadius: '50%',
            background: 'rgba(10,14,22,0.82)',
            border: '1px solid rgba(200,220,255,0.55)',
            color: '#eaf1fb',
            fontSize: 10,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'auto',
          }}
        >
          {f.n}
        </div>
      ))}
      {/* piece markers */}
      {placements.map((p, i) => (
        <div
          key={`p${i}`}
          title={`${p.kind} (${p.nation})`}
          style={{
            position: 'absolute',
            left: `${toPct(p.nx)}%`,
            top: `${toPct(p.nz)}%`,
            transform: 'translate(-50%,-50%)',
            color: NATION_COL[p.nation],
            fontSize: p.kind === 'town' ? 15 : 12,
            lineHeight: 1,
            textShadow: '0 0 3px #000, 0 0 3px #000',
            pointerEvents: 'none',
          }}
        >
          {KIND_GLYPH[p.kind]}
        </div>
      ))}
    </div>
  );
}
