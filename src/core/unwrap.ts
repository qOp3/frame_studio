import { UP, cross, dot, faceNeighbours, faceNormals, normalize, sub, vertex } from './mesh';
import type { Body, Vec3, WeaveParams } from './types';

export interface Unwrap {
  /** Per triangle corner (u, v) in mm; zero for faces that are not selected. */
  uv: Float32Array;
  /** Per triangle: length of the closed loop its wall forms, or 0 if the wall is open. */
  loop: Float32Array;
}

/**
 * Lay the selected faces out flat, in mm.
 *
 * Walls: v is the height and u the distance walked around the perimeter, so the pattern
 * runs through corners without stretching. u is propagated from face to face; arriving
 * back at a visited face with a different u reveals the loop length.
 *
 * Everything else: projected along the dominant axis.
 */
export function unwrap(body: Body, selected: Uint8Array): Unwrap {
  const { positions, indices, faceRegion, regions } = body;
  const { normals } = faceNormals(positions, indices);
  const neighbours = faceNeighbours(indices, positions.length / 3);
  const count = indices.length / 3;
  const uv = new Float32Array(count * 6);
  const loop = new Float32Array(count);
  const isWall = (f: number) => selected[f] === 1 && regions[faceRegion[f]].kind === 'side';

  const placeWall = (f: number, anchor: number, anchorU: number) => {
    const tangent = normalize(cross(UP, normals[f]));
    const origin = vertex(positions, anchor);
    for (let k = 0; k < 3; k++) {
      const p = vertex(positions, indices[f * 3 + k]);
      uv[f * 6 + k * 2] = anchorU + dot(sub(p, origin), tangent);
      uv[f * 6 + k * 2 + 1] = dot(p, UP);
    }
  };

  const visited = new Uint8Array(count);
  for (let seed = 0; seed < count; seed++) {
    if (!selected[seed] || visited[seed]) continue;
    if (!isWall(seed)) {
      visited[seed] = 1;
      projectFace(seed, normals[seed], positions, indices, uv);
      continue;
    }
    visited[seed] = 1;
    placeWall(seed, indices[seed * 3], 0);
    const component = [seed];
    let loopLength = Infinity;
    for (let head = 0; head < component.length; head++) {
      const f = component[head];
      for (const g of neighbours[f]) {
        if (!isWall(g)) continue;
        for (let k = 0; k < 3; k++) {
          const shared = indices[f * 3 + k];
          const m = [0, 1, 2].find((j) => indices[g * 3 + j] === shared);
          if (m === undefined) continue;
          const u = uv[f * 6 + k * 2];
          if (!visited[g]) {
            visited[g] = 1;
            placeWall(g, shared, u);
            component.push(g);
          } else {
            const gap = Math.abs(uv[g * 6 + m * 2] - u);
            if (gap > 1) loopLength = Math.min(loopLength, gap);
          }
          break;
        }
      }
    }
    if (Number.isFinite(loopLength)) for (const f of component) loop[f] = loopLength;
  }
  return { uv, loop };
}

function projectFace(f: number, n: Vec3, positions: Float32Array, indices: Uint32Array, uv: Float32Array) {
  const axis = [0, 1, 2].reduce((best, i) => (Math.abs(n[i]) > Math.abs(n[best]) ? i : best), 0);
  const sign = Math.sign(n[axis]);
  for (let k = 0; k < 3; k++) {
    const p = vertex(positions, indices[f * 3 + k]);
    uv[f * 6 + k * 2] = sign * p[(axis + 1) % 3];
    uv[f * 6 + k * 2 + 1] = p[(axis + 2) % 3];
  }
}

/**
 * mm -> weave tile coordinates (1 unit = one full repeat of the weave). On closed walls
 * u is stretched very slightly so a whole number of repeats fits and no seam shows.
 */
export function toTileSpace({ uv, loop }: Unwrap, weave: WeaveParams): Float32Array {
  const tile = 2 * weave.float * weave.towWidth;
  const alongU = weave.angle === 45 ? tile * Math.SQRT2 : tile;
  const c = Math.cos((weave.angle * Math.PI) / 180);
  const s = Math.sin((weave.angle * Math.PI) / 180);
  const out = new Float32Array(uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    const length = loop[Math.floor(i / 6)];
    const fit = length ? (Math.max(1, Math.round(length / alongU)) * alongU) / length : 1;
    const u = uv[i] * fit;
    const v = uv[i + 1];
    out[i] = (u * c + v * s) / tile;
    out[i + 1] = (-u * s + v * c) / tile;
  }
  return out;
}
