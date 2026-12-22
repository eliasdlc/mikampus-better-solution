import { useMutation } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { ApiError, syncDropDeadlines } from '../../lib/api.ts';
import { Card } from '../ui/Card.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MainKey, QuietButton, RedKey, SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState } from '../ui/States.tsx';
import { Waiting } from './Answer.tsx';
import { keepHour, meetingsLine, readWhen, seatsLine, sentence } from './copy.ts';
import { Line, Lines } from './Parts.tsx';
import { ExpiredBox, useExpired } from './Review.tsx';
import { credits, creditsLine, dropHint, recordStages, seatLostLine } from './reviewCopy.ts';
import { ClassRows, KeyRow, StateCard, Sunken } from './ReviewParts.tsx';
import { confirmDrop, markSeen, useDropFacts, useDropReview, useRefreshReviews, useReviews, type DropFacts, type Review } from './reviews.ts';

// Dar de baja (`/inscripcion/baja/:classNbr`): its own page, never one more
// click of a list. It says what is lost and what stays in the record before the
// red key, and the server checks the typed code again. What MiCampus does not
// say (the money, what the penalty is) is said as not known.

const HOME = '/inscripcion';

function RecordCard({ facts, onRead }: { facts: DropFacts; onRead: () => void }) {
  const read = useMutation({ mutationFn: () => syncDropDeadlines(facts.course.termCode ?? undefined), onSuccess: onRead });
  const stages = recordStages(facts);
  return (
    <Card title="Qué queda en tu récord">
      {stages.length > 0 ? (
        <ol className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
          {stages.map((stage) => (
            <li key={stage.title} aria-current={stage.here ? 'step' : undefined} className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5 py-2.5">
              <Icon name={stage.here ? 'curso' : 'pend'} className="mt-px size-5" />
              <span>
                <span className="block text-[15px] leading-[22px] font-semibold">{stage.title}</span>
                <span className="text-pv-body block text-sm leading-5">{stage.text}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <>
          <p className="m-0 text-[15px] leading-[22px]">
            No sé si queda en tu récord: depende de los plazos de esta clase, que MiCampus publica aparte. Léelos antes de soltarla.
          </p>
          <KeyRow>
            <SecondaryKey onClick={() => read.mutate()} disabled={read.isPending}>
              {read.isPending ? 'Leyendo los plazos' : 'Leer los plazos'}
            </SecondaryKey>
          </KeyRow>
          {read.isError && (
            <p role="alert" className="m-0 text-sm leading-5 break-words">
              No pude leerlos: {read.error.message}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

function BeforeCard({ facts, enrollUrl }: { facts: DropFacts; enrollUrl: string | null }) {
  const other = facts.alternative;
  if (!other) return null;
  const { figure, rest } = seatsLine(other.seats);
  return (
    <Card title="Antes de soltarla">
      <p className="m-0 text-[15px] leading-[22px]">
        Si es por el horario, la sección {other.section} también te cabe: {keepHour(sentence(meetingsLine(other.meetings)))}{' '}
        {figure && (
          <>
            Tiene <strong className="font-semibold">{sentence([figure, rest.split(';')[0]].join(' '))}</strong>
          </>
        )}
      </p>
      {enrollUrl && (
        <>
          <KeyRow>
            <SecondaryKey href={enrollUrl}>Cambiar de sección en MiCampus</SecondaryKey>
          </KeyRow>
          <p className="text-pv-mute m-0 text-sm leading-5">mikampus no cambia secciones. No sueltes esta hasta saber que la otra te entró.</p>
        </>
      )}
    </Card>
  );
}

function DropCard({ facts, classNbr }: { facts: DropFacts; classNbr: string }) {
  const { course } = facts;
  const refresh = useRefreshReviews();
  const made = useDropReview(classNbr);
  const review = made.data ?? null;
  const timedOut = useExpired(review);
  const send = useMutation({ mutationFn: (typed: string) => confirmDrop(review!.id, typed), onSettled: () => refresh() });
  const again = () => {
    // This card already said why it stopped: Inscripción does not repeat it.
    if (review && refusal?.code === 'stopped') void markSeen(review.id).then(refresh, () => refresh());
    send.reset();
    void made.refetch();
  };
  const refusal = send.error instanceof ApiError ? send.error : null;
  const wrongCode = refusal?.code === 'code';
  const expired = !send.isPending && (send.error && !wrongCode ? refusal?.code === 'expired' : timedOut);
  const failure = made.error ?? (send.error && !wrongCode && !expired ? send.error : null);
  const keep = <QuietButton to={HOME}>Conservar la materia</QuietButton>;

  if (send.isPending) {
    return (
      <StateCard title="Dando de baja en MiCampus" label="Dar de baja" live>
        <Sunken icon="leyendo" lead={`Enviando la baja de ${course.title}.`}>
          Puede tardar un minuto. Si sales de aquí, el envío sigue y en Inscripción te digo qué contestó.
        </Sunken>
      </StateCard>
    );
  }
  if (expired && review) {
    return (
      <StateCard title={`Pasaron ${review.lifeMinutes} minutos`} label="Dar de baja" live>
        <ExpiredBox minutes={review.lifeMinutes} nothing="No se dio de baja nada." />
        <KeyRow>
          <MainKey onClick={again}>Revisar otra vez</MainKey>
          {keep}
        </KeyRow>
      </StateCard>
    );
  }
  if (failure) {
    return (
      <StateCard title="No se dio de baja nada" label="Dar de baja" live>
        <Sunken icon="falla">{failure.message}</Sunken>
        <KeyRow>
          <MainKey onClick={again}>Revisar otra vez</MainKey>
          {keep}
        </KeyRow>
      </StateCard>
    );
  }
  return (
    <StateCard title="Esto cambia en MiCampus" label="Dar de baja">
      <ClassRows
        label="Lo que se da de baja"
        rows={course.sections.map((section, index) => ({
          key: section.classNbr,
          glyph: 'minus',
          title: course.title,
          section: section.section,
          practice: index > 0,
          meetings: section.meetings,
          trailing: index === 0 ? credits(course.credits) : null,
        }))}
      />
      <Lines label="Lo que pierdes">
        <Line icon="candado" lead="El cupo se pierde.">
          {seatLostLine(facts.seats)}
        </Line>
        <Line icon="carrera" lead={creditsLine(facts.credits)} />
        <Line icon="pago" lead="El dinero:">
          MiCampus no dice si te lo devuelve. Pregunta antes en Caja.
        </Line>
      </Lines>
      <RedKey
        word={course.code}
        label={`Dar de baja ${course.title}`}
        prompt={
          <>
            Escribe <strong className="font-mono font-semibold">{course.code}</strong> para confirmar
          </>
        }
        onConfirm={(typed) => send.mutate(typed)}
        pending={!review}
        wayOut={keep}
      />
      {wrongCode && (
        <p role="alert" className="m-0 text-[15px] leading-[22px] font-semibold">
          {refusal.message}
        </p>
      )}
    </StateCard>
  );
}

/** What MiCampus answered to the drop of this class, when it is the last one sent. */
function DropAnswer({ review }: { review: Review }) {
  const refresh = useRefreshReviews();
  const seen = useMutation({ mutationFn: () => markSeen(review.id), onSuccess: refresh });
  const item = review.items[0];
  const out = item.outcome === 'in';
  return (
    <StateCard title={out ? `${item.title} ya no está en tu inscripción` : `${item.title} sigue inscrita`} label="Dar de baja" live>
      <Sunken icon={out ? 'ok' : 'falla'} lead={out ? 'MiCampus la dio de baja.' : 'MiCampus no la dio de baja.'}>
        {item.message ? `Contestó: “${item.message}”` : ''}
      </Sunken>
      <KeyRow>
        <MainKey to={HOME}>Volver a Inscripción</MainKey>
        {!out && (
          <SecondaryKey onClick={() => seen.mutate()} disabled={seen.isPending}>
            Revisar otra vez
          </SecondaryKey>
        )}
      </KeyRow>
    </StateCard>
  );
}

export function Baja() {
  const { classNbr = '' } = useParams();
  const reviews = useReviews();
  const facts = useDropFacts(classNbr);
  const { data } = reviews;
  const header = (title: string, hint?: string) => <PageHeader title={title} back={{ to: HOME }} hint={hint} />;
  const column = 'flex max-w-[720px] flex-col gap-4';

  if (data?.waiting) {
    return (
      <>
        {header('Dar de baja')}
        <div className={column}>
          <Waiting reviews={data} />
        </div>
      </>
    );
  }
  // Sent from this page: the class is no longer in the schedule, or it stayed.
  const sent = data?.drop && ['done', 'reconciled'].includes(data.drop.state) && data.drop.items.some((item) => item.classNbr === classNbr) ? data.drop : null;
  const gone = !data?.droppable.some((course) => course.classNbr === classNbr);
  if (sent && data && (gone || !sent.seen)) {
    return (
      <>
        {header(`Dar de baja ${sent.items[0].title}`)}
        <div className={column}>
          <DropAnswer review={sent} />
        </div>
      </>
    );
  }
  if (!facts.data || !data) {
    return (
      <>
        {header('Dar de baja')}
        {facts.isError || reviews.failed ? (
          <div className={column}>
            <EmptyState
              title={facts.isError ? facts.error.message : 'No hay conexión con mikampus'}
              next="No se dio de baja nada."
              action={<SecondaryKey to={HOME}>Volver a Inscripción</SecondaryKey>}
            />
          </div>
        ) : (
          <Skeleton lines={7} label="Cargando la materia" />
        )}
      </>
    );
  }
  return (
    <>
      {header(`Dar de baja ${facts.data.course.title}`, dropHint(facts.data, readWhen(facts.data.deadlines?.readAt, new Date())))}
      <div className="flex flex-col gap-4 min-[1100px]:grid min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[1100px]:items-start min-[1100px]:gap-6">
        <DropCard facts={facts.data} classNbr={classNbr} />
        <div className="flex flex-col gap-4">
          <BeforeCard facts={facts.data} enrollUrl={data.links.enroll} />
          <RecordCard facts={facts.data} onRead={() => void facts.refetch()} />
        </div>
      </div>
    </>
  );
}
