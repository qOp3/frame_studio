import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { writeStl } from '../src/core/export';
import { importModel } from '../src/core/import';
import { edgeFaces, faceNormals, vertex } from '../src/core/mesh';
import { createRaycaster } from '../src/core/raycast';
import { bakeRelief } from '../src/core/relief';
import { outerSideRegions, topRegions } from '../src/core/segment';
import { selectionMask } from '../src/core/selection';
import { thinnestWall } from '../src/core/thickness';
import { MIN_WALL, type MeshData, type ReliefParams, type Vec3, type WeaveParams } from '../src/core/types';
import { toTileSpace, unwrap } from '../src/core/unwrap';
import { sampleWeave } from '../src/core/weave';

const load = (path: string) => {
  const b = readFileSync(path);
  return importModel(path, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};
const bounds = ({ positions }: MeshData) => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  positions.forEach((v, i) => {
    lo[i % 3] = Math.min(lo[i % 3], v);
    hi[i % 3] = Math.max(hi[i % 3], v);
  });
  return { lo, hi };
};
const barycentric = (p: number[], a: number[], b: number[], c: number[]) => {
  const d = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const [e, f, g] = [b, c, p].map((q) => q.map((x, i) => x - a[i]));
  const det = d(e, e) * d(f, f) - d(e, f) ** 2;
  const wb = (d(f, f) * d(g, e) - d(e, f) * d(g, f)) / det;
  const wc = (d(e, e) * d(g, f) - d(e, f) * d(g, e)) / det;
  return [1 - wb - wc, wb, wc];
};
const openEdges = (m: MeshData) =>
  [...edgeFaces(m.indices, m.positions.length / 3).values()].filter((f) => f.length !== 2).length;

const weave: WeaveParams = { float: 2, towWidth: 2, angle: 45, topShift: { along: 0, across: 0 } };
const relief: ReliefParams = { depth: 0.2, direction: 'in', edge: 0.3, fade: 0.4 };

const model = load('public/samples/bottom.obj');
const frame = model.bodies.find((b) => b.name === 'Body_04')!;
const mask = selectionMask(frame, outerSideRegions(frame));

describe('import', () => {
  it('reads both bodies and converts metres to mm', () => {
    expect(model.unitScale).toBe(1000);
    expect(model.bodies.map((b) => b.name)).toEqual(['Body_01', 'Body_04']);
    const { lo, hi } = bounds(frame);
    expect(hi.map((v, i) => +(v - lo[i]).toFixed(2))).toEqual([90.3, 145.3, 10]);
  });
  it('reads STL that is already in mm', () => {
    const again = importModel('frame.stl', writeStl([frame]));
    expect(again.unitScale).toBe(1);
    expect(again.bodies[0].indices.length).toBe(frame.indices.length);
  });
});

describe.each(['bottom', 'top'])('outer wall of %s', (name) => {
  it('is exactly one region that reaches the outside and excludes top and bottom', () => {
    const body = load(`public/samples/${name}.obj`).bodies[1];
    const ids = outerSideRegions(body);
    expect(ids).toHaveLength(1);
    const chosen = selectionMask(body, ids);
    const { normals } = faceNormals(body.positions, body.indices);
    normals.forEach((n, f) => chosen[f] && expect(Math.abs(n[2])).toBeLessThan(0.2));
    const { lo, hi } = bounds(body);
    const xs: number[] = [];
    chosen.forEach((on, f) => on && xs.push(vertex(body.positions, body.indices[f * 3])[0]));
    expect(Math.min(...xs)).toBeCloseTo(lo[0], 2);
    expect(Math.max(...xs)).toBeCloseTo(hi[0], 2);
  });
});

