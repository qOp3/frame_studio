import type { WeaveParams } from './types';

const fract = (x: number) => x - Math.floor(x);

export interface WeaveSample {
  /** 0 in the gaps between tows, 1 on the crown. */
  height: number;
  /** True where the tow running along t is on top, false where the one along s is. */
  warp: boolean;
  /** Position across the visible tow, 0..1. */
  across: number;
  /** Index of the visible tow within the tile. */
  tow: number;
  /** Cells since the visible tow came to the surface. */
  step: number;
}

/**
 * The single definition of the pattern. Both the preview textures and the printed relief
 * sample it, so what is shown is what gets exported. (s, t) are tile coordinates, period 1.
 */
export function sampleWeave(s: number, t: number, float: WeaveParams['float']): WeaveSample {
  const n = 2 * float;
  const x = fract(s) * n;
  const y = fract(t) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const j = Math.min(n - 1, Math.floor(y));
  const phase = (i + j) % n;
  const warp = phase < float;
  const across = warp ? x - i : y - j;
  const along = ((warp ? phase : phase - float) + (warp ? y - j : x - i)) / float;
  // Rounded tops with a finite slope at the edges: steeper walls would alias in the mesh and the print.
  const crown = 1 - Math.abs(2 * across - 1) ** 2.5;
  const crimp = 1 - Math.abs(2 * along - 1) ** (2 * float + 1);
  return { height: crown * crimp, warp, across, tow: warp ? i : j, step: warp ? phase : phase - float };
}

export interface WeaveTextures {
  size: number;
  /** sRGB colour, RGBA8. */
  color: Uint8Array;
  /** Tangent-space normal, RGBA8. */
  normal: Uint8Array;
  /** G = roughness, B = metalness (glTF layout), RGBA8. */
  roughMetal: Uint8Array;
  /** RG = fibre direction, B = strength (glTF KHR_materials_anisotropy layout), RGBA8. */
  anisotropy: Uint8Array;
}

const hash = (n: number) => fract(Math.sin(n * 127.1 + 11.7) * 43758.5453);

/** Render one seamless repeat of the weave to PBR texture data. */
export function bakeWeaveTextures(float: WeaveParams['float'], size = 512): WeaveTextures {
  const make = () => new Uint8Array(size * size * 4).fill(255);
  const out = { size, color: make(), normal: make(), roughMetal: make(), anisotropy: make() };
  const FIBRES = 20;
  // Tow height relative to the tile; exaggerated a little so the weave reads at a distance.
  const bump = 0.12 / (2 * float);
  const height = (px: number, py: number) => sampleWeave((px + 0.5) / size, (py + 0.5) / size, float).height;

  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const w = sampleWeave((x + 0.5) / size, (y + 0.5) / size, float);
      const fibre = hash(Math.floor(w.across * FIBRES) + w.tow * FIBRES + (w.warp ? 0 : 1000));

      const shade = (0.35 + 0.65 * w.height) * (0.75 + 0.5 * fibre) * (w.warp ? 1 : 0.8);
      out.color[o] = 62 * shade;
      out.color[o + 1] = 64 * shade;
      out.color[o + 2] = 68 * shade;

      const slope = (bump * size) / 2;
      const nx = -(height(x + 1, y) - height(x - 1, y)) * slope;
      const ny = -(height(x, y + 1) - height(x, y - 1)) * slope;
      const l = Math.hypot(nx, ny, 1);
      out.normal[o] = (nx / l) * 127.5 + 127.5;
      out.normal[o + 1] = (ny / l) * 127.5 + 127.5;
      out.normal[o + 2] = (1 / l) * 127.5 + 127.5;

      out.roughMetal[o + 1] = 255 * (0.38 + 0.14 * fibre);
      out.roughMetal[o + 2] = 255 * 0.6;

      out.anisotropy[o] = w.warp ? 128 : 255;
      out.anisotropy[o + 1] = w.warp ? 255 : 128;
    }
  return out;
}
