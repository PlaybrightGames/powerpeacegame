/**
 * CellLabelOverlay — the painted labels drawn ON a planet while the host paints.
 *
 * One flat, see-through hexagon per labelled cell, coloured by terrain or by owner (whichever
 * layer the host is painting). Drawn as ONE instanced mesh, so a whole planet of ~400 cells is a
 * single draw call. It lives inside the tile's spinning group, so it turns with the planet.
 *
 * Host-only and only while painting: players never see it, and nothing about it is in the rules.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { Color, DoubleSide, Matrix4, Quaternion, Vector3, type InstancedMesh } from 'three';
import type { LabelSet } from '../lib/cellLabels';
import type { PaintLayer } from '../lib/cellPaint';
import { axialToWorld } from '../lib/hex';
import { planetLayout } from '../lib/planetPresets';
import type { GeneratedPlanet } from '../lib/generatePlanet';
import { TERRAIN_SWATCH, ownerSwatch } from './cellPaintStyle';

export interface CellLabelOverlayProps {
  labels: LabelSet;
  layer: PaintLayer;
  /** The host's nation colours, for the owners layer. */
  chosenColors?: Readonly<Record<string, string>>;
  /** Supplies each cell's ground height, so a hex sits on the planet rather than at y=0. */
  planet: GeneratedPlanet;
  cellSize: number;
}

/** How far above the sampled ground the hexes float: clear of the art's bumps, not a hovering sheet. */
const LIFT = 0.12;
/** Slightly smaller than a cell, so neighbouring cells read as separate tiles. */
const INSET = 0.9;

// Flat on the ground: the circle is built in the XY plane; lay it down into XZ. Six segments put a
// corner on +x — a flat-top hexagon, matching the board's `flat` hex layout.
const LAY_FLAT = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

export function CellLabelOverlay({ labels, layer, chosenColors, planet, cellSize }: CellLabelOverlayProps) {
  const meshRef = useRef<InstancedMesh>(null);
  const cells = useMemo(() => [...labels.cells.values()], [labels]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const layout = planetLayout(cellSize);
    const m = new Matrix4();
    const pos = new Vector3();
    const scale = new Vector3(1, 1, 1);
    const color = new Color();
    cells.forEach((cell, i) => {
      const w = axialToWorld(cell, layout);
      pos.set(w.x, planet.field.get(cell.q, cell.r) + LIFT, w.z);
      mesh.setMatrixAt(i, m.compose(pos, LAY_FLAT, scale));
      color.set(layer === 'terrain' ? TERRAIN_SWATCH[cell.terrain] : ownerSwatch(cell.owner, chosenColors));
      mesh.setColorAt(i, color);
    });
    mesh.count = cells.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [cells, layer, chosenColors, planet, cellSize]);

  // Remount when the cell COUNT changes: an instanced mesh's capacity is fixed at creation.
  return (
    <instancedMesh
      key={cells.length}
      ref={meshRef}
      args={[undefined, undefined, cells.length]}
      raycast={() => null}
      renderOrder={2}
    >
      <circleGeometry args={[cellSize * INSET, 6]} />
      <meshBasicMaterial
        transparent
        opacity={layer === 'terrain' ? 0.6 : 0.55}
        depthWrite={false}
        side={DoubleSide}
        toneMapped={false}
      />
    </instancedMesh>
  );
}
