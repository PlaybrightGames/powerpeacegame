/** Types for `inspect-pieces.mjs`, so the pack integration tests can use its measurements. */
export interface MarkerCoverage {
  hasMarker: boolean;
  fromMaterial: boolean;
  texels: number;
  texelShare: number;
}

export interface PieceInspection extends MarkerCoverage {
  file: string;
  kb: number;
  /** Authored bounding box [width, height, depth], every node transform applied. */
  size: [number, number, number];
  triangles: number;
  materials: number;
  images: number;
}

export function inspect(path: string): PieceInspection;

/** Share of a file's texels painted the mines' resource marker #FF0D00 (0 when it has none). */
export function redMarkerShare(path: string): number;
