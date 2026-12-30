import { faceNormals, vertex } from './mesh';
import { createRaycaster } from './raycast';
import type { Body, Vec3 } from './types';

export interface WallSample {
  /** Material behind the surface, in mm. */
  thickness: number;
  at: Vec3;
}

/** Thinnest material behind the selected faces, measured straight inwards on a grid of about `step` mm. */
export function thinnestWall(body: Body, selected: Uint8Array, step = 0.5): WallSample | null {
  const { positions, indices } = body;
  const { normals } = faceNormals(positions, indices);
  const cast = createRaycaster(body);
  let thinnest: WallSample | null = null;
  selected.forEach((on, f) => {
    if (!on) return;
    const [a, b, c] = [0, 1, 2].map((k) => vertex(positions, indices[f * 3 + k]));
    const inward = normals[f].map((x) => -x) as Vec3;
    const length = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const n = Math.max(1, Math.ceil(Math.max(length(a, b), length(b, c), length(c, a)) / step));
    // Centroids of an n-way subdivision keep samples off edges, where a ray could slip through.
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n - i; j++) {
        const u = (i + 1 / 3) / n;
        const v = (j + 1 / 3) / n;
        const at = a.map((x, k) => x + (b[k] - x) * u + (c[k] - x) * v) as Vec3;
        const thickness = cast(at, inward);
        if (thickness !== null && (!thinnest || thickness < thinnest.thickness)) thinnest = { thickness, at };
      }
  });
  return thinnest;
}
