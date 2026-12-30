import { edgeKey, faceNormals, normalize, vertex } from './mesh';
import { slice, triangulate, type Face, type FaceMesh } from './slice';
import type { Body, MeshData, ReliefParams, Vec3, WeaveParams } from './types';
import { toTileSpace, unwrap } from './unwrap';
import { sampleWeave } from './weave';

export const MAX_TRIANGLES = 3_000_000;
/** Fewest mesh cells across one tow; below this its rounded top turns into a ridge. */
const MIN_CELLS_PER_TOW = 6;
/** Rows of cells across the transition to the untouched border. */
const FADE_STEPS = 3;

export interface Relief extends MeshData {
  /** Triangle of the input body each triangle came from. */
  source: Uint32Array;
  /** Smoothing group per triangle: one per visible stretch of tow, one per untouched region. */
  group: Int32Array;
}

/**
 * Turn the weave into real geometry. The selected faces are cut along a grid aligned with
 * the weave, so every groove between tows runs exactly along mesh edges, and then their
 * vertices are moved. Vertices on the selection border stay put. The input is not modified.
 */
export function bakeRelief(body: Body, selected: Uint8Array, weave: WeaveParams, relief: ReliefParams): Relief {
  const cells = Math.max(MIN_CELLS_PER_TOW, Math.ceil(weave.towWidth / relief.edge));
  const cellSize = weave.towWidth / cells;
  const perTile = 2 * weave.float * cells;
  const area = body.regions.length ? selectedArea(body, selected) : 0;
  if ((area / cellSize ** 2) * 3 > MAX_TRIANGLES) throw new Error('三角面过多，请增大网格精度数值');

  const tile = toTileSpace(unwrap(body, selected), weave);
  let mesh: FaceMesh = {
    positions: Array.from(body.positions),
    faces: Array.from(selected, (_, f) => ({
      loop: [0, 1, 2].map((k) => body.indices[f * 3 + k]),
      attributes: [0, 1].map((axis) => [0, 1, 2].map((k) => tile[f * 6 + k * 2 + axis])),
      source: f,
    })),
  };
  const isSelected = (face: Face) => selected[face.source] === 1;
  for (const axis of [0, 1])
    mesh = slice(mesh, (face) => (isSelected(face) ? face.attributes[axis].map((x) => x * perTile) : null));

  if (relief.fade > 0) {
    // Cut parallel to the border too, so the transition strip is as clean as the grooves.
    const distance = borderDistance(mesh, isSelected, relief.fade + 2 * cellSize);
    const known = new Map<number, number>();
    const level = (v: number) => {
      let d = known.get(v);
      if (d === undefined) known.set(v, (d = (distance(v) / relief.fade) * FADE_STEPS));
      return d;
    };
    mesh = slice(mesh, (face) => (isSelected(face) ? face.loop.map(level) : null), FADE_STEPS);
  }

  const heights = displacedHeights(mesh, isSelected, weave, relief);
  const indices: number[] = [];
  const source: number[] = [];
  const group: number[] = [];
  for (const face of mesh.faces) {
    const id = isSelected(face) ? -1 - towAt(face, weave.float) : body.faceRegion[face.source];
    triangulate(face.loop, mesh.positions, (a, b, c) => {
      indices.push(a, b, c);
      source.push(face.source);
      group.push(id);
    });
  }
  const positions = displace(mesh.positions, indices, (t) => selected[source[t]] === 1, heights);
  return { positions, indices: new Uint32Array(indices), source: new Uint32Array(source), group: new Int32Array(group) };
}

/** Number of the visible tow stretch a face lies on. Only has to differ between neighbours. */
function towAt(face: Face, float: WeaveParams['float']) {
  const [s, t] = face.attributes.map((a) => (a.reduce((sum, x) => sum + x, 0) / a.length) * 2 * float);
  let [i, j] = [Math.floor(s), Math.floor(t)];
  const { warp, step } = sampleWeave(s / (2 * float), t / (2 * float), float);
  // Step back to where this stretch surfaces, so all its cells get the same number.
  if (warp) j -= step;
  else i -= step;
  const wrap = (x: number) => ((x % 1024) + 1024) % 1024;
  return (wrap(i) * 1024 + wrap(j)) * 2 + (warp ? 1 : 0);
}

