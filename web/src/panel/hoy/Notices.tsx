import { atWords, readAtLabel } from '../ahora/time.ts';
import { SecondaryKey } from '../ui/Keys.tsx';
import { FirstTime, OfflineState, PartialFailure } from '../ui/States.tsx';
import type { Hoy, SourceStatus } from './api.ts';

// What a screen says when the data it stands on is not whole: never read yet,
// one source failing while the rest is fine, or the connection to mikampus
// itself lost. Each one names what is true and offers the one next step.

const PLATFORM: Record<string, string> = { pva: 'la PVA', micampus: 'MiCampus' };
const SHORT: Record<string, string> = { pva: 'PVA', micampus: 'MiCampus' };

export const platformName = (platform: string): string => SHORT[platform] ?? platform;

/** `PVA, 11:05 a. m.`: the tag an old reading carries. */
export function readingTag(platform: string, readAt: string | null): string {
  const clock = readAtLabel(readAt);
  return clock ? `${platformName(platform)}, ${clock}` : platformName(platform);
}

export function isFirstRead(sources: Hoy['sources']): boolean {
  const all = [sources.schedule, sources.deadlines].filter((s): s is NonNullable<SourceStatus> => s !== null);
  return all.length > 0 && all.every((s) => s.status === 'never_synced');
}

/** One notice per source that failed, with the hour of what is still shown. */
export function SourceFailures({ sources }: { sources: Hoy['sources'] }) {
  const failing = [sources.schedule, sources.deadlines, sources.submissions].filter(
    (s, index, all): s is NonNullable<SourceStatus> => s !== null && s.status === 'failing' && all.findIndex((o) => o?.platform === s.platform && o?.status === 'failing') === index
  );
  return (
    <>
      {failing.map((source) => (
        <PartialFailure
          key={source.platform}
          source={PLATFORM[source.platform] ?? source.platform}
          readAt={source.lastSuccessAt ? atWords(readAtLabel(source.lastSuccessAt) ?? '') : undefined}
          action={<SecondaryKey to="/ajustes">Ver las conexiones</SecondaryKey>}
        />
      ))}
    </>
  );
}

export function FirstRead() {
  return (
    <FirstTime title="Estoy leyendo tu horario y la PVA por primera vez">
      Lo que ya llegó aparece aquí; no hace falta esperar a que termine.
    </FirstTime>
  );
}

/** The connection to mikampus dropped: what is shown is the earlier reading, with its hour. */
export function Offline({ readAt }: { readAt: Date | null }) {
  const clock = readAt ? readAtLabel(readAt.toISOString()) : null;
  return <OfflineState readAt={clock ? atWords(clock) : undefined} />;
}
