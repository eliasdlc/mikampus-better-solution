import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { sortByUrgency } from '../../../../src/shared/panel/standing.ts';
import { cycleFromStart } from '../format.ts';
import { fetchNotas, fetchNotasCurso } from '../notas/api.ts';
import { CourseCard } from '../notas/CourseCard.tsx';
import { CourseDetail } from '../notas/CourseDetail.tsx';
import { PASS_MARK_COPY, readLabel, readWhen } from '../notas/copy.ts';
import { ReadLine } from '../notas/ReadLine.tsx';
import { useWide } from '../notas/useWide.ts';
import { SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState, FirstTime, OfflineState, PartialFailure, PausedState } from '../ui/States.tsx';

// Notas (`/notas`): am I going to pass. Per course, what the student has of
// what was graded, what they need in what is left and a verdict in words, the
// most urgent first. On a wide screen the selected course opens beside the list;
// on the phone it opens its page. The index, the simulator and the goals stay
// one link away, in `/notas/historial`.
export function Notas() {
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const list = useQuery({ queryKey: ['panel', 'notas'], queryFn: fetchNotas, retry: false, staleTime: 60_000 });
  const sorted = sortByUrgency(list.data?.courses ?? []);
  const running = sorted.filter((course) => !course.ended);
  const ended = sorted.filter((course) => course.ended);
  const courses = [...running, ...ended];
  const chosen = Number(params.get('materia'));
  const selected = courses.find((c) => c.courseId === chosen) ?? courses[0] ?? null;
  const detail = useQuery({
    queryKey: ['panel', 'notas', selected?.courseId],
    queryFn: () => fetchNotasCurso(selected!.courseId),
    enabled: wide && selected !== null,
    retry: false,
    staleTime: 60_000,
  });
  const now = new Date();
  const source = list.data?.source ?? null;
  const read = readLabel(source, now);
  const when = readWhen(source, now) ?? undefined;
  const term = list.data?.term;
  const cycle = term?.startDate ? cycleFromStart(term.startDate) : null;
  const hint = cycle && cycle !== 'sin ciclo' ? `Ciclo ${cycle}. ${PASS_MARK_COPY}` : PASS_MARK_COPY;

  return (
    <>
      <PageHeader title="Notas" hint={hint} />
      <div className="flex flex-col gap-4">
        {list.isPending ? (
          <Skeleton lines={6} label="Cargando las notas" />
        ) : list.isError && !list.data ? (
          <OfflineState action={<SecondaryKey onClick={() => void list.refetch()}>Reintentar</SecondaryKey>} />
        ) : courses.length === 0 && source?.paused ? (
          <PausedState readAt={when} />
        ) : courses.length === 0 ? (
          source?.status === 'never_synced' || source === null ? (
            <FirstTime title="Todavía no he leído tus notas de la PVA">
              Cuando la sincronización termine, aquí ves materia por materia si vas a pasar.
            </FirstTime>
          ) : (
            <EmptyState title="La PVA no tiene materias para mostrar" next="Cuando haya materias con notas, aquí ves si vas a pasar." />
          )
        ) : (
          <>
            {source?.paused && <PausedState readAt={when} />}
            {source?.status === 'failing' && !source.paused && (
              <PartialFailure source="la PVA" readAt={when} />
            )}
            {list.isError && <OfflineState readAt={when} />}
            <ReadLine text={read} />
            <p className="text-pv-body m-0 text-[15px] leading-[22px]">
              La barra es lo que llevas de lo evaluado; la línea, lo que necesitas en lo que falta para llegar a 70.
            </p>
            <div className="grid items-start gap-4 min-[1100px]:grid-cols-2">
              <div className="flex flex-col gap-3">
                {[
                  { label: 'Materias', rows: running },
                  { label: 'Ciclos anteriores', rows: ended },
                ].map(({ label, rows }) =>
                  rows.length === 0 ? null : (
                    <section key={label} aria-label={label} className="flex flex-col gap-3">
                      {ended.length > 0 && running.length > 0 && rows === ended && (
                        <h2 className="m-0 mt-2 px-1 text-[17px] leading-6 font-semibold">{label}</h2>
                      )}
                      <ul className="m-0 flex list-none flex-col gap-3 p-0">
                        {rows.map((course) => (
                          <li key={course.courseId}>
                            <CourseCard
                              course={course}
                              selected={wide && selected?.courseId === course.courseId}
                              onSelect={wide ? (id) => setParams({ materia: String(id) }, { replace: true }) : undefined}
                            />
                          </li>
                        ))}
                      </ul>
                    </section>
                  )
                )}
              </div>
              {wide && (
                <div className="sticky top-4">
                  {detail.data ? (
                    <CourseDetail detail={detail.data} now={now} embedded />
                  ) : detail.isError ? (
                    <PartialFailure source="esta materia" detail="Elige otra o intenta de nuevo." />
                  ) : (
                    <Skeleton lines={8} label="Cargando la materia" />
                  )}
                </div>
              )}
            </div>
            <SecondaryKey to="/notas/historial">Historial, índice y metas</SecondaryKey>
          </>
        )}
      </div>
    </>
  );
}
