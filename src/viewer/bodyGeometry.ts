import { BufferAttribute, BufferGeometry } from 'three';
import { creasedNormals } from '../core/mesh';
import { selectionMask } from '../core/selection';
import type { Body, MeshData, WeaveParams } from '../core/types';
import { toTileSpace, unwrap } from '../core/unwrap';

/** Unindexed geometry with crease-aware normals; corner order matches the source triangles. */
export function smoothGeometry({ positions, indices }: MeshData, normals = creasedNormals(positions, indices)): BufferGeometry {
  const corners = new Float32Array(indices.length * 3);
  for (let c = 0; c < indices.length; c++)
    for (let k = 0; k < 3; k++) corners[c * 3 + k] = positions[indices[c] * 3 + k];
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(corners, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  return geometry;
}

export interface TexturedGeometry {
  geometry: BufferGeometry;
  /** Source triangle for each drawn triangle, to resolve clicks. */
  order: Uint32Array;
}

/** Group 0 = textured faces, group 1 = the rest. */
export function texturedGeometry(base: BufferGeometry, body: Body, regions: number[], weave: WeaveParams): TexturedGeometry {
  const mask = selectionMask(body, regions);
  const faces = Array.from(mask.keys());
  const order = Uint32Array.from([...faces.filter((f) => mask[f]), ...faces.filter((f) => !mask[f])]);
  const chosen = mask.reduce((sum, on) => sum + on, 0);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', base.getAttribute('position'));
  geometry.setAttribute('normal', base.getAttribute('normal'));
  geometry.setAttribute('uv', new BufferAttribute(toTileSpace(unwrap(body, mask), weave), 2));
  geometry.setIndex(new BufferAttribute(Uint32Array.from({ length: order.length * 3 }, (_, i) => order[Math.floor(i / 3)] * 3 + (i % 3)), 1));
  if (chosen) geometry.addGroup(0, chosen * 3, 0);
  if (chosen < order.length) geometry.addGroup(chosen * 3, (order.length - chosen) * 3, 1);
  return { geometry, order };
}
