import { longDate } from '../format.ts';
import { Card, CardLink } from '../ui/Card.tsx';
import { MainKey, QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { FirstTime, OfflineState } from '../ui/States.tsx';
import { Visor } from '../ui/Visor.tsx';
import { Icon } from '../ui/Icon.tsx';
import { atWords } from '../ahora/time.ts';
import { time } from '../format.ts';
import { choicesOf, type Enrollment } from './api.ts';
import { courseMeetings, type EnrollmentPhase } from '../../../../src/shared/panel/enrollment.ts';
import { fastestDrop, keepHour, openTitle, planState, readWhen, sentence, visorOf, weekSummary } from './copy.ts';
import { BlockerLines, CostCard, CourseList, Line, Lines, SectionHeading, Steps } from './Parts.tsx';
import { Answers, AnswerWeek, Closed, DropList, Enrolled, EnrolledList, Partial, Prepared, Stopped, Waiting, Waitlisted } from './Answer.tsx';
import { pendingOut } from './reviewCopy.ts';
import { useReviews } from './reviews.ts';
import { useEnrollment, useSavePlan } from './useEnrollment.ts';
import { Week } from './Week.tsx';

// Inscripción (`/inscripcion`): "¿cuándo me toca y qué tomo?". It opens with a
// proposal ready to accept or change, never with an empty search. Far from the
// appointment it proposes courses; with the offer out it proposes sections
// without clashes and draws the week. One key saves the plan in mikampus and
// says that it enrolls nothing. Nothing on this page writes to MiCampus: that is
// the review (Review.tsx). Once something was sent, the page is what MiCampus
// answered (Answer.tsx).

const MORE = '/inscripcion/mas';

function countLine(data: Enrollment): string {
  const n = data.proposal.courses.length;
  const credits = data.proposal.credits;
  const courses = `${n} ${n === 1 ? 'materia' : 'materias'}`;
  const base = credits == null ? courses : `${courses}, ${credits} créditos`;
  if (!data.offer.published || data.phase === 'enrolled') return base;
  return `${base}, ${planState(data.proposal.courses, data.proposal.clashes.length)}`;
}

function heroTitle(data: Enrollment): string {
  const line = countLine(data);
  if (data.phase === 'enrolled') return `Inscrita: ${line}`;
  if (data.phase === 'open') return openTitle(data.proposal.courses);
  if (data.phase === 'closed') return `La inscripción de ${data.term?.label ?? 'este ciclo'} cerró`;
  if (!data.proposal.saved) return `Tu propuesta: ${line}`;
  return data.offer.published ? `Plan aceptado: ${line}` : `Plan guardado: ${line}`;
}

function Hero({ data, now }: { data: Enrollment; now: Date }) {
  const save = useSavePlan();
  const visor = visorOf(data.phase, data.appointment, data.term?.label ?? null);
  const { phase, proposal } = data;
  const keyRow = 'flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center [&>*]:w-full sm:[&>*]:w-auto';
  const drop = phase === 'published' || phase === 'open' ? fastestDrop(proposal.courses) : null;
  const appointmentDay = data.appointment ? longDate(data.appointment.startsAt).split(' ')[0] : null;
  const confirmDay = appointmentDay ? `el ${appointmentDay}` : 'el día de tu cita';

  return (
    <section aria-label="Tu inscripción" className="bg-pv-sf flex flex-col gap-4 rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5">
      <Visor figure={visor.figure} caption={visor.caption} label={phase === 'far' || phase === 'published' ? 'Días para tu cita' : 'Estado de la inscripción'} />
      <h2 className="font-display m-0 text-[22px] leading-[27px] text-balance lg:text-[26px] lg:leading-[30px]">{heroTitle(data)}</h2>

      {phase === 'far' && (
        <p className="text-pv-body m-0 text-base leading-6">
          {proposal.saved
            ? 'Lo guardé en mikampus. MiCampus sigue igual: esto vive aquí. Cuando salgan los horarios, te armo la semana.'
            : 'Hoy no hay nada que inscribir. Guarda el plan y, cuando MiCampus publique los horarios, te armo la semana.'}
        </p>
      )}
      {(phase === 'published' || phase === 'open') && (
        <Lines>
          {phase === 'published' && <BlockerLines data={data} now={now} compact />}
          {drop && (
            <Line icon="aviso" lead={phase === 'open' ? `${drop.title}, quedan ${drop.latest} cupos.` : `${drop.title} baja rápido:`}>
              {phase === 'open' ? '' : `${drop.previous} cupos ayer, ${drop.latest} hoy. `}
              {drop.alternative ? `Si se llena, la ${drop.alternative} también te cabe.` : 'No hay otra sección que te quepa.'}
            </Line>
          )}
        </Lines>
      )}
      {phase === 'closed' && (
        <p className="text-pv-body m-0 text-base leading-6">
          Tu plan sigue guardado. Si todavía tienes que inscribir algo, llévalo a Secretaría en la hoja.
        </p>
      )}
      {phase === 'enrolled' && (
        <p className="text-pv-body m-0 text-base leading-6">Inscrita no es terminada: formalizar y pagar se hacen en MiCampus.</p>
      )}

      <div className={keyRow}>
        {phase === 'far' && !proposal.saved && (
          <MainKey onClick={() => save.mutate(choicesOf(proposal.courses))} disabled={save.isPending}>
            Guardar este plan
          </MainKey>
        )}
        {phase === 'published' && !proposal.saved && (
          <MainKey onClick={() => save.mutate(choicesOf(proposal.courses))} disabled={save.isPending}>
            Aceptar esta propuesta
          </MainKey>
        )}
        {phase === 'open' && <MainKey to="/inscripcion/revisar">Revisar e inscribir {proposal.courses.length}</MainKey>}
        {phase === 'closed' && <MainKey to="/inscripcion/hoja">Imprimir la hoja para Secretaría</MainKey>}
        {phase === 'enrolled' && <MainKey href={data.links.pay}>Pagar en MiCampus</MainKey>}
        {phase !== 'enrolled' &&
          (proposal.saved && phase !== 'open' ? (
            <SecondaryKey to="/inscripcion/materias" icon="editar">Cambiar materias</SecondaryKey>
          ) : (
            <QuietButton to="/inscripcion/materias">{phase === 'open' ? 'Cambiar algo' : 'Cambiar materias'}</QuietButton>
          ))}
      </div>
      {save.isError && (
        <p role="alert" className="m-0 text-[15px] leading-[22px] font-semibold">
          No pude guardarlo: {(save.error as Error).message}
        </p>
      )}
      {phase === 'published' && !proposal.saved && (
        <p className="text-pv-mute m-0 text-sm leading-5">Aceptarla la guarda en mikampus. No inscribe nada: eso lo confirmas tú {confirmDay}.</p>
      )}
      {phase === 'far' && !proposal.saved && (
        <p className="text-pv-mute m-0 text-sm leading-5">Guardarlo no inscribe nada en MiCampus.</p>
      )}
      {phase === 'open' && (
        <p className="text-pv-mute m-0 text-sm leading-5">
          Primero ves la lista exacta de lo que cambia en MiCampus. Nada se inscribe sin tu confirmación.
        </p>
      )}
    </section>
  );
}

function WeekCard({ data }: { data: Enrollment }) {
  const items = data.proposal.courses
    .filter((course) => course.section)
    .map((course) => ({ id: course.code, title: course.title, meetings: courseMeetings(course) }));
  if (!items.length) return null;
  return (
    <Card title="Tu semana">
      <Week items={items} />
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">{keepHour(weekSummary(items) ?? '')}</p>
    </Card>
  );
}

const MoreCard = () => (
  <CardLink to={MORE} title="Más opciones" meta={<Icon name="atras" className="size-5 rotate-180" />}>
    <span className="text-pv-body text-sm leading-5">La hoja para Secretaría, las fechas del ciclo, el carrito y dar de baja.</span>
  </CardLink>
);

const GRID =
  'flex flex-col gap-4 min-[1100px]:grid min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[1100px]:items-start min-[1100px]:gap-6';
const COLUMN = 'contents min-[1100px]:flex min-[1100px]:flex-col min-[1100px]:gap-4';

export function EnrollmentHome() {
  const query = useEnrollment();
  const reviews = useReviews();
  const now = new Date();
  const data = query.data;

  const header = <PageHeader title="Inscripción" back={{ to: '/hoy' }} hint={data ? <Steps phase={data.phase} /> : undefined} />;

  if (!data) {
    return (
      <>
        {header}
        {query.loading ? (
          <Skeleton lines={8} label="Cargando tu inscripción" />
        ) : (
          <OfflineState action={<SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>} />
        )}
      </>
    );
  }

  const offline = query.failed ? <OfflineState readAt={query.readAt ? atWords(time(query.readAt)).replace(/\.$/, '') : undefined} /> : null;

  // Something was sent: this page is what MiCampus answered. Waiting goes first,
  // because until it is known nothing else can be sent.
  const sent = reviews.data;
  const out = sent ? pendingOut(sent) : [];
  const enrolledNow = Boolean(sent?.enrolled.courses.length);
  const waitlisted = sent?.waitlisted ?? [];
  const answered = sent && !sent.waiting && (out.length > 0 || enrolledNow || waitlisted.length > 0) ? sent : null;
  const closed = [sent?.review, sent?.drop].filter((review) => review?.state === 'closed' && !review.seen).map((review) => <Closed key={review!.id} review={review!} />);
  const answers = answered?.review && ['done', 'reconciled'].includes(answered.review.state) ? answered.review : null;

  if (!sent?.waiting && !answered && (!data.term || data.proposal.courses.length === 0)) {
    return (
      <>
        {header}
        <div className="flex max-w-[720px] flex-col gap-4">
          {offline}
          {closed}
          <FirstTime
            title={data.term ? 'Todavía no puedo proponerte materias' : 'Todavía no sé cuál es tu próximo ciclo'}
            action={<SecondaryKey to={MORE}>Más opciones</SecondaryKey>}
          >
            {data.term
              ? 'Necesito tu avance de MiCampus: el pénsum y lo que llevas. Cuando la sincronización lo lea, aquí sale tu propuesta.'
              : 'Cuando MiCampus publique el próximo ciclo, aquí sale tu propuesta para él.'}
          </FirstTime>
        </div>
      </>
    );
  }

  if (sent?.waiting || answered) {
    const steps: EnrollmentPhase = answered && enrolledNow && out.length === 0 ? 'enrolled' : 'open';
    return (
      <>
        <PageHeader title="Inscripción" back={{ to: '/hoy' }} hint={<Steps phase={steps} />} />
        <div className={GRID}>
          <div className={COLUMN}>
            <div className="order-1 flex flex-col gap-4">
              {offline}
              {sent?.stopped && <Stopped review={sent.stopped} />}
              {closed}
              {!answered ? <Waiting reviews={sent!} /> : out.length > 0 ? <Partial reviews={answered} out={out} /> : enrolledNow ? <Enrolled reviews={answered} now={now} /> : null}
              {answered && waitlisted.length > 0 && <Waitlisted list={waitlisted} />}
              {answered && <Prepared agents={answered.agents} />}
            </div>
            {answered && (
              <div className="order-3 flex flex-col gap-4">
                {out.length > 0 || !enrolledNow ? answers && <Answers review={answers} /> : <EnrolledList reviews={answered} />}
                {out.length === 0 && <DropList list={answered.droppable} />}
              </div>
            )}
          </div>
          <div className={COLUMN}>
            {answered && (
              <div className="order-2">
                <AnswerWeek reviews={answered} out={out} />
              </div>
            )}
            <div className="order-4 flex flex-col gap-4">
              <MoreCard />
            </div>
          </div>
        </div>
      </>
    );
  }

  const n = data.proposal.courses.length;
  const published = data.offer.published && data.phase !== 'enrolled';
  const seatsRead = readWhen(data.sources.seats, now);
  const conditional = data.blockers.toPass.length;

  // On the phone the cards go in the order of the mock: the plan, then the week
  // (with the offer out), the courses, and the rest. On a wide screen the side
  // column holds the week and the rest.
  return (
    <>
      {header}
      <div className={GRID}>
        <div className={COLUMN}>
          <div className="order-1 flex flex-col gap-4">
            {offline}
            {sent?.stopped && <Stopped review={sent.stopped} />}
            {closed}
            {sent && <Prepared agents={sent.agents} />}
            <Hero data={data} now={now} />
          </div>
          <div className="order-3 flex flex-col gap-2.5">
            {published ? (
              <SectionHeading title={`Tus ${n} materias`} hint={seatsRead ? sentence(`Cupos leídos ${seatsRead}`) : 'Sin lectura de cupos todavía.'} />
            ) : (
              <SectionHeading
                title={data.phase === 'enrolled' ? `Tus ${n} materias` : `Por qué estas ${n}`}
                hint={
                  data.phase === 'enrolled'
                    ? undefined
                    : `Las que tu pénsum pone en ${data.term?.label ??'el próximo ciclo'}.${
                        conditional > 0 ? ` ${conditional === 1 ? 'Una cuenta' : `${conditional === 2 ? 'Dos' : conditional === 3 ? 'Tres' : conditional} cuentan`} con que apruebes lo que llevas.` : ''
                      }`
                }
              />
            )}
            <CourseList courses={data.proposal.courses} phase={data.phase} saved={data.proposal.saved} showWhy={data.phase !== 'open'} />
          </div>
        </div>
        <div className={COLUMN}>
          {published && (
            <div className="order-2">
              <WeekCard data={data} />
            </div>
          )}
          <div className="order-4 flex flex-col gap-4">
            {!published && data.phase !== 'enrolled' && (
              <Card title="Lo que puede frenarte">
                <BlockerLines data={data} now={now} />
              </Card>
            )}
            {!data.offer.published && (
              <Card title="Horarios y cupos">
                <div className="bg-pv-bg flex items-start gap-2.5 rounded-[var(--pv-r-visor)] px-3.5 py-3">
                  <Icon name="espera" className="mt-px size-5" />
                  <p className="m-0 text-sm leading-5">
                    <strong className="font-semibold">MiCampus todavía no publica la oferta de {data.term?.label ??'tu próximo ciclo'}.</strong>{' '}
                    Tampoco dice cuándo sale. Cuando la lea, te propongo secciones.
                  </p>
                </div>
              </Card>
            )}
            {data.phase === 'enrolled' && (
              <Card title="Formalizar y pagar">
                <p className="text-pv-body m-0 text-[15px] leading-[22px]">
                  Se hacen en MiCampus. Yo no puedo hacerlo por ti; cuando vuelvas, lo leo.
                </p>
              </Card>
            )}
            <CostCard data={data} />
            <MoreCard />
          </div>
        </div>
      </div>
    </>
  );
}
