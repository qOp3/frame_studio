import { slice, triangulate, type FaceMesh } from './slice';
import type { Body } from './types';

type Point = [number, number];

/** Outer outline of a flat ring, e.g. the top of a frame: convex and counter-clockwise, seen from above. */
export interface Rim {
  corners: Point[];
  /** Distance walked along the outline up to each corner. */
  start: number[];
  length: number;
  /** Unit direction of the edge leaving each corner. */
  edges: Point[];
  /** Tangent of half the turn at each corner: how much an edge shortens there per mm of depth. */
  mitre: number[];
}

/** The outline of a region if it is a narrow ring around a hole, otherwise null. */
export function findRim(body: Body, region: number): Rim | null {
  const points = new Map<number, Point>();
  body.faceRegion.forEach((r, f) => {
    if (r !== region) return;
    for (let k = 0; k < 3; k++) {
      const v = body.indices[f * 3 + k];
      points.set(v, [body.positions[v * 3], body.positions[v * 3 + 1]]);
    }
  });
  const corners = convexHull([...points.values()]);
  if (corners.length < 3) return null;
  const next = (i: number) => corners[(i + 1) % corners.length];
  const enclosed = corners.reduce((sum, [x, y], i) => sum + (x * next(i)[1] - next(i)[0] * y) / 2, 0);
  if (body.regions[region].area > enclosed / 2) return null;

  const start: number[] = [];
  const edges: Point[] = [];
  let length = 0;
  corners.forEach(([x, y], i) => {
    const [dx, dy] = [next(i)[0] - x, next(i)[1] - y];
    const l = Math.hypot(dx, dy);
    start.push(length);
    edges.push([dx / l, dy / l]);
    length += l;
  });
  const mitre = edges.map(([x, y], i) => {
    const [px, py] = edges.at(i - 1)!;
    return Math.tan(Math.atan2(px * y - py * x, px * x + py * y) / 2);
  });
  return { corners, start, length, edges, mitre };
}

/** Position on the ring: distance along the outline, and depth inwards from it. */
export function rimCoordinates(rim: Rim, x: number, y: number): { along: number; depth: number } {
  let edge = 0;
  let depth = Infinity;
  rim.edges.forEach((_, i) => {
    const d = depthBehind(rim, i, x, y);
    if (d < depth) [edge, depth] = [i, d];
  });
  const [cx, cy] = rim.corners[edge];
  const [ex, ey] = rim.edges[edge];
  const following = (edge + 1) % rim.corners.length;
  const full = (following ? rim.start[following] : rim.length) - rim.start[edge];
  // Between the two mitre lines the edge gets shorter with depth; stretching it back keeps
  // the pattern continuous around rounded corners.
  const from = depth * rim.mitre[edge];
  const width = full - from - depth * rim.mitre[following];
  const t = width > 1e-6 ? ((x - cx) * ex + (y - cy) * ey - from) / width : 0.5;
  return { along: rim.start[edge] + Math.min(1, Math.max(0, t)) * full, depth };
}

const depthBehind = (rim: Rim, i: number, x: number, y: number) =>
  rim.edges[i][0] * (y - rim.corners[i][1]) - rim.edges[i][1] * (x - rim.corners[i][0]);

/**
 * Cut flat rings along their mitre lines. Coordinates along the rim are then practically
 * linear within every triangle, whatever triangulation the file came with.
 */
export function mitreRims(body: Body): Body {
  const rims = new Map<number, Rim>();
  for (const r of body.regions) {
    const rim = r.kind === 'top' ? findRim(body, r.id) : null;
    if (rim) rims.set(r.id, rim);
  }
  if (!rims.size) return body;

  let mesh: FaceMesh = {
    positions: Array.from(body.positions),
    faces: Array.from(body.faceRegion, (_, f) => ({
      loop: [0, 1, 2].map((k) => body.indices[f * 3 + k]),
      attributes: [],
      source: f,
    })),
  };
  for (const [region, rim] of rims)
    rim.corners.forEach(([cx, cy], i) => {
      const [px, py] = rim.edges.at(i - 1)!;
      const [ex, ey] = rim.edges[i];
      // Points equally deep behind both edges lie on the mitre line.
      const side = (x: number, y: number) => (ex - px) * (y - cy) - (ey - py) * (x - cx);
      const { positions } = mesh;
      mesh = slice(
        mesh,
        (face) => {
          if (body.faceRegion[face.source] !== region) return null;
          const values = face.loop.map((v) => {
            const s = side(positions[v * 3], positions[v * 3 + 1]);
            return Math.abs(s) < 1e-5 ? 0 : s;
          });
          // The line also reaches the far side of the ring; only cut where it is the mitre.
          const isMitre = values.some((a, k) => {
            const m = (k + 1) % values.length;
            const b = values[m];
            if (a * b >= 0) return false;
            const t = a / (a - b);
            const [x, y] = [0, 1].map((c) => {
              const p = positions[face.loop[k] * 3 + c];
              return p + (positions[face.loop[m] * 3 + c] - p) * t;
            });
            return depthBehind(rim, i, x, y) < rimCoordinates(rim, x, y).depth + 1e-3;
          });
          return isMitre ? values : null;
        },
        0,
        0,
      );
    });

  const positions = new Float32Array(mesh.positions);
  const indices: number[] = [];
  const faceRegion: number[] = [];
  for (const face of mesh.faces)
    triangulate(face.loop, mesh.positions, (a, b, c) => {
      indices.push(a, b, c);
      faceRegion.push(body.faceRegion[face.source]);
    });
  return { ...body, positions, indices: new Uint32Array(indices), faceRegion: new Uint32Array(faceRegion) };
}

/** Counter-clockwise, without points that lie on a straight edge. */
function convexHull(points: Point[]): Point[] {
  const sorted = points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);
        const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]];
        // Height of b above the line a-p; file coordinates are rounded, so allow for some noise.
        if ((ux * vy - uy * vx) / (Math.hypot(vx, vy) || 1) > 1e-3) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

