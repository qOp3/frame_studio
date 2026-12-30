import * as Comlink from 'comlink';
import type { GeometryApi } from './geometry.worker';

/** All heavy geometry runs here. To move it to a server later, replace this one object. */
export const geometry = Comlink.wrap<GeometryApi>(
  new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' }),
);
