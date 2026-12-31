import { UP, dot, edgeFaces, faceNormals, sub, vertex } from './mesh';
import { createRaycaster } from './raycast';
import { mitreRims } from './rim';
import { slice, triangulate, type FaceMesh } from './slice';
import type { Body, Region, RegionKind, Vec3 } from './types';

const cosDeg = (deg: number) => Math.cos((deg * Math.PI) / 180);
/** Edges sharper than this always separate regions. */
const CREASE = cosDeg(30);
/** Edges between this and CREASE separate regions only around clips and recesses, see `segment`. */
const SOFT_CREASE = cosDeg(12);

function classify(slope: number): RegionKind {
  if (Math.abs(slope) < 0.2) return 'side';
  if (slope > 0.95) return 'top';
  if (slope < -0.95) return 'bottom';
  return 'slant';
}

/**
 * Split a body into smooth regions that can be selected one by one.
 *
 * Faces are first grouped across nearly flat edges. Groups meeting at a moderate bend are
 * then joined if the wall simply curves outwards there (a coarsely meshed rounded corner),
 * but not if either group is hollow or the bend is inwards: that is where a clip, thumb
 * notch or similar feature sits on the wall, and those must stay separate from it.
 */
export function segment(name: string, positions: Float32Array, indices: Uint32Array): Body {
  const { normals, areas } = faceNormals(positions, indices);
  const kinds = normals.map((n) => classify(dot(n, UP)));
  const parent = normals.map((_, f) => f);
  const find = (f: number) => {
    while (parent[f] !== f) f = parent[f] = parent[parent[f]];
    return f;
  };

  const bends: { f: number; g: number; inward: boolean }[] = [];
  const hollowFaces: number[] = [];
  for (const faces of edgeFaces(indices, positions.length / 3).values()) {
    if (faces.length !== 2) continue;
    const [f, g] = faces;
    const cos = dot(normals[f], normals[g]);
    if (kinds[f] !== kinds[g] || cos < CREASE) continue;
    const inward = cos < cosDeg(0.5) && isInward(f, g, positions, indices, normals[f]);
    if (cos < SOFT_CREASE) bends.push({ f, g, inward });
    else {
      parent[find(f)] = find(g);
      if (inward) hollowFaces.push(f);
    }
  }
  const hollow = new Set(hollowFaces.map(find));
  const joins = bends.filter(({ f, g, inward }) => !inward && !hollow.has(find(f)) && !hollow.has(find(g)));
  for (const { f, g } of joins) parent[find(f)] = find(g);

  const isOpen = openSkyTest(positions, indices);
  const ids = new Map<number, number>();
  const regions: Region[] = [];
  const openArea: number[] = [];
  const faceRegion = Uint32Array.from(normals, (n, f) => {
    const root = find(f);
    let id = ids.get(root);
    if (id === undefined) {
      ids.set(root, (id = regions.length));
      regions.push({ id, kind: kinds[f], outer: false, area: 0 });
      openArea.push(0);
    }
    regions[id].area += areas[f];
    if (kinds[f] === 'side' && isOpen(f, n)) openArea[id] += areas[f];
    return id;
  });
  for (const r of regions) r.outer = openArea[r.id] > r.area / 2;
  return mitreRims(separateTabs({ name, positions, indices, faceRegion, regions }));
}

function isInward(f: number, g: number, positions: Float32Array, indices: Uint32Array, normal: Vec3) {
  const own = [0, 1, 2].map((k) => indices[f * 3 + k]);
  const apex = [0, 1, 2].map((k) => indices[g * 3 + k]).find((v) => !own.includes(v));
  return apex !== undefined && dot(sub(vertex(positions, apex), vertex(positions, own[0])), normal) > 0;
}

/** A face is on the outside if a ray leaving it along its normal never meets the body again. */
function openSkyTest(positions: Float32Array, indices: Uint32Array) {
  const cast = createRaycaster({ positions, indices });
  return (f: number, normal: Vec3) => {
    const [a, b, c] = [0, 1, 2].map((k) => vertex(positions, indices[f * 3 + k]));
    const centre = a.map((x, i) => (x + b[i] + c[i]) / 3) as Vec3;
    return cast(centre, normal) === null;
  };
}

