import { createElement, lazy, useState, type ComponentType } from 'react';

// A screen that travels in its own file. The app opens with the shell and Ahora
// alone; the rest is fetched once the first screen is painted, so going to it is
// instant and the service worker keeps it for a reload without the server.

type Module = Record<string, unknown>;
export type Load = () => Promise<Module>;

const pending = new Set<Load>();
const loaded = new Map<Load, Module>();

/** Fetches the file of a screen and keeps it, so the screen draws without waiting. */
export async function loadPage(load: Load): Promise<Module> {
  pending.delete(load);
  const module = await load();
  loaded.set(load, module);
  return module;
}

/**
 * The screen of a file. A file already here is drawn at once: through `lazy` it
 * would still suspend, and React keeps a fallback on screen at least 300 ms.
 */
export function lazyPage(load: Load, name: string): ComponentType {
  pending.add(load);
  const Lazy = lazy(async () => ({ default: (await loadPage(load))[name] as ComponentType }));
  return function Page() {
    const [Screen] = useState<ComponentType>(() => (loaded.get(load)?.[name] as ComponentType | undefined) ?? Lazy);
    return createElement(Screen);
  };
}

/** Fetches every screen that is still missing, one at a time and out of the way. */
export function prefetchPages(): void {
  const next = () => {
    const [load] = pending;
    if (!load) return;
    void loadPage(load)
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
