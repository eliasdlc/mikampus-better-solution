import { useEffect, useState } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';

// One read of the Panel with the last reading kept. When the connection to
// mikampus drops, the screen keeps what it had and says when that was read
// (`readAt`), instead of going blank. The last reading also survives a reload of
// the tab (sessionStorage, gone when the tab closes). It refreshes by itself:
// the data is local, so asking again costs nothing.

type Saved<T> = { savedAt: number; data: T };

function readSaved<T>(key: string): Saved<T> | null {
  try {
    const raw = window.sessionStorage.getItem(`mikampus-panel:${key}`);
    return raw ? (JSON.parse(raw) as Saved<T>) : null;
  } catch {
    return null;
  }
}

function writeSaved<T>(key: string, data: T): void {
  try {
    window.sessionStorage.setItem(`mikampus-panel:${key}`, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // Storage full or blocked: the screen still works, it just forgets on reload.
  }
}

/** For an action whose answer is the whole new state: the cache and the kept reading move together. */
export function keepReading<T>(client: QueryClient, key: string, data: T): void {
  client.setQueryData(['panel', key], data);
  writeSaved(key, data);
}

export function usePanelQuery<T>(key: string, load: () => Promise<T>, refreshMs = 60_000) {
  const saved = readSaved<T>(key);
  const query = useQuery({
    queryKey: ['panel', key],
    queryFn: async () => {
      const data = await load();
      writeSaved(key, data);
      return data;
    },
    initialData: saved?.data,
    initialDataUpdatedAt: saved?.savedAt,
    // A kept reading only covers the gap: a screen that opens always asks again,
    // or a reload would show for a while what changed just before it.
    refetchOnMount: 'always',
    refetchInterval: refreshMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  return {
    data: query.data ?? null,
    /** Nothing to show yet: first load with no earlier reading. */
    loading: query.isPending,
    /** The last read failed: whatever `data` holds is the earlier reading. */
    failed: query.isError,
    /** When `data` was read, as a Date, or null. */
    readAt: query.dataUpdatedAt ? new Date(query.dataUpdatedAt) : null,
    refetch: query.refetch,
  };
}

/** The clock of the screen, one tick a minute: enough for "2 h 10 min", cheap to render. */
export function useNow(tickMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), tickMs);
    return () => window.clearInterval(id);
  }, [tickMs]);
  return now;
}