describe('unwrap', () => {
  const flat = unwrap(frame, mask);
  it('preserves lengths', () => {
    mask.forEach((on, f) => {
      if (!on) return;
      const a = vertex(frame.positions, frame.indices[f * 3]);
      const b = vertex(frame.positions, frame.indices[f * 3 + 1]);
      const d3 = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const d2 = Math.hypot(flat.uv[f * 6] - flat.uv[f * 6 + 2], flat.uv[f * 6 + 1] - flat.uv[f * 6 + 3]);
      expect(d2).toBeCloseTo(d3, 2);
    });
  });
  it('gives every shared vertex the same weave height, including across the seam', () => {
    for (const params of [weave, { ...weave, angle: 0 }, { ...weave, angle: 17 }, { ...weave, angle: 128, towWidth: 3.7 }, { ...weave, float: 1 }] as WeaveParams[]) {
      const tile = toTileSpace(flat, params);
      const seen = new Map<number, number[]>();
      mask.forEach((on, f) => {
        if (!on) return;
        for (let k = 0; k < 3; k++) {
          const v = frame.indices[f * 3 + k];
          const st = [tile[f * 6 + k * 2], tile[f * 6 + k * 2 + 1]];
          const first = seen.get(v);
          if (!first) seen.set(v, st);
          else {
            // The weave looks the same after a shift by whole tows that add up to a full repeat.
            const n = 2 * params.float;
            const [da, db] = [0, 1].map((i) => (st[i] - first[i]) * n);
            expect(Math.abs(da - Math.round(da)) * params.towWidth).toBeLessThan(0.02);
            expect(Math.abs(db - Math.round(db)) * params.towWidth).toBeLessThan(0.02);
            expect(Math.abs((Math.round(da) + Math.round(db)) % n)).toBe(0);
          }
        }
      });
    }
  });
});

describe.each(['bottom', 'top'])('clip and top of %s', { timeout: 30_000 }, (name) => {
  const body = load(`public/samples/${name}.obj`).bodies[1];
  const chosen = selectionMask(body, [...outerSideRegions(body), ...topRegions(body)]);
  const centre = (f: number) =>
    [0, 1, 2].map((i) => [0, 1, 2].reduce((sum, k) => sum + vertex(body.positions, body.indices[f * 3 + k])[i], 0) / 3);
  it('keeps the mesh closed after splitting', () => expect(openEdges(body)).toBe(0));
  it('covers the highest flat face', () => {
    const { areas } = faceNormals(body.positions, body.indices);
    const top = topRegions(body);
    expect(top).toHaveLength(1);
    const covered = areas.reduce((sum, a, f) => sum + (body.faceRegion[f] === top[0] ? a : 0), 0);
    expect(covered).toBeGreaterThan(700);
  });
  it('leaves the clip without texture', () => {
    // bottom: the thumb recess (y > -4 within the notch). top: the tab beyond y = -2.3.
    let clipFaces = 0;
    chosen.forEach((on, f) => {
      const [x, y, z] = centre(f);
      const isClip = name === 'bottom' ? x > 35.2 && x < 47.1 && y > -3.99 && y < -2.5 && z > 4 && z < 7 : y < -2.0;
      if (!isClip) return;
      clipFaces++;
      expect(on).toBe(0);
    });
    expect(clipFaces).toBeGreaterThan(5);
  });
  it('stays watertight and keeps the minimum wall', () => {
    for (const w of [weave, { ...weave, angle: 17, towWidth: 6 }]) {
      const out = bakeRelief(body, chosen, w, { ...relief, depth: 0.6 });
      expect(openEdges(out)).toBe(0);
      // Measured along the original normals: rays from the sloped sides of a groove would
      // hit the neighbouring slope instead of the back of the wall.
      const original = faceNormals(body.positions, body.indices).normals;
      const carved = faceNormals(out.positions, out.indices);
      const cast = createRaycaster(body);
      let thinned = 0;
      let flipped = 0;
      out.source.forEach((f, t) => {
        if (!chosen[f] || carved.areas[t] < 1e-6) return;
        const n = original[f];
        if (n[0] * carved.normals[t][0] + n[1] * carved.normals[t][1] + n[2] * carved.normals[t][2] <= 0) flipped++;
        const c = [0, 1, 2].map((i) => [0, 1, 2].reduce((sum, k) => sum + vertex(out.positions, out.indices[t * 3 + k])[i], 0) / 3);
        const back = n.map((x) => -x) as Vec3;
        const left = cast(c as Vec3, back) ?? Infinity;
        const depth = cast(c as Vec3, n) ?? 0;
        if (depth > 0.01 && left < MIN_WALL - 0.03) thinned++;
      });
      expect(flipped).toBe(0);
      expect(thinned).toBe(0);
    }
  });
});

