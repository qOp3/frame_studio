import { dot, edgeKey, faceNormals, normalize, sub, vertex } from './mesh';
import { createRaycaster } from './raycast';
import { slice, triangulate, type Face, type FaceMesh } from './slice';
import { MIN_WALL, type Body, type MeshData, type ReliefParams, type Vec3, type WeaveParams } from './types';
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
  /** True if the relief had to be made shallower somewhere to keep the wall printable. */
  limited: boolean;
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

  const smooth = smoothNormals(body);
  const tile = toTileSpace(unwrap(body, selected), weave);
  let mesh: FaceMesh = {
    positions: Array.from(body.positions),
    faces: Array.from(selected, (_, f) => ({
      loop: [0, 1, 2].map((k) => body.indices[f * 3 + k]),
      // Weave coordinates (2) and the direction to move in (3), interpolated wherever a face is cut.
      attributes: [
        ...[0, 1].map((axis) => [0, 1, 2].map((k) => tile[f * 6 + k * 2 + axis])),
        ...[0, 1, 2].map((axis) => [0, 1, 2].map((k) => smooth[f * 9 + k * 3 + axis])),
      ],
      source: f,
    })),
  };
  const isSelected = (face: Face) => selected[face.source] === 1;
  for (const axis of [0, 1])
    mesh = slice(mesh, (face) => (isSelected(face) ? face.attributes[axis].map((x) => x * perTile) : null));

  if (relief.fade > 0) {
    // Cut parallel to the border too, so the transition strip is as clean as the grooves.
    const distance = borderDistance(mesh, isSelected, body, relief.fade + 2 * cellSize);
    const known = new Map<number, number>();
    const level = (v: number) => {
      let d = known.get(v);
      if (d === undefined) known.set(v, (d = (distance(v) / relief.fade) * FADE_STEPS));
      return d;
    };
    mesh = slice(mesh, (face) => (isSelected(face) ? face.loop.map(level) : null), FADE_STEPS);
  }

  const groups = towGroups(mesh, isSelected, body, weave.float);
  const indices: number[] = [];
  const source: number[] = [];
  const group: number[] = [];
  mesh.faces.forEach((face, i) =>
    triangulate(face.loop, mesh.positions, (a, b, c) => {
      indices.push(a, b, c);
      source.push(face.source);
      group.push(groups[i]);
    }),
  );

  const normals = moveDirections(mesh, isSelected);
  const offset = weaveOffsets(mesh, isSelected, body, weave, relief);
  const limited = relief.direction === 'in' && keepWalls(body, mesh, isSelected, normals, offset);
  const positions = new Float32Array(mesh.positions);
  for (let v = 0; v < offset.length; v++)
    if (offset[v]) for (let k = 0; k < 3; k++) positions[v * 3 + k] = mesh.positions[v * 3 + k] + normals[v * 3 + k] * offset[v];
  return {
    positions,
    indices: new Uint32Array(indices),
    source: new Uint32Array(source),
    group: new Int32Array(group),
    limited,
  };
}

/**
 * Smoothing group per face: selected faces belong together until a groove separates them,
 * so each visible stretch of tow is shaded as one smooth surface.
 */
function towGroups(mesh: FaceMesh, isSelected: (f: Face) => boolean, body: Body, float: WeaveParams['float']) {
  const vertexCount = mesh.positions.length / 3;
  const parent = mesh.faces.map((_, i) => i);
  const find = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const height = (s: number, t: number) => sampleWeave(s, t, float).height;
  const seen = new Map<number, number>();
  mesh.faces.forEach((face, i) => {
    if (!isSelected(face)) return;
    const [s, t] = face.attributes;
    face.loop.forEach((v, k) => {
      const m = (k + 1) % face.loop.length;
      const key = edgeKey(v, face.loop[m], vertexCount);
      const other = seen.get(key);
      if (other === undefined) {
        seen.set(key, i);
        return;
      }
      if (body.faceRegion[face.source] !== body.faceRegion[mesh.faces[other].source]) return;
      const FLOOR = 1e-3;
      const groove =
        height(s[k], t[k]) < FLOOR && height(s[m], t[m]) < FLOOR && height((s[k] + s[m]) / 2, (t[k] + t[m]) / 2) < FLOOR;
      if (!groove) parent[find(i)] = find(other);
    });
  });
  return mesh.faces.map((face, i) => (isSelected(face) ? -1 - find(i) : body.faceRegion[face.source]));
}

function selectedArea(body: Body, selected: Uint8Array) {
  const { areas } = faceNormals(body.positions, body.indices);
  return areas.reduce((sum, a, f) => sum + (selected[f] ? a : 0), 0);
}

