import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { creditBreakdown, cycleLabel, exemptCourses, projectedPercent, rankUnblockers, termMap } from '../../../../src/shared/panel/career.ts';
import { fetchDegreePath, fetchRequirements } from '../../lib/api.ts';
import { CareerCard } from '../carrera/CareerCard.tsx';
import { opensSentence } from '../carrera/copy.ts';
import { TermMap } from '../carrera/TermMap.tsx';
import { careerPercent, time, shortDate } from '../format.ts';
import { Card } from '../ui/Card.tsx';
import { SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Rows, Row } from '../ui/Row.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { FirstTime, OfflineState, PartialFailure } from '../ui/States.tsx';
import { Tag } from '../ui/Tag.tsx';
import { parseServerDate } from '../../lib/time.ts';

// Carrera (`/carrera`): how much is left. The official percentage large, the
// projected one smaller, the bar, the estimated end, what unblocks the most,
// the exempted courses and the map of the curriculum by year and cycle. It reads
// what the last sync of MiCampus stored (`/api/requirements`) and the degree
// path; it never reads the portal.
const MAX_CREDITS = 18; // the per-cycle ceiling the old Trayectoria starts from

function readWhen(syncedAt: string | null, now: Date): string | null {
  if (!syncedAt) return null;
  const at = parseServerDate(syncedAt);
  if (Number.isNaN(at.getTime())) return null;
  return `${at.toDateString() === now.toDateString() ? 'hoy' : shortDate(at)}, ${time(at)}`;
}

function readFrom(syncedAt: string | null, now: Date): string {
  const when = readWhen(syncedAt, now);
  return when ? `leído ${when}, de MiCampus` : 'Todavía no se ha leído de MiCampus';
}

export function Carrera() {
  const requirements = useQuery({
    queryKey: ['requirements', 'panel-career'],
    queryFn: () => fetchRequirements(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const path = useQuery({
    queryKey: ['degree-path', MAX_CREDITS],
    queryFn: () => fetchDegreePath(MAX_CREDITS),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const tree = requirements.data?.tree ?? null;
  const profile = requirements.data?.profile ?? null;
  const now = new Date();

  const view = useMemo(() => {
    if (!tree) return null;
    const breakdown = creditBreakdown(tree);
    return {
      breakdown,
      projected: projectedPercent(breakdown),
      exempt: exemptCourses(tree),
      map: termMap(tree, path.data ?? null, { currentTermLabel: null }),
    };
  }, [tree, path.data]);

  const unblockers = rankUnblockers(path.data ?? null, 4);
  const cycleOfTerm = (index: number) => cycleLabel(path.data?.terms.find((t) => t.index === index)?.label);

  return (
    <>
      <PageHeader title="Carrera" />
      <div className="flex flex-col gap-5">
        {requirements.isPending ? (
          <Skeleton lines={7} label="Cargando la carrera" />
        ) : !tree || !view ? (
          requirements.isError ? (
            <OfflineState action={<SecondaryKey onClick={() => void requirements.refetch()}>Reintentar</SecondaryKey>} />
          ) : (
            <FirstTime title="Todavía no he leído tu avance de MiCampus">
              Cuando la sincronización termine, aquí ves cuánto llevas de la carrera, cuándo terminarías y qué materia abre más camino.
            </FirstTime>
          )
        ) : (
          <>
            {requirements.isError && <OfflineState readAt={readWhen(requirements.data?.syncedAt ?? null, now) ?? undefined} />}
            {path.isError && (
              <PartialFailure
                source="la ruta a graduación"
                detail="El mapa muestra lo cursado y lo que cursas; lo que falta sale cuando la ruta responda."
                action={<SecondaryKey onClick={() => void path.refetch()}>Reintentar</SecondaryKey>}
              />
            )}
            <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <CareerCard
                career={profile?.career ?? null}
                pensum={profile?.pensum_no ?? null}
                official={careerPercent(tree.units)}
                projected={view.projected}
                breakdown={view.breakdown}
                readLine={readFrom(requirements.data?.syncedAt ?? null, now)}
                path={path.data}
                endCycle={cycleLabel(path.data?.graduationTerm)}
              />
              <div className="flex flex-col gap-4">
                <Card title="Lo que más destraba">
                  {unblockers.length > 0 ? (
                    <Rows label="Materias que más destraban">
                      {unblockers.map((u) => (
                        <Row
                          key={u.code}
                          icon={u.status === 'in_progress' ? 'curso' : 'pend'}
                          title={u.title}
                          meta={`${u.status === 'in_progress' ? 'La llevas ahora.' : `Para ${cycleOfTerm(u.termIndex ?? 0) ?? 'más adelante'}.`} ${opensSentence(u.opens)}`}
                          trailing={<span className="font-mono">destraba {u.total}</span>}
                        />
                      ))}
                    </Rows>
                  ) : (
                    <p className="text-pv-body m-0 text-[15px] leading-[22px]">
                      {path.isPending
                        ? 'Calculando la ruta…'
                        : 'No tengo prerrequisitos de tu plan para decir qué materia abre más camino.'}
                    </p>
                  )}
                </Card>
                <Card title="Convalidaciones y exoneraciones">
                  {view.exempt.length > 0 ? (
                    <Rows label="Materias exoneradas">
                      {view.exempt.map((c) => (
                        <Row
                          key={c.code}
                          title={c.title ?? c.code}
                          meta="Cumple el requisito, 0 créditos."
                          trailing={<Tag>exonerada</Tag>}
                        />
                      ))}
                    </Rows>
                  ) : (
                    <p className="text-pv-body m-0 text-[15px] leading-[22px]">MiCampus no marca ninguna materia como exonerada.</p>
                  )}
                  <p className="text-pv-mute m-0 text-sm leading-5">
                    El informe no separa las convalidadas con créditos: cuentan entre las aprobadas.
                  </p>
                </Card>
              </div>
            </div>
            <TermMap terms={view.map} />
          </>
        )}
      </div>
    </>
  );
}
