import { faceNormals } from './mesh';
import type { MeshData } from './types';

/** Binary STL in mm. */
export function writeStl(meshes: MeshData[]): ArrayBuffer {
  const total = meshes.reduce((sum, m) => sum + m.indices.length / 3, 0);
  const buffer = new ArrayBuffer(84 + total * 50);
  const view = new DataView(buffer);
  view.setUint32(80, total, true);
  let o = 84;
  for (const { positions, indices } of meshes) {
    const { normals } = faceNormals(positions, indices);
    for (let f = 0; f < normals.length; f++, o += 50) {
      normals[f].forEach((v, i) => view.setFloat32(o + i * 4, v, true));
      for (let c = 0; c < 9; c++)
        view.setFloat32(o + 12 + c * 4, positions[indices[f * 3 + Math.floor(c / 3)] * 3 + (c % 3)], true);
    }
  }
  return buffer;
}
