import { useInfiniteQuery } from '@tanstack/react-query';
import { AREAS } from '../../../../../src/shared/permissions.ts';
import { sentence } from '../../format.ts';
import { QuietButton, SecondaryKey } from '../../ui/Keys.tsx';
import { Skeleton } from '../../ui/Skeleton.tsx';
import { PartialFailure } from '../../ui/States.tsx';
import { ListCard, Section } from '../avisos/parts.tsx';
import { Outcome } from '../pieces.tsx';
import { LOG_KEY, fetchLog, type ConnectionKey, type LogEntry, type Permissions } from './api.ts';
import { AgentGlyph, type AgentGlyphName } from './glyphs.tsx';
import { CONNECTION_PLACES, askedFor, moment, timesLine, unbroken } from './rules.ts';

// "Lo que hizo": the record of the agents, in the sentences the server wrote.
// They are drawn as text. A refusal asks for nothing by itself; from it the
// student can reach the "Permitir" of that area.

export function useAgentLog() {
  return useInfiniteQuery({
    queryKey: LOG_KEY,
    queryFn: ({ pageParam }) => fetchLog(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    retry: false,
    networkMode: 'always',
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
}

const WRITES = new Set<string>(AREAS.filter((area) => area.kind === 'write').map((area) => area.key));

function glyphOf(entry: LogEntry): AgentGlyphName {
  if (entry.refused || entry.what === 'revoked' || entry.what === 'expired') return 'nunca';
  return entry.what === 'write' || (entry.area && WRITES.has(entry.area)) ? 'editar' : 'leer';
}

export function Log({
  log,
  data,
  onSeePermission,
}: {
  log: ReturnType<typeof useAgentLog>;
  data: Permissions | undefined;
  onSeePermission: (connection: ConnectionKey, area: string) => void;
}) {
  const now = new Date();
  const entries = log.data?.pages.flatMap((page) => page.entries) ?? [];
  const leads = askedFor(entries, data);
  const severalCalled = (data?.connections.filter((c) => c.lastCallAt).length ?? 2) > 1;
  const from = (entry: LogEntry) =>
    entry.connection === null ? '; sin conexión conocida' : severalCalled ? `; ${CONNECTION_PLACES[entry.connection]}` : '';
  const failed = log.isError && !log.isFetchNextPageError;

  return (
    <Section id="lo-que-hizo" title="Lo que hizo" meta="Lo más reciente primero. Queda 90 días en esta laptop.">
      {failed && (
        <PartialFailure
          source="el registro"
          detail={`${log.data ? `${sentence(`Lo que ves es de ${moment(new Date(log.dataUpdatedAt).toISOString(), now)}`)} ` : ''}Los permisos siguen rigiendo igual.`}
          action={<SecondaryKey onClick={() => void log.refetch()}>Probar otra vez</SecondaryKey>}
        />
      )}
      {log.isPending ? (
        <Skeleton lines={5} label="Cargando lo que hizo" />
      ) : entries.length > 0 ? (
        <ListCard>
          {entries.map((entry) => (
            <li key={entry.id} className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 py-3">
              <AgentGlyph name={glyphOf(entry)} className="text-pv-body mt-px" />
              <div className="min-w-0">
                <p className="m-0 text-[15px] leading-[22px] break-words">
                  {entry.refused ? <strong className="font-semibold">{entry.sentence}</strong> : entry.sentence}
                  {entry.note && ` ${entry.note}`}
                </p>
                <p className="text-pv-mute m-0 text-[13px] leading-[18px]">
                  {unbroken(timesLine(entry, now))}
                  {from(entry)}
                </p>
                {leads.has(entry.id) && (
                  <button
                    type="button"
                    onClick={() => onSeePermission(entry.connection!, entry.area!)}
                    className="-mb-2 inline-flex min-h-11 items-center text-[15px] font-semibold underline underline-offset-[3px]"
                  >
                    Ver el permiso
                  </button>
                )}
              </div>
            </li>
          ))}
          {log.hasNextPage && (
            <li className="flex flex-col items-start gap-1 py-1">
              {log.isFetchNextPageError && <Outcome ok={false}>No pude leer lo anterior.</Outcome>}
              <QuietButton
                className="-ml-3.5 !px-3.5"
                aria-disabled={log.isFetchingNextPage || undefined}
                onClick={() => {
                  if (!log.isFetchingNextPage) void log.fetchNextPage();
                }}
              >
                Ver más
              </QuietButton>
            </li>
          )}
        </ListCard>
      ) : failed ? null : (
        <p className="bg-pv-sf text-pv-body m-0 rounded-[var(--pv-r-card)] p-4 text-[15px] leading-[22px] shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5">
          {sentence('Ningún agente ha hecho nada en los últimos 90 días')} Aquí queda cada lectura, cada cambio y lo que quiso y no pudo.
        </p>
      )}
    </Section>
  );
}
