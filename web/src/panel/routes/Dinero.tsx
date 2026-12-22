import { useQuery } from '@tanstack/react-query';
import { fetchDinero } from '../dinero/api.ts';
import { EstimateCard, HistoryCard, OwedCard } from '../dinero/Cards.tsx';
import { dineroState, readAtWords, readLine } from '../dinero/rules.ts';
import { SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState, PartialFailure, PausedState } from '../ui/States.tsx';

// Dinero (`/dinero`): how much do I owe and by when. It only reads what the last
// sync of MiCampus stored; paying happens in MiCampus, behind the one orange key.
// It is a pushed page of Hoy ("Atrás" goes there). Two columns from 1100 px:
// what is owed, dominant, on the left; the history and the estimate on the right.
// The reader ships switched off, so the first thing every student sees is the
// `no_data` state: a finished screen with its way out, never "no debes nada".
export function Dinero() {
  const query = useQuery({
    queryKey: ['panel', 'dinero'],
    queryFn: fetchDinero,
    staleTime: 60_000,
    retry: false,
  });
  const page = query.data ?? null;
  const now = new Date();
  const state = page ? dineroState(page) : null;
  const when = page ? readAtWords(page.source, now) : undefined;

  return (
    <>
      <PageHeader title="Dinero" back={{ to: '/hoy' }} hint={page && page.source?.lastSuccessAt ? readLine(page.source, now) : undefined} />
      <div className="flex flex-col gap-4">
        {query.isPending ? (
          <Skeleton lines={7} label="Cargando lo que debes" />
        ) : !page || !state ? (
          <OfflineState action={<SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>} />
        ) : (
          <>
            {query.isError && <OfflineState readAt={when} action={<SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>} />}
            {page.source?.paused && <PausedState readAt={when} />}
            {page.source?.status === 'failing' && !page.source.paused && state !== 'gated' && state !== 'unread' && (
              <PartialFailure
                source="tu cuenta de MiCampus"
                readAt={when}
                detail="Es lo último que pude leer; puede haber cambiado."
              />
            )}
            <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <OwedCard page={page} state={state} />
              <div className="flex flex-col gap-4">
                <HistoryCard page={page} state={state} />
                <EstimateCard page={page} state={state} />
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
