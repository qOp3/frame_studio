import { MIN_WALL } from '../core/types';
import { useStudio } from '../store';

/** Key measurements, always visible below the model. */
export function StatusBar() {
  const { baked, ready, weave } = useStudio();
  const walls = baked?.flatMap((b) => (b?.wall != null ? [b.wall] : [])) ?? [];
  const wall = ready && walls.length ? Math.min(...walls) : null;
  return (
    <footer>
      <span>方格边长 <b>{weave.towWidth.toFixed(1)} mm</b></span>
      <span title="纹路区域内，加纹路后剩余的最小壁厚">
        最薄处 <b className={wall !== null && wall < MIN_WALL ? 'thin' : undefined}>{wall === null ? '—' : `${wall.toFixed(2)} mm`}</b>
      </span>
    </footer>
  );
}