describe.each(['bottom', 'top'])('pattern on the top rim of %s', (name) => {
  const body = load(`public/samples/${name}.obj`).bodies[1];
  const [top] = topRegions(body);
  const both = selectionMask(body, [...outerSideRegions(body), top]);
  const flat = unwrap(body, both);
  const height = (tile: Float32Array, f: number, k: number) => sampleWeave(tile[f * 6 + k * 2], tile[f * 6 + k * 2 + 1], 2).height;

  it('is continuous all the way round', () => {
    const tile = toTileSpace(flat, { ...weave, angle: 30 });
    const seen = new Map<number, number>();
    let shared = 0;
    body.faceRegion.forEach((r, f) => {
      if (r !== top) return;
      for (let k = 0; k < 3; k++) {
        const v = body.indices[f * 3 + k];
        const h = height(tile, f, k);
        if (seen.has(v)) shared++;
        expect(Math.abs(h - (seen.get(v) ?? h))).toBeLessThan(0.02);
        seen.set(v, h);
      }
    });
    expect(shared).toBeGreaterThan(100);
  });
  it('is barely stretched', () => {
    const { areas } = faceNormals(body.positions, body.indices);
    let bent = 0;
    let total = 0;
    body.faceRegion.forEach((r, f) => {
      if (r !== top) return;
      total += areas[f];
      const [a, b, c] = [0, 1, 2].map((k) => [flat.uv[f * 6 + k * 2], flat.uv[f * 6 + k * 2 + 1]]);
      const laid = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      if (Math.abs(laid / areas[f] - 1) > 0.05) bent += areas[f];
    });
    expect(bent / total).toBeLessThan(0.08); // only the rounded corners
  });
  it('moves with the shift while the wall stays', () => {
    const before = toTileSpace(flat, weave);
    const after = toTileSpace(flat, { ...weave, topShift: { along: 0.7, across: 0.4 } });
    body.faceRegion.forEach((r, f) => {
      if (!both[f]) return;
      const moved = Math.hypot(after[f * 6] - before[f * 6], after[f * 6 + 1] - before[f * 6 + 1]) * 4 * weave.towWidth;
      if (r === top) expect(moved).toBeCloseTo(Math.hypot(0.7, 0.4), 1);
      else expect(moved).toBe(0);
    });
  });
});

describe('weave', () => {
  it('looks the same after a whole-tow shift that adds up to a repeat', () => {
    for (const float of [1, 2] as const) {
      const n = 2 * float;
      for (let i = 0; i < 200; i++) {
        const [s, t] = [i * 0.0137, i * 0.0291];
        expect(sampleWeave(s + 1 / n, t + (n - 1) / n, float).height).toBeCloseTo(sampleWeave(s, t, float).height, 6);
      }
    }
  });
  it('stays in range and repeats with period 1', () => {
    for (const float of [1, 2] as const)
      for (let i = 0; i < 400; i++) {
        const [s, t] = [i * 0.0137, i * 0.0291];
        const { height } = sampleWeave(s, t, float);
        expect(height).toBeGreaterThanOrEqual(0);
        expect(height).toBeLessThanOrEqual(1);
        expect(sampleWeave(s + 3, t - 2, float).height).toBeCloseTo(height, 6);
      }
  });
});

describe('wall thickness', () => {
  it('finds the 1.33 mm spot behind the clip dimples, not just the 2 mm wall', () => {
    expect(thinnestWall(frame, mask)!.thickness).toBeCloseTo(1.33, 1);
  });
});