/**
 * A locking tab that sticks out past the outer wall shares its flat top with the rest of the
 * frame. Cut that face along the line of the wall so the tab's top is a region of its own.
 */
function separateTabs(body: Body): Body {
  const walls = new Set(outerSideRegions(body));
  if (!walls.size) return body;
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  body.faceRegion.forEach((r, f) => {
    if (!walls.has(r)) return;
    for (let k = 0; k < 3; k++)
      for (const axis of [0, 1]) {
        const x = body.positions[body.indices[f * 3 + k] * 3 + axis];
        lo[axis] = Math.min(lo[axis], x);
        hi[axis] = Math.max(hi[axis], x);
      }
  });

  const tops = new Set(topRegions(body));
  const MARGIN = 0.05;
  const outside = (x: number, y: number) =>
    x < lo[0] - MARGIN || x > hi[0] + MARGIN || y < lo[1] - MARGIN || y > hi[1] + MARGIN;
  let sticksOut = false;
  body.faceRegion.forEach((r, f) => {
    if (!tops.has(r)) return;
    for (let k = 0; k < 3; k++) {
      const [x, y] = vertex(body.positions, body.indices[f * 3 + k]);
      if (outside(x, y)) sticksOut = true;
    }
  });
  if (!sticksOut) return body;

  let mesh: FaceMesh = {
    positions: Array.from(body.positions),
    faces: Array.from(body.faceRegion, (_, f) => ({
      loop: [0, 1, 2].map((k) => body.indices[f * 3 + k]),
      attributes: [],
      source: f,
    })),
  };
  for (const axis of [0, 1])
    for (const plane of [lo[axis], hi[axis]]) {
      const { positions } = mesh;
      mesh = slice(
        mesh,
        (face) => (tops.has(body.faceRegion[face.source]) ? face.loop.map((v) => positions[v * 3 + axis] - plane) : null),
        0,
        0,
      );
    }

  const positions = new Float32Array(mesh.positions);
  const indices: number[] = [];
  const faceRegion: number[] = [];
  const tabs = new Map<number, number>();
  const regions = body.regions.map((r) => ({ ...r }));
  for (const face of mesh.faces) {
    let region = body.faceRegion[face.source];
    const [x, y] = [0, 1].map((k) => face.loop.reduce((sum, v) => sum + mesh.positions[v * 3 + k], 0) / face.loop.length);
    if (tops.has(region) && outside(x, y)) {
      let tab = tabs.get(region);
      if (tab === undefined) {
        tabs.set(region, (tab = regions.length));
        regions.push({ id: tab, kind: 'top', outer: false, area: 0 });
      }
      region = tab;
    }
    triangulate(face.loop, mesh.positions, (a, b, c) => {
      indices.push(a, b, c);
      faceRegion.push(region);
    });
  }
  const { areas } = faceNormals(positions, indices);
  for (const r of regions) r.area = 0;
  areas.forEach((a, f) => (regions[faceRegion[f]].area += a));
  return { ...body, positions, indices: new Uint32Array(indices), faceRegion: new Uint32Array(faceRegion), regions };
}

/**
 * The outer wall of the frame. Small outward-facing details (clips, notches) are left out;
 * they can still be picked by hand.
 */
export function outerSideRegions(body: Body): number[] {
  const outer = body.regions.filter((r) => r.kind === 'side' && r.outer);
  const largest = Math.max(0, ...outer.map((r) => r.area));
  return outer.filter((r) => r.area > largest * 0.2).map((r) => r.id);
}

/** The flat faces at the very top of the body, without tabs and lower ledges. */
export function topRegions(body: Body): number[] {
  const heights = body.regions.map(() => -Infinity);
  body.faceRegion.forEach((r, f) => {
    for (let k = 0; k < 3; k++) heights[r] = Math.max(heights[r], body.positions[body.indices[f * 3 + k] * 3 + 2]);
  });
  const highest = Math.max(...heights);
  const tops = body.regions.filter((r) => r.kind === 'top' && heights[r.id] > highest - 0.05);
  const largest = Math.max(0, ...tops.map((r) => r.area));
  return tops.filter((r) => r.area > largest * 0.2).map((r) => r.id);
}