/** Signed offset along the surface normal per vertex, in mm. */
function weaveOffsets(mesh: FaceMesh, isSelected: (f: Face) => boolean, body: Body, weave: WeaveParams, relief: ReliefParams) {
  const offset = new Float64Array(mesh.positions.length / 3);
  const done = new Uint8Array(offset.length);
  const distance = borderDistance(mesh, isSelected, body, Math.max(relief.fade, 1e-6));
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

/** Reduce inward offsets wherever they would leave less than MIN_WALL of material. Returns whether any were. */
function keepWalls(body: Body, mesh: FaceMesh, isSelected: (f: Face) => boolean, normals: Float64Array, offset: Float64Array) {
  const cast = createRaycaster(body);
  const allowed = new Float64Array(offset.length).fill(NaN);
  const room = (v: number) => {
    if (Number.isNaN(allowed[v])) {
      const inward = vertex(normals, v).map((x) => -x) as Vec3;
      allowed[v] = Math.max(0, (cast(vertex(mesh.positions, v), inward) ?? Infinity) - MIN_WALL);
    }
    return allowed[v];
  };
  const limit = new Float64Array(offset.length).fill(Infinity);
  for (const face of mesh.faces) {
    if (!isSelected(face)) continue;
    // The whole face obeys its thinnest corner, so a pocket between two vertices is not missed.
    const least = Math.min(...face.loop.map((v) => (offset[v] ? room(v) : Infinity)));
    for (const v of face.loop) limit[v] = Math.min(limit[v], least);
  }
  let limited = false;
  for (let v = 0; v < offset.length; v++) {
    if (-offset[v] <= limit[v]) continue;
    offset[v] = -limit[v];
    limited = true;
  }
  return limited;
}

/**
 * Normals per face corner, averaged over the faces of the same region around that corner.
 * Interpolating them makes neighbouring vertices on a coarsely meshed rounded corner move in
 * nearly the same direction; with one normal per facet, thin slivers there would flip over.
 */
function smoothNormals({ positions, indices, faceRegion }: Body) {
  const { normals } = faceNormals(positions, indices);
  const key = (c: number) => indices[c] * (faceRegion.length + 1) + faceRegion[Math.floor(c / 3)];
  const sums = new Map<number, Vec3>();
  for (let c = 0; c < indices.length; c++) {
    const f = Math.floor(c / 3);
    const corner = vertex(positions, indices[c]);
    const [a, b] = [1, 2].map((k) => normalize(sub(vertex(positions, indices[f * 3 + ((c - f * 3 + k) % 3)]), corner)));
    // Weighting by the angle at the corner makes the result independent of the triangulation.
    const angle = Math.acos(Math.min(1, Math.max(-1, dot(a, b))));
    const sum = sums.get(key(c)) ?? [0, 0, 0];
    sums.set(key(c), sum.map((x, i) => x + normals[f][i] * angle) as Vec3);
  }
  const out = new Float64Array(indices.length * 3);
  for (let c = 0; c < indices.length; c++) out.set(normalize(sums.get(key(c))!), c * 3);
  return out;
}

/** Unit direction per vertex of the sliced mesh; only set where the surface is selected. */
function moveDirections(mesh: FaceMesh, isSelected: (f: Face) => boolean) {
  const out = new Float64Array(mesh.positions.length);
  for (const face of mesh.faces) {
    if (!isSelected(face)) continue;
    face.loop.forEach((v, i) => out.set(normalize([2, 3, 4].map((k) => face.attributes[k][i]) as Vec3), v * 3));
  }
  return out;
}

/**
 * Distance from a vertex to the edge of its textured region, exact up to `reach` and capped there.
 * Edges between two selected regions count too: the crease between wall and top stays as it is,
 * because carving both sides of it at once would fold the surface over itself.
 */
function borderDistance({ positions, faces }: FaceMesh, isSelected: (f: Face) => boolean, body: Body, reach: number) {
  const vertexCount = positions.length / 3;
  /** Region on one side of an edge, or -1 once the same region was found on the other side. */
  const open = new Map<number, number>();
  for (const face of faces) {
    if (!isSelected(face)) continue;
    face.loop.forEach((a, i) => {
      const key = edgeKey(a, face.loop[(i + 1) % face.loop.length], vertexCount);
      const region = body.faceRegion[face.source];
      open.set(key, open.get(key) === region ? -1 : region);
    });
  }
  const onBorder = new Uint8Array(vertexCount);
  const size = Math.max(reach, 0.05);
  const cell = (x: number) => Math.floor(x / size);
  const grid = new Map<string, [Vec3, Vec3][]>();
  for (const [key, region] of open) {
    if (region === -1) continue; // inside one region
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
