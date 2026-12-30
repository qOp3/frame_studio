import * as Comlink from 'comlink';
import { writeStl } from '../core/export';
import { importModel } from '../core/import';
import { creasedNormals } from '../core/mesh';
import { bakeRelief } from '../core/relief';
import { selectionMask } from '../core/selection';
import { thinnestWall } from '../core/thickness';
import type { BakedBody, Body, MeshData, Model, ReliefParams, WeaveParams } from '../core/types';

const api = {
  importModel(fileName: string, data: ArrayBuffer): Model {
    return importModel(fileName, data);
  },
  bakeRelief(body: Body, regions: number[], weave: WeaveParams, relief: ReliefParams): BakedBody {
    const mask = selectionMask(body, regions);
    const { source, group, ...mesh } = bakeRelief(body, mask, weave, relief);
    const normals = creasedNormals(mesh.positions, mesh.indices, group);
    const faceRegion = source.map((f) => body.faceRegion[f]);
    const before = thinnestWall(body, mask);
    const wall = before && before.thickness - (relief.direction === 'in' ? relief.depth : 0);
    return Comlink.transfer({ mesh, normals, faceRegion, wall }, [
      mesh.positions.buffer,
      mesh.indices.buffer,
      normals.buffer,
      faceRegion.buffer,
    ] as ArrayBuffer[]);
  },
  writeStl(meshes: MeshData[]): ArrayBuffer {
    const stl = writeStl(meshes);
    return Comlink.transfer(stl, [stl]);
  },
};

export type GeometryApi = typeof api;
Comlink.expose(api);
