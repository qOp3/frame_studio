import type { Body } from './types';

/** Region ids -> per-triangle flags. */
export function selectionMask(body: Body, regionIds: readonly number[]): Uint8Array {
  const chosen = new Set(regionIds);
  return Uint8Array.from(body.faceRegion, (r) => (chosen.has(r) ? 1 : 0));
}
