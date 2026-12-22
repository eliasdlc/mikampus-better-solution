import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { ApiError } from '../../lib/api.ts';
import { fetchNotasCurso } from '../notas/api.ts';
import { CourseDetail } from '../notas/CourseDetail.tsx';
import { readLabel, readWhen } from '../notas/copy.ts';
import { ReadLine } from '../notas/ReadLine.tsx';
import { SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState, OfflineState, PartialFailure, PausedState } from '../ui/States.tsx';

// A course inside Notas (`/notas/:courseId`): "¿Voy a pasar?", an example of how
// to get there, what was graded with its feedback and what is left. Its files
// and forums are one link away, in `/notas/:courseId/aula`.
export function NotasCurso() {
  const { courseId = '' } = useParams();
  const query = useQuery({
    queryKey: ['panel', 'notas', Number(courseId)],
    queryFn: () => fetchNotasCurso(courseId),
    retry: false,
    staleTime: 60_000,
  });
  const now = new Date();
  const detail = query.data;
  const missing = query.error instanceof ApiError && query.error.status === 404;
  const when = detail ? (readWhen(detail.source, now) ?? undefined) : undefined;

  return (
    <>
      <PageHeader title={detail?.name ?? 'Materia'} back={{ to: '/notas' }} />
      <div className="flex flex-col gap-4">
        {query.isPending ? (
          <Skeleton lines={8} label="Cargando la materia" />
        ) : missing ? (
          <EmptyState
            title="Esa materia no está en la PVA"
            next="Puede que se haya escondido o que ya no esté en este ciclo."
            action={<SecondaryKey to="/notas">Volver a Notas</SecondaryKey>}
          />
        ) : !detail ? (
          <OfflineState action={<SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>} />
        ) : (
          <>
            {detail.source?.paused && <PausedState readAt={when} />}
            {detail.source?.status === 'failing' && !detail.source.paused && <PartialFailure source="la PVA" readAt={when} />}
            {query.isError && <OfflineState readAt={when} />}
            <ReadLine text={readLabel(detail.source, now)} />
            <CourseDetail detail={detail} now={now} />
          </>
        )}
      </div>
    </>
  );
}
