/** Everything in core is plain data (typed arrays, millimetres) so it can cross a worker boundary or run in Node. */

export type Vec3 = [number, number, number];

export type RegionKind = 'side' | 'top' | 'bottom' | 'slant';

export interface Region {
  id: number;
  kind: RegionKind;
  /** Side region that faces away from the body, as opposed to an inner wall. */
  outer: boolean;
  area: number;
}

export interface Body {
  name: string;
  /** Welded vertices, xyz in mm. */
  positions: Float32Array;
  indices: Uint32Array;
  /** Region id of every triangle. */
  faceRegion: Uint32Array;
  regions: Region[];
}

export interface Model {
  name: string;
  /** Factor that was applied to the file's coordinates to get mm. */
  unitScale: number;
  bodies: Body[];
}

export interface WeaveParams {
  /** Tows passed over before going under: 1 = plain weave, 2 = 2x2 twill. */
  float: 1 | 2;
  /** Width of one tow (fibre bundle) in mm. */
  towWidth: number;
  angle: 0 | 45;
}

export interface ReliefParams {
  /** Peak-to-valley depth in mm. */
  depth: number;
  /** 'in' carves and keeps the outer dimensions, 'out' adds material. */
  direction: 'in' | 'out';
  /** Largest mesh cell size in mm. */
  edge: number;
  /** Width of the flat transition along the selection border in mm. */
  fade: number;
}

/** Walls thinner than this (two 0.4 mm extrusion lines) are likely to print badly. */
export const MIN_WALL = 0.8;

export interface BakedBody {
  mesh: MeshData;
  /** Shading normal per triangle corner. */
  normals: Float32Array;
  /** Region id per triangle, so clicks on the relief can still select regions. */
  faceRegion: Uint32Array;
  /** Thinnest material left behind the relief in mm, or null if it could not be measured. */
  wall: number | null;
}

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
}
