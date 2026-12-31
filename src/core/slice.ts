import { edgeKey } from './mesh';

/** Convex faces that share vertices by id. `attributes[a][i]` belongs to corner i of the face. */
export interface Face {
  loop: number[];
  attributes: number[][];
  /** Triangle of the input body this face came from. */
  source: number;
}

export interface FaceMesh {
  positions: number[];
  faces: Face[];
}

/** Values closer to a level than this count as lying on it; also merges nearly coincident cuts. */
const SNAP = 0.015;
const snap = (g: number) => (Math.abs(g - Math.round(g)) < SNAP ? Math.round(g) : g);

/**
 * Cut faces along the lines where a scalar field takes integer values between `minLevel` and `maxLevel`.
 *
 * `field` returns the value at each corner of a face, or null to leave that face whole.
 * Cut points are collected per edge from both neighbours before any face is rebuilt, so
 * the mesh stays closed even next to uncut faces or where the field jumps between faces.
 */
export function slice(mesh: FaceMesh, field: (face: Face) => number[] | null, maxLevel = Infinity, minLevel = -Infinity): FaceMesh {
  const { positions, faces } = mesh;
  const vertexCount = positions.length / 3;
  const out = positions.slice();
  const cuts = new Map<number, { at: number; id: number }[]>();
  const fields = faces.map((face) => field(face)?.map(snap) ?? null);

  faces.forEach(({ loop }, f) => {
    const g = fields[f];
    if (!g) return;
    for (let i = 0; i < loop.length; i++) {
      const j = (i + 1) % loop.length;
      // Parametrise from the lower vertex id so both neighbours agree.
      const [a, b] = loop[i] < loop[j] ? [i, j] : [j, i];
      const span = g[b] - g[a];
      const top = Math.min(maxLevel, Math.ceil(Math.max(g[a], g[b])) - 1);
      for (let level = Math.max(minLevel, Math.floor(Math.min(g[a], g[b])) + 1); level <= top; level++) {
        const at = (level - g[a]) / span;
        const key = edgeKey(loop[a], loop[b], vertexCount);
        let list = cuts.get(key);
        if (!list) cuts.set(key, (list = []));
        if (list.some((c) => Math.abs(c.at - at) * Math.abs(span) < SNAP * 0.9)) continue;
        list.push({ at, id: out.length / 3 });
        for (let k = 0; k < 3; k++) {
          const p = positions[loop[a] * 3 + k];
          out.push(p + (positions[loop[b] * 3 + k] - p) * at);
        }
      }
    }
  });
  for (const list of cuts.values()) list.sort((p, q) => p.at - q.at);

  const result: Face[] = [];
  faces.forEach((face, f) => {
    const { loop, attributes, source } = face;
    const g = fields[f];
    const full: Face = { loop: [], attributes: attributes.map(() => []), source };
    const values: number[] = [];
    for (let i = 0; i < loop.length; i++) {
      const j = (i + 1) % loop.length;
      full.loop.push(loop[i]);
      attributes.forEach((a, k) => full.attributes[k].push(a[i]));
      if (g) values.push(g[i]);
      const list = cuts.get(edgeKey(loop[i], loop[j], vertexCount));
      if (!list) continue;
      const forward = loop[i] < loop[j];
      for (let c = 0; c < list.length; c++) {
        const cut = list[forward ? c : list.length - 1 - c];
        const t = forward ? cut.at : 1 - cut.at;
        full.loop.push(cut.id);
        attributes.forEach((a, k) => full.attributes[k].push(a[i] + (a[j] - a[i]) * t));
        if (g) values.push(snap(g[i] + (g[j] - g[i]) * t));
      }
    }
    if (g) splitBands(full, values, maxLevel, minLevel, result);
    else result.push(full);
  });
  return { positions: out, faces: result };
}

/**
 * Split a face at every level, lowest first. Each split is a single chord between the two
 * places where the outline leaves the part below the level, so both halves share exactly one
 * new edge even when several corners lie on the level. A level the outline crosses more than
 * twice (possible when the field is not linear) is skipped.
 */
function splitBands(face: Face, values: number[], maxLevel: number, minLevel: number, out: Face[]) {
  const pick = (corners: number[]): Face => ({
    loop: corners.map((i) => face.loop[i]),
    attributes: face.attributes.map((a) => corners.map((i) => a[i])),
    source: face.source,
  });
  let rest = values.map((_, i) => i);
  const last = Math.min(maxLevel, Math.ceil(Math.max(...values)) - 1);
  for (let level = Math.max(minLevel, Math.floor(Math.min(...values)) + 1); level <= last; level++) {
    const n = rest.length;
    const below = (k: number) => values[rest[k % n]] < level;
    const leaves: number[] = [];
    for (let k = 0; k < n; k++) if (below(k) && !below(k + 1)) leaves.push(k + 1);
    if (leaves.length !== 1) continue;
    const ring = [...rest.slice(leaves[0] % n), ...rest.slice(0, leaves[0] % n)];
    const above = ring.filter((i) => values[i] >= level);
    const [first, end] = [above[0], above[above.length - 1]];
    if (above.length < 3 || values[first] !== level || values[end] !== level) continue;
    out.push(pick([end, ...ring.slice(above.length), first]));
    rest = above;
  }
  out.push(pick(rest));
}

/** Triangulate one convex face, preferring well-shaped triangles and never leaving a zero-area remainder. */
export function triangulate(loop: number[], positions: ArrayLike<number>, emit: (a: number, b: number, c: number) => void) {
  const ring = loop.slice();
  const area2 = (a: number, b: number, c: number) => {
    const ux = positions[b * 3] - positions[a * 3];
    const uy = positions[b * 3 + 1] - positions[a * 3 + 1];
    const uz = positions[b * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[c * 3] - positions[a * 3];
    const vy = positions[c * 3 + 1] - positions[a * 3 + 1];
    const vz = positions[c * 3 + 2] - positions[a * 3 + 2];
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  };
  const length2 = (a: number, b: number) =>
    (positions[a * 3] - positions[b * 3]) ** 2 +
    (positions[a * 3 + 1] - positions[b * 3 + 1]) ** 2 +
    (positions[a * 3 + 2] - positions[b * 3 + 2]) ** 2;

  let remaining = 0;
  for (let i = 1; i + 1 < ring.length; i++) remaining += area2(ring[0], ring[i], ring[i + 1]);
  const negligible = remaining * 1e-7;
  while (ring.length > 3) {
    const n = ring.length;
    let best = -1;
    let bestQuality = -1;
    let bestArea = 0;
    for (let i = 0; i < n; i++) {
      const [a, b, c] = [ring[(i + n - 1) % n], ring[i], ring[(i + 1) % n]];
      const area = area2(a, b, c);
      if (remaining - area <= negligible) continue;
      const quality = area / (length2(a, b) + length2(b, c) + length2(c, a));
      if (quality > bestQuality) [best, bestQuality, bestArea] = [i, quality, area];
    }
    if (best < 0) best = 0;
    emit(ring[(best + n - 1) % n], ring[best], ring[(best + 1) % n]);
    remaining -= bestArea;
    ring.splice(best, 1);
  }
  emit(ring[0], ring[1], ring[2]);
}
