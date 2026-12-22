import { useQuery } from '@tanstack/react-query';
import { External } from '../dinero/External.tsx';
import { Card } from '../ui/Card.tsx';
import { MainKey, SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { pausedSource } from '../ui/paused.ts';
import { EmptyState, OfflineState, PausedState } from '../ui/States.tsx';
import { fetchTramites } from '../tramites/api.ts';
import { DoneFold, EvaluationCard, HoldCard, UnknownEvaluationCard } from '../tramites/Cards.tsx';
import { HoldsCard } from '../tramites/HoldsCard.tsx';
import { MICAMPUS_STUDENT_CENTER, evaluationsTruth, holdsOf, isAllClear, readAtWords, summaryLine } from '../tramites/rules.ts';

// Trámites (`/tramites`): what the university asks of me that is not studying.
// Only what is pending, by date, with what MiCampus says about it, and what is
// done folded away. It only reads: paying, answering an evaluation or solving a
// hold happens in MiCampus, behind a link. A hold opens its own pushed page.
// The evaluation reader ships switched off, so the first thing every student
// sees is its `no_data` state: a finished card with the way out, never "no
// debes nada". "Nothing pending" is said only when both readings exist.
export function Tramites() {
  const query = useQuery({ queryKey: ['panel', 'tramites'], queryFn: fetchTramites, staleTime: 60_000, retry: false });
  const page = query.data ?? null;
  const now = new Date();
  const retry = <SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>;

  if (!page) {
    return (
      <>
        <PageHeader title="Trámites" back={{ to: '/hoy' }} />
        {query.isPending ? <Skeleton lines={7} label="Cargando tus trámites" /> : <OfflineState action={retry} />}
      </>
    );
  }

  const truth = evaluationsTruth(page.evaluations);
  const holds = holdsOf(page.pending);
  const paused = pausedSource(page.sources.holds, page.sources.evaluations);
  // "Nada pendiente" is the card's to say, and only with both readings (isAllClear).
  const hint = page.pending.length > 0 ? summaryLine(page.pending) : undefined;
  // The orange key is the first pending item's; if nothing is pending it is the way out.
  const evaluationKeyIsMain = page.pending.length === 0;
  const Key = evaluationKeyIsMain ? MainKey : SecondaryKey;

  return (
    <>
      <PageHeader title="Trámites" back={{ to: '/hoy' }} hint={hint} />
      <div className="flex flex-col gap-4">
        {query.isError && <OfflineState readAt={readAtWords(page.sources.evaluations ?? page.sources.holds, now)} action={retry} />}
        {paused && <PausedState readAt={readAtWords(paused, now)} />}
        <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            {page.pending.map((item, index) =>
              item.kind === 'evaluation' ? (
                <EvaluationCard key={item.id} item={item} first={index === 0} />
              ) : item.kind === 'evaluation_unknown' ? (
                <UnknownEvaluationCard key={item.id} item={item} first={index === 0} />
              ) : (
                <HoldCard key={item.id} item={item} first={index === 0} />
              )
            )}
            {truth !== 'known' && (
              <Card title="Evaluación profesoral">
                <p className="text-pv-ink m-0 text-lg leading-[26px] font-semibold">Todavía no leo tu evaluación profesoral.</p>
                <p className="text-pv-body m-0 text-base leading-6">
                  {truth === 'gated'
                    ? 'Esta lectura se enciende después de una primera prueba en vivo. Hasta entonces no sé si tienes evaluaciones pendientes, y no lo supongo.'
                    : page.sources.evaluations?.paused
                      ? 'Aún no se ha guardado ninguna lectura.'
                      : 'Aún no se ha guardado ninguna lectura. Se lee con la próxima sincronización.'}{' '}
                  Se llena en MiCampus.
                </p>
                <Key href={MICAMPUS_STUDENT_CENTER} className="self-start">
                  <External />
                  Abrir MiCampus
                </Key>
              </Card>
            )}
            {isAllClear(page) && (
              <EmptyState
                title="No le debes ningún trámite a la universidad"
                next="Leí tus retenciones y tu evaluación profesoral: no hay nada pendiente. Si MiCampus pone algo nuevo, sale aquí."
                action={<SecondaryKey to="/inscripcion">Preparar tu inscripción</SecondaryKey>}
              />
            )}
          </div>
          <div className="flex flex-col gap-4">
            <DoneFold done={page.done} />
            <HoldsCard source={page.sources.holds} count={holds.length} now={now} />
          </div>
        </div>
      </div>
    </>
  );
}
