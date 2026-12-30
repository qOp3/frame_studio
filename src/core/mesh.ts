import type { Vec3 } from './types';

export const UP: Vec3 = [0, 0, 1];

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const vertex = (p: ArrayLike<number>, i: number): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];

/** Merge coincident corners of a triangle soup and drop triangles that collapse. */
export function weld(soup: ArrayLike<number>, scale: number, tolerance = 1e-3) {
  const ids = new Map<string, number>();
  const positions: number[] = [];
  const indices: number[] = [];
  for (let c = 0; c + 8 < soup.length; c += 9) {
    const tri: number[] = [];
    for (let k = 0; k < 9; k += 3) {
      const p = [soup[c + k] * scale, soup[c + k + 1] * scale, soup[c + k + 2] * scale];
      const key = p.map((v) => Math.round(v / tolerance)).join();
      let id = ids.get(key);
      if (id === undefined) {
        id = positions.length / 3;
        ids.set(key, id);
        positions.push(...p);
      }
      tri.push(id);
    }
    if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[2] !== tri[0]) indices.push(...tri);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

export function faceNormals(positions: ArrayLike<number>, indices: ArrayLike<number>) {
  const count = indices.length / 3;
  const normals: Vec3[] = new Array(count);
  const areas = new Float64Array(count);
  for (let f = 0; f < count; f++) {
    const a = vertex(positions, indices[f * 3]);
    const n = cross(
      sub(vertex(positions, indices[f * 3 + 1]), a),
      sub(vertex(positions, indices[f * 3 + 2]), a),
    );
    areas[f] = Math.hypot(...n) / 2;
    normals[f] = normalize(n);
  }
  return { normals, areas };
}

/**
 * Shading normals, one per triangle corner: smooth across gentle bends, sharp across creases
 * over 30 degrees. If `groups` is given, sharp exactly between groups (and at bends over 60 degrees).
 */
export function creasedNormals(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  groups?: ArrayLike<number>,
): Float32Array {
  const { normals, areas } = faceNormals(positions, indices);
  const start = new Uint32Array(positions.length / 3 + 1);
  for (let c = 0; c < indices.length; c++) start[indices[c] + 1]++;
  for (let v = 1; v < start.length; v++) start[v] += start[v - 1];
  const cursor = start.slice();
  const around = new Uint32Array(indices.length);
  for (let c = 0; c < indices.length; c++) around[cursor[indices[c]]++] = Math.floor(c / 3);

  const crease = Math.cos(Math.PI / 6);
  const out = new Float32Array(indices.length * 3);
  for (let c = 0; c < indices.length; c++) {
    const face = Math.floor(c / 3);
    const own = normals[face];
    const sum: Vec3 = [0, 0, 0];
    for (let i = start[indices[c]]; i < start[indices[c] + 1]; i++) {
      const f = around[i];
      if (groups ? groups[f] !== groups[face] || dot(own, normals[f]) < 0.5 : dot(own, normals[f]) < crease) continue;
      for (let k = 0; k < 3; k++) sum[k] += normals[f][k] * areas[f];
    }
    out.set(normalize(sum), c * 3);
  }
  return out;
}

/** Undirected edge key that stays an exact integer for up to ~90M vertices. */
export const edgeKey = (a: number, b: number, vertexCount: number) =>
  a < b ? a * vertexCount + b : b * vertexCount + a;

export function edgeFaces(indices: ArrayLike<number>, vertexCount: number) {
  const edges = new Map<number, number[]>();
  for (let c = 0; c < indices.length; c++) {
    const f = Math.floor(c / 3);
    const key = edgeKey(indices[c], indices[f * 3 + ((c + 1) % 3)], vertexCount);
    const faces = edges.get(key);
    if (faces) faces.push(f);
    else edges.set(key, [f]);
  }
  return edges;
}

export function faceNeighbours(indices: ArrayLike<number>, vertexCount: number) {
  const out: number[][] = Array.from({ length: indices.length / 3 }, () => []);
  for (const faces of edgeFaces(indices, vertexCount).values())
    for (const a of faces) for (const b of faces) if (a !== b) out[a].push(b);
  return out;
}
