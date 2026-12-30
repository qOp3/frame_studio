import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { MeshData, Vec3 } from './types';

/** Returns a function giving the distance to the first surface along a ray, or null if it escapes. */
export function createRaycaster({ positions, indices }: MeshData) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices.slice(), 1));
  const bvh = new MeshBVH(geometry);
  const ray = new Ray(new Vector3(), new Vector3());
  const OFFSET = 1e-3; // start just off the surface so it does not hit itself
  return (origin: Vec3, direction: Vec3): number | null => {
    ray.direction.set(...direction);
    ray.origin.set(...origin).addScaledVector(ray.direction, OFFSET);
    const hit = bvh.raycastFirst(ray, DoubleSide);
    return hit ? hit.distance + OFFSET : null;
  };
}
