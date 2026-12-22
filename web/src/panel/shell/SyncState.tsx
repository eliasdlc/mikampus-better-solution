import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchSyncState, type SyncState as SyncData } from '../../lib/api.ts';
import { parseServerDate } from '../../lib/time.ts';
import { SyncControl } from '../../components/SyncControl.tsx';
import { time } from '../format.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { Sheet } from '../ui/Sheet.tsx';

// The sync state, where DESIGN.md puts it: the foot of the sidebar on desktop,
// the top right on the phone. "Al día, leído a la 1:48 p. m." in gray; reading
// changes the glyph; a failure changes the glyph and the weight, never the
// color. Tapping it opens the full control (what is stale, update now, how often).

export type SyncSummary = { icon: IconName; duotone: boolean; short: string; long: string; fault: boolean };

export function summarizeSync(data: SyncData | undefined): SyncSummary {
  if (!data) return { icon: 'conexion', duotone: false, short: 'Sincronización', long: 'Sincronización', fault: false };
  const sources = data.sources;
  const failing = sources.filter((s) => s.lastStatus === 'error' || s.lastStatus === 'blocked');
  const stamps = sources
    .map((s) => s.syncedAt)
    .filter((s): s is string => Boolean(s))
    .map((s) => parseServerDate(s).getTime())
    .filter((n) => !Number.isNaN(n));
  const last = stamps.length ? time(new Date(Math.max(...stamps))) : null;
  const readAt = last ? `leído a la ${last}` : null;

  if (data.running) {
    return { icon: 'leyendo', duotone: false, short: 'Leyendo', long: 'Leyendo ahora', fault: false };
  }
  if (failing.length) {
    const name = failing[0].label;
    return {
      icon: 'falla',
      duotone: true,
      short: 'Falla',
      long: `${name} no se pudo leer${readAt ? `, lo demás ${readAt}` : ''}`,
      fault: true,
    };
  }
  if (data.hold) return { icon: 'espera', duotone: false, short: 'En pausa', long: data.hold, fault: false };
  const stale = sources.filter((s) => s.expired && s.relevant).length;
  if (stale) {
    return {
      icon: 'conexion',
      duotone: false,
      short: 'Por actualizar',
      long: `Hay ${stale} por actualizar${readAt ? `, ${readAt}` : ''}`,
      fault: false,
    };
  }
  if (!readAt) return { icon: 'conexion', duotone: false, short: 'Sin lecturas', long: 'Todavía no se ha leído nada', fault: false };
  return { icon: 'ok', duotone: false, short: 'Al día', long: `Al día, ${readAt}`, fault: false };
}

export function SyncState({ variant }: { variant: 'sidebar' | 'phone' }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['sync'],
    queryFn: fetchSyncState,
    // Same minute as the backend tick; reading it is a query to SQLite, never the portal.
    refetchInterval: 60_000,
  });
  const s = summarizeSync(data);
  const weight = s.fault ? 'font-bold' : 'font-medium';

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="hover:bg-pv-ink/[0.055] flex min-h-[52px] w-full items-center gap-3 rounded-[var(--pv-r-key)] px-3 py-1.5 text-left"
        >
          <Icon name={s.icon} duotone={s.duotone} className={`size-[18px] ${s.fault ? 'text-pv-ink' : 'text-pv-mute'}`} />
          <span className={`${s.fault ? 'text-pv-ink' : 'text-pv-mute'} text-[13px] leading-[18px] ${weight}`}>{s.long}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={s.long}
          className={`hover:bg-pv-ink/[0.055] inline-flex min-h-11 items-center gap-1.5 rounded-[var(--pv-r-key)] px-2.5 text-sm leading-5 ${weight} ${s.fault ? 'text-pv-ink' : 'text-pv-mute'}`}
        >
          <Icon name={s.icon} duotone={s.duotone} className="size-[18px]" />
          <span className="max-[430px]:sr-only">{s.short}</span>
        </button>
      )}
      <Sheet open={open} onClose={() => setOpen(false)} title="Sincronización">
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">{s.long}.</p>
        <SyncControl />
      </Sheet>
    </>
  );
}
