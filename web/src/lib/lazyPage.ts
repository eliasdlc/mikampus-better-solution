import { lazy, type ComponentType } from 'react';

// A screen that travels in its own file. The app opens with the shell and Ahora
// alone; the rest is fetched once the first screen is painted, so going to it is
// instant and the service worker keeps it for a reload without the server.

type Load = () => Promise<Record<string, unknown>>;

const pending = new Set<Load>();

export function lazyPage(load: Load, name: string) {
  pending.add(load);
  return lazy(async () => {
    const module = await load();
    return { default: module[name] as ComponentType };
  });
}

/** Fetches every screen that is still missing, one at a time and out of the way. */
export function prefetchPages(): void {
  const next = () => {
    const [load] = pending;
    if (!load) return;
    pending.delete(load);
    void load()
      .catch(() => undefined) // offline: the screen asks again when it opens
      .then(schedule);
  };
  const schedule = () => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(next, { timeout: 2000 });
    else setTimeout(next, 200);
  };
  schedule();
}

const RELOADED = 'mikampus:chunk-reload';

/**
 * After an update the open tab asks for files of the old build, which are gone.
 * One reload brings the new build; the mark keeps a real failure from looping.
 */
export function reloadOnMissingChunk(): void {
  window.addEventListener('vite:preloadError', (event) => {
    const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem(RELOADED, String(Date.now()));
    event.preventDefault();
    window.location.reload();
  });
}
