import { UP, dot, faceNeighbours, faceNormals, vertex } from './mesh';
import { createRaycaster } from './raycast';
import type { Body, Region, RegionKind, Vec3 } from './types';

const CREASE = Math.cos((30 * Math.PI) / 180);

function classify(slope: number): RegionKind {
  if (Math.abs(slope) < 0.2) return 'side';
  if (slope > 0.95) return 'top';
  if (slope < -0.95) return 'bottom';
  return 'slant';
}

/** Split a body into smooth regions: flood fill that stops at creases and where the orientation class changes. */
export function segment(name: string, positions: Float32Array, indices: Uint32Array): Body {
  const { normals, areas } = faceNormals(positions, indices);
  const neighbours = faceNeighbours(indices, positions.length / 3);
  const kinds = normals.map((n) => classify(dot(n, UP)));
  const isOpen = openSkyTest(positions, indices);

  const NONE = 0xffffffff;
  const faceRegion = new Uint32Array(normals.length).fill(NONE);
  const regions: Region[] = [];
  for (let seed = 0; seed < normals.length; seed++) {
    if (faceRegion[seed] !== NONE) continue;
    const id = regions.length;
    const stack = [seed];
    faceRegion[seed] = id;
    let area = 0;
    let openArea = 0;
    while (stack.length) {
      const f = stack.pop()!;
      area += areas[f];
      if (kinds[seed] === 'side' && isOpen(f, normals[f])) openArea += areas[f];
      for (const g of neighbours[f]) {
        if (faceRegion[g] !== NONE || kinds[g] !== kinds[f] || dot(normals[f], normals[g]) < CREASE) continue;
        faceRegion[g] = id;
        stack.push(g);
      }
    }
    regions.push({ id, kind: kinds[seed], outer: openArea > area / 2, area });
  }
  return { name, positions, indices, faceRegion, regions };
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
 * Default target for "the sides of the frame": the outer wall. Small outward-facing
 * details (clips, notches) are left out; they can still be picked by hand.
 */
export function outerSideRegions(body: Body): number[] {
  const outer = body.regions.filter((r) => r.kind === 'side' && r.outer);
  const largest = Math.max(0, ...outer.map((r) => r.area));
  return outer.filter((r) => r.area > largest * 0.2).map((r) => r.id);
}
