import { CanvasTexture, MeshPhysicalMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import type { WeaveParams } from '../core/types';
import { bakeWeaveTextures } from '../core/weave';

function repeating(data: Uint8Array, size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), size, size), 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 16;
  return texture;
}

export function createCarbonMaterial(float: WeaveParams['float']) {
  const t = bakeWeaveTextures(float);
  const map = repeating(t.color, t.size);
  map.colorSpace = SRGBColorSpace;
  const roughMetal = repeating(t.roughMetal, t.size);
  return new MeshPhysicalMaterial({
    map,
    normalMap: repeating(t.normal, t.size),
    roughnessMap: roughMetal,
    metalnessMap: roughMetal,
    roughness: 1,
    metalness: 1,
    // Fibres reflect along their length, which is what makes the twill flip between light and dark.
    anisotropy: 0.85,
    anisotropyMap: repeating(t.anisotropy, t.size),
    clearcoatRoughness: 0.04,
  });
}

export function disposeCarbonMaterial(m: MeshPhysicalMaterial) {
  for (const t of [m.map, m.normalMap, m.roughnessMap, m.anisotropyMap]) t?.dispose();
  m.dispose();
}

export const plainMaterial = new MeshPhysicalMaterial({ color: '#8d9096', roughness: 0.55 });
export const plateMaterial = new MeshPhysicalMaterial({ color: '#b8d4e3', roughness: 0.1, transparent: true, opacity: 0.3 });
