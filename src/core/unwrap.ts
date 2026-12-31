import { UP, cross, dot, faceNeighbours, faceNormals, normalize, sub, vertex } from './mesh';
import { findRim, rimCoordinates, type Rim } from './rim';
import type { Body, Vec3, WeaveParams } from './types';

export interface Unwrap {
  /** Per triangle corner (u, v) in mm; zero for faces that are not selected. */
  uv: Float32Array;
  /** Per triangle: length of the closed loop its wall forms, or 0 if the wall is open. */
  loop: Float32Array;
  /** Per triangle: 1 if it belongs to a top face, whose pattern can be shifted. */
  top: Uint8Array;
}

/**
 * Lay the selected faces out flat, in mm.
 *
 * Walls: v is the height and u the distance walked around the perimeter, so the pattern
 * runs through corners without stretching. u is propagated from face to face; arriving
 * back at a visited face with a different u reveals the loop length.
 *
 * Flat rings (the top of a frame): u follows the outer outline and v runs inwards, continuing
 * the pattern of the wall below if that is selected too.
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

  const top = Uint8Array.from(faceRegion, (r, f) => (selected[f] && regions[r].kind === 'top' ? 1 : 0));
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
  placeRims(body, selected, uv, loop);
  return { uv, loop, top };
}

function placeRims(body: Body, selected: Uint8Array, uv: Float32Array, loop: Float32Array) {
  const { positions, indices, faceRegion, regions } = body;
  const rims = new Map<number, Rim | null>();
  const place = new Map<number, { stretch: number; offset: number; length: number }>();
  faceRegion.forEach((r, f) => {
    if (!selected[f] || regions[r].kind !== 'top') return;
    let rim = rims.get(r);
    if (rim === undefined) {
      rims.set(r, (rim = findRim(body, r)));
      if (rim) place.set(r, matchWall(rim, body, selected, uv, loop));
    }
    if (!rim) return;
    const { stretch, offset, length } = place.get(r)!;
    const corners = [0, 1, 2].map((k) => vertex(positions, indices[f * 3 + k]));
    const middle = [0, 1].map((i) => (corners[0][i] + corners[1][i] + corners[2][i]) / 3);
    const centre = rimCoordinates(rim, middle[0], middle[1]).along;
    corners.forEach(([x, y, z], k) => {
      const { along, depth } = rimCoordinates(rim, x, y);
      // Stay on the same lap as the rest of the triangle where the outline starts over.
      const lap = Math.round((centre - along) / rim.length) * rim.length;
      uv[f * 6 + k * 2] = (along + lap) * stretch + offset;
      uv[f * 6 + k * 2 + 1] = z + depth;
    });
    loop[f] = length;
  });
}

/** Line the rim up with the closed wall under it, so the pattern runs over the edge. */
function matchWall(rim: Rim, { positions, indices, faceRegion, regions }: Body, selected: Uint8Array, uv: Float32Array, loop: Float32Array) {
  const reference = rim.corners[0];
  let best = { distance: 1, u: 0, length: 0 };
  selected.forEach((on, f) => {
    if (!on || !loop[f] || regions[faceRegion[f]].kind !== 'side' || Math.abs(loop[f] / rim.length - 1) > 0.03) return;
    for (let k = 0; k < 3; k++) {
      const [x, y] = vertex(positions, indices[f * 3 + k]);
      const distance = Math.hypot(x - reference[0], y - reference[1]);
      if (distance < best.distance) best = { distance, u: uv[f * 6 + k * 2], length: loop[f] };
    }
  });
  return best.length
    ? { stretch: best.length / rim.length, offset: best.u, length: best.length }
    : { stretch: 1, offset: 0, length: rim.length };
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
 * mm -> weave tile coordinates (1 unit = one full repeat of the weave).
 *
 * On a closed wall the pattern must meet itself after one lap. The weave looks the same when
 * shifted by (a, b) tows with a + b a multiple of 2 * float, so the lap is mapped onto the
 * nearest such shift. That turns and scales the pattern by well under a percent, for any angle.
 */
export function toTileSpace({ uv, loop, top }: Unwrap, weave: WeaveParams): Float32Array {
  const n = 2 * weave.float;
  const angle = (weave.angle * Math.PI) / 180;
  // Turning and scaling as one complex factor, in tows per mm.
  const ideal = [Math.cos(angle) / weave.towWidth, -Math.sin(angle) / weave.towWidth];
  const fitted = new Map<number, number[]>([[0, ideal]]);
  const out = new Float32Array(uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    const f = Math.floor(i / 6);
    const length = loop[f];
    const u = uv[i] - (top[f] ? weave.topShift.along : 0);
    const v = uv[i + 1] - (top[f] ? weave.topShift.across : 0);
    let factor = fitted.get(length);
    if (!factor) fitted.set(length, (factor = nearestShift(ideal[0] * length, ideal[1] * length, n).map((x) => x / length)));
    const [re, im] = factor;
    out[i] = (u * re - v * im) / n;
    out[i + 1] = (u * im + v * re) / n;
  }
  return out;
}

/** Closest whole-tow shift (a, b), other than none, that maps the weave onto itself. */
function nearestShift(x: number, y: number, n: number): [number, number] {
  let best: [number, number] = [n, 0];
  let bestDistance = Infinity;
  for (let a = Math.round(x) - n; a <= Math.round(x) + n; a++) {
    const b = Math.round((y + a) / n) * n - a;
    const distance = Math.hypot(a - x, b - y);
    if ((a || b) && distance < bestDistance) [best, bestDistance] = [[a, b], distance];
  }
  return best;
}
