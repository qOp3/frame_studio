import type { Mesh } from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { weld } from './mesh';
import { segment } from './segment';
import type { Model } from './types';

function readSoups(fileName: string, data: ArrayBuffer) {
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'stl') {
    const geometry = new STLLoader().parse(data);
    return [{ name: 'Body', soup: geometry.getAttribute('position').array }];
  }
  if (ext === 'obj') {
    const soups: { name: string; soup: ArrayLike<number> }[] = [];
    new OBJLoader().parse(new TextDecoder().decode(data)).traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh) soups.push({ name: mesh.name, soup: mesh.geometry.getAttribute('position').array });
    });
    return soups;
  }
  throw new Error(`不支持的格式: .${ext}（目前支持 OBJ / STL）`);
}

export function importModel(fileName: string, data: ArrayBuffer): Model {
  const soups = readSoups(fileName, data).filter((s) => s.soup.length > 0);
  if (!soups.length) throw new Error('文件里没有三角面');

  // Neither format stores units. Shapr3D writes OBJ in metres and STL in millimetres,
  // so anything smaller than 1 unit overall is taken to be metres.
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { soup } of soups)
    for (let i = 0; i < soup.length; i++) {
      min[i % 3] = Math.min(min[i % 3], soup[i]);
      max[i % 3] = Math.max(max[i % 3], soup[i]);
    }
  const unitScale = Math.max(...max.map((v, i) => v - min[i])) < 1 ? 1000 : 1;

  return {
    name: fileName,
    unitScale,
    bodies: soups.map(({ name, soup }) => {
      const { positions, indices } = weld(soup, unitScale);
      return segment(name, positions, indices);
    }),
  };
}