describe('relief', { timeout: 30_000 }, () => {
  const baked = bakeRelief(frame, mask, weave, relief);
  it('is quick and compact', () => {
    const start = performance.now();
    const { source } = bakeRelief(frame, mask, { ...weave, towWidth: 2.5 }, { ...relief, edge: 0.3 });
    console.info(source.length, 'triangles', Math.round(performance.now() - start), 'ms');
    expect(source.length).toBeLessThan(400_000);
  });
  it('stays watertight', () => expect(openEdges(baked)).toBe(0));
  it('never grows the part when carving inwards', () => {
    const before = bounds(frame);
    const after = bounds(baked);
    for (const i of [0, 1, 2]) {
      expect(after.lo[i]).toBeGreaterThanOrEqual(before.lo[i] - 1e-4);
      expect(after.hi[i]).toBeLessThanOrEqual(before.hi[i] + 1e-4);
    }
  });
  it('moves vertices by at most the depth, and only on the selection', () => {
    const flat = bakeRelief(frame, mask, weave, { ...relief, depth: 0 });
    let furthest = 0;
    let [low, high] = [Infinity, -Infinity];
    for (let v = 0; v < flat.positions.length / 3; v++) {
      const [a, b] = [vertex(flat.positions, v), vertex(baked.positions, v)];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      furthest = Math.max(furthest, d);
      if (d > 1e-5) {
        low = Math.min(low, a[2]);
        high = Math.max(high, a[2]);
      }
    }
    expect(low).toBeGreaterThan(0.2);
    expect(high).toBeLessThan(9.8);
    expect(furthest).toBeGreaterThan(0.15);
    expect(furthest).toBeLessThanOrEqual(0.2001);
  });
  it('puts a mesh edge along every groove, so grooves cannot look jagged', () => {
    // A triangle straddling a groove has corners in two different tow cells.
    const flat = bakeRelief(frame, mask, weave, { ...relief, depth: 0 });
    const tile = toTileSpace(unwrap(frame, mask), weave);
    let straddling = 0;
    let checked = 0;
    for (let t = 0; t < flat.source.length; t++) {
      const f = flat.source[t];
      if (!mask[f]) continue;
      const [a, b, c] = [0, 1, 2].map((k) => vertex(frame.positions, frame.indices[f * 3 + k]));
      const corners = [0, 1, 2].map((k) => {
        const [wa, wb, wc] = barycentric(vertex(flat.positions, flat.indices[t * 3 + k]), a, b, c);
        return [0, 1].map((i) => (wa * tile[f * 6 + i] + wb * tile[f * 6 + 2 + i] + wc * tile[f * 6 + 4 + i]) * 2 * weave.float);
      });
      checked++;
      for (const i of [0, 1]) {
        const values = corners.map((p) => p[i]);
        const middle = (Math.min(...values) + Math.max(...values)) / 2;
        const line = Math.round(middle);
        if (Math.min(...values) < line - 0.02 && Math.max(...values) > line + 0.02) straddling++;
      }
    }
    expect(checked).toBeGreaterThan(50_000);
    expect(straddling).toBe(0);
  });
  it('stays watertight for every pattern, for touching regions and without a transition', () => {
    const rim = frame.regions.filter((r) => r.kind === 'top' || r.kind === 'slant').map((r) => r.id);
    const wide = selectionMask(frame, [...outerSideRegions(frame), ...rim]);
    for (const [m, w, r] of [
      [mask, { ...weave, angle: 0 }, relief],
      [mask, { ...weave, float: 1 }, { ...relief, fade: 0 }],
      [mask, { ...weave, towWidth: 0.7 }, relief],
      [mask, { ...weave, towWidth: 5 }, { ...relief, fade: 2, direction: 'out' }],
      [wide, weave, relief],
    ] as [Uint8Array, WeaveParams, ReliefParams][])
      expect(openEdges(bakeRelief(frame, m, w, r))).toBe(0);
  });
  it('writes a well-formed STL', () => {
    const stl = writeStl([baked]);
    expect(stl.byteLength).toBe(84 + (baked.indices.length / 3) * 50);
    expect(new DataView(stl).getUint32(80, true)).toBe(baked.indices.length / 3);
  });
});