function selectedArea(body: Body, selected: Uint8Array) {
  const { areas } = faceNormals(body.positions, body.indices);
  return areas.reduce((sum, a, f) => sum + (selected[f] ? a : 0), 0);
}

/** Signed offset along the surface normal per vertex, in mm. */
function displacedHeights(mesh: FaceMesh, isSelected: (f: Face) => boolean, weave: WeaveParams, relief: ReliefParams) {
  const offset = new Float64Array(mesh.positions.length / 3);
  const done = new Uint8Array(offset.length);
  const distance = borderDistance(mesh, isSelected, Math.max(relief.fade, 1e-6));
  for (const face of mesh.faces) {
    if (!isSelected(face)) continue;
    face.loop.forEach((v, i) => {
      if (done[v]) return;
      done[v] = 1;
      const { height } = sampleWeave(face.attributes[0][i], face.attributes[1][i], weave.float);
      const d = distance(v);
      const x = relief.fade > 0 ? Math.min(1, d / relief.fade) : d > 0 ? 1 : 0;
      offset[v] = relief.depth * (relief.direction === 'out' ? height : height - 1) * x * x * (3 - 2 * x);
    });
  }
  return offset;
}

function displace(positions: number[], indices: number[], isSelected: (t: number) => boolean, offset: Float64Array) {
  const { normals, areas } = faceNormals(positions, indices);
  const direction = new Float64Array(positions.length);
  for (let c = 0; c < indices.length; c++) {
    const t = Math.floor(c / 3);
    if (!isSelected(t)) continue;
    for (let k = 0; k < 3; k++) direction[indices[c] * 3 + k] += normals[t][k] * areas[t];
  }
  const out = new Float32Array(positions);
  for (let v = 0; v < offset.length; v++) {
    if (!offset[v]) continue;
    const n = normalize(vertex(direction, v));
    for (let k = 0; k < 3; k++) out[v * 3 + k] = positions[v * 3 + k] + n[k] * offset[v];
  }
  return out;
}

/** Distance from a vertex to the edge of the selection, exact up to `reach` and capped there. */
function borderDistance({ positions, faces }: FaceMesh, isSelected: (f: Face) => boolean, reach: number) {
  const vertexCount = positions.length / 3;
  const balance = new Map<number, number>();
  for (const face of faces) {
    if (!isSelected(face)) continue;
    face.loop.forEach((a, i) => {
      const key = edgeKey(a, face.loop[(i + 1) % face.loop.length], vertexCount);
      balance.set(key, (balance.get(key) ?? 0) + 1);
    });
  }
  const onBorder = new Uint8Array(vertexCount);
  const size = Math.max(reach, 0.05);
  const cell = (x: number) => Math.floor(x / size);
  const grid = new Map<string, [Vec3, Vec3][]>();
  for (const [key, uses] of balance) {
    if (uses !== 1) continue; // shared by two selected faces: interior
    const ends = [Math.floor(key / vertexCount), key % vertexCount];
    for (const v of ends) onBorder[v] = 1;
    const segment = ends.map((v) => vertex(positions, v)) as [Vec3, Vec3];
    const lo = [0, 1, 2].map((k) => cell(Math.min(segment[0][k], segment[1][k])));
    const hi = [0, 1, 2].map((k) => cell(Math.max(segment[0][k], segment[1][k])));
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          const id = `${x},${y},${z}`;
          const bucket = grid.get(id);
          if (bucket) bucket.push(segment);
          else grid.set(id, [segment]);
        }
  }
  return (v: number) => {
    if (onBorder[v]) return 0;
    const p = vertex(positions, v);
    const [cx, cy, cz] = p.map(cell);
    let nearest = reach;
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++)
        for (let z = cz - 1; z <= cz + 1; z++)
          for (const [a, b] of grid.get(`${x},${y},${z}`) ?? []) nearest = Math.min(nearest, segmentDistance(p, a, b));
    return nearest;
  };
}

function segmentDistance(p: Vec3, a: Vec3, b: Vec3) {
  const [x, y, z] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const along = ((p[0] - a[0]) * x + (p[1] - a[1]) * y + (p[2] - a[2]) * z) / (x * x + y * y + z * z || 1);
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - y * t, p[2] - a[2] - z * t);
}
