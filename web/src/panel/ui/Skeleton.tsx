import { useEffect, useState } from 'react';
import { SKELETON_DELAY_MS } from '../rules.ts';

// Loading shows the shape of what is coming, and only after 300 ms: a fast load
// never flashes a gray block. No shimmer and no spinner (nothing repaints
// forever); the blocks are still. `lines` is the rows of the real content, so
// the page does not jump when it lands.
export function useAfterDelay(active: boolean, delayMs = SKELETON_DELAY_MS): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) {
      setLate(false);
      return;
    }
    const id = window.setTimeout(() => setLate(true), delayMs);
    return () => window.clearTimeout(id);
  }, [active, delayMs]);
  return active && late;
}

export function Skeleton({
  loading = true,
  lines = 3,
  card = true,
  label = 'Cargando',
}: {
  loading?: boolean;
  lines?: number;
  /** Wrap the lines in a card-shaped surface. */
  card?: boolean;
  label?: string;
}) {
  const show = useAfterDelay(loading);
  if (!show) return null;
  const body = (
    <div role="status" aria-label={label} className="flex flex-col gap-3">
      {Array.from({ length: lines }, (_, i) => (
        <span
          key={i}
          aria-hidden
          className="bg-pv-sf2 block h-4 rounded-[var(--pv-r-block)]"
          style={{ width: i === 0 ? '55%' : i === lines - 1 ? '70%' : '100%' }}
        />
      ))}
    </div>
  );
  return card ? (
    <div className="bg-pv-sf rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5">{body}</div>
  ) : (
    body
  );
}
