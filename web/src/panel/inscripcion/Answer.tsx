import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { shortDate, time } from '../format.ts';
import { Card } from '../ui/Card.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MainKey, QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { Row, Rows } from '../ui/Row.tsx';
import { keepHour, laterLine, listEs, meetingsLine, readWhen, seatsLine, sentence, weekSummary } from './copy.ts';
import { Line, Lines, SectionHeading } from './Parts.tsx';
import { answerWord, courses, credits, enrolledTitle, finishSteps, mainItems, outLine, partialTitle, preparedLine, waitingWords, waitlistTitle } from './reviewCopy.ts';
import { ClassRows, KeyRow, StateCard, Sunken } from './ReviewParts.tsx';
import {
  closeByHand,
  discard,
  markSeen,
  readScheduleAgain,
  useRefreshReviews,
  type AlternativeSection,
  type Ask,
  type EnrolledCourse,
  type Review,
  type ReviewItem,
  type Reviews,
} from './reviews.ts';
import { Week, type WeekItem } from './Week.tsx';

// What Inscripción shows once something was sent to MiCampus: still out,
// without an answer, partly in, or all in. Every sentence is what MiCampus
// answered or what the schedule said after; the rest is said as unknown.

const REVIEW = '/inscripcion/revisar';

/** A send that is out or has no answer. Nothing else is offered until it is known. */
export function Waiting({ reviews }: { reviews: Reviews }) {
  const refresh = useRefreshReviews();
  const read = useMutation({ mutationFn: readScheduleAgain, onSettled: (data) => refresh(data) });
  const navigate = useNavigate();
  const waiting = reviews.waiting!;
  const sent = waiting.kind === 'drop' ? reviews.drop : reviews.review;
  const close = useMutation({
    mutationFn: closeByHand,
    onSuccess: (data) => {
      refresh(data);
      navigate('/inscripcion', { replace: true });
    },
    onError: () => refresh(),
  });
  const said = waitingWords({ ...waiting, reading: waiting.reading || read.isPending }, sent);
  const stuck = waiting.state === 'uncertain' && !waiting.reading && !read.isPending;
  return (
    <div className="flex flex-col gap-2.5">
      <StateCard title={said.title} label="Tu envío a MiCampus" live>
        <Sunken icon={waiting.state === 'sending' ? 'leyendo' : 'falla'} lead={said.lead}>
          {said.rest}
        </Sunken>
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">{said.next}</p>
        {stuck && waiting.closable && (
          <p className="text-pv-body m-0 text-[15px] leading-[22px]">
            Lo leí varias veces y no pude. Si ya viste en MiCampus cómo quedó, ciérralo tú: aquí se queda como “no sé” y puedes hacer otra revisión.
          </p>
        )}
        {stuck && (
          <KeyRow>
            <MainKey onClick={() => read.mutate()}>Leer mi horario otra vez</MainKey>
            {waiting.closable && sent && (
              <SecondaryKey onClick={() => close.mutate(sent.id)} disabled={close.isPending}>
                Ya lo revisé en MiCampus
              </SecondaryKey>
            )}
          </KeyRow>
        )}
        {close.isError && (
          <p role="alert" className="m-0 text-sm leading-5 break-words">
            No pude cerrarlo: {close.error.message}
          </p>
        )}
      </StateCard>
      <p className="text-pv-mute m-0 px-1 text-sm leading-5">Nunca se da por hecho lo que MiCampus no confirmó.</p>
    </div>
  );
}

/** One that stopped before the click, when the student was not there to read it. */
export function Stopped({ review }: { review: Review }) {
  const refresh = useRefreshReviews();
  const seen = useMutation({ mutationFn: () => markSeen(review.id), onSuccess: refresh });
  return (
    <Card title={review.kind === 'drop' ? 'No se dio de baja nada' : 'No se inscribió nada'}>
      <p className="m-0 text-[15px] leading-[22px] break-words">{review.note}</p>
      <KeyRow>
        <SecondaryKey onClick={() => seen.mutate()} disabled={seen.isPending}>
          Entendido
        </SecondaryKey>
      </KeyRow>
    </Card>
  );
}

/** One the student closed by hand: it says neither yes nor no. */
export function Closed({ review }: { review: Review }) {
  const refresh = useRefreshReviews();
  const seen = useMutation({ mutationFn: () => markSeen(review.id), onSuccess: refresh });
  const names = listEs(mainItems(review.items).map((item) => item.title));
  return (
    <Card title={review.kind === 'drop' ? 'Cerraste una baja sin respuesta' : 'Cerraste un envío sin respuesta'}>
      <p className="m-0 text-[15px] leading-[22px]">
        <strong className="font-semibold">{names}:</strong> no sé cómo quedó, porque no pude leer tu horario. Lo que cuenta es lo que viste en MiCampus.
      </p>
      <KeyRow>
        <SecondaryKey onClick={() => seen.mutate()} disabled={seen.isPending}>
          Entendido
        </SecondaryKey>
      </KeyRow>
    </Card>
  );
}

/** On the waiting list: said apart, because it is not enrolled. */
export function Waitlisted({ list }: { list: Reviews['waitlisted'] }) {
  const one = list.length === 1;
  return (
    <StateCard title={waitlistTitle(list)} label="Lista de espera" live>
      <Sunken icon="espera" lead={one ? `${list[0].section ? `La sección ${list[0].section} todavía` : 'Todavía'} no está inscrita.` : 'Todavía no están inscritas.'}>
        {one ? 'No suma en tus créditos. Si entra, aquí sale como inscrita cuando lea tu horario.' : 'No suman en tus créditos. La que entre sale aquí como inscrita cuando lea tu horario.'}
      </Sunken>
      {!one && (
        <Lines label="En lista de espera">
          {list.map((course) => (
            <Line key={course.code} icon="espera" lead={course.title}>
              {course.section ? `sección ${course.section}` : 'sección sin número'}
            </Line>
          ))}
        </Lines>
      )}
    </StateCard>
  );
}

/** What an agent left: the student opens their own review of it, or discards it. */
export function Prepared({ agents }: { agents: Reviews['agents'] }) {
  const refresh = useRefreshReviews();
  const drop = useMutation({ mutationFn: discard, onSuccess: refresh });
  return (
    <>
      {agents.map((item) => {
        const classNbr = item.courses[0]?.classNbr;
        return (
          <Card key={item.id} title="Un agente te dejó esto preparado" meta={keepHour(time(item.at))}>
            <p className="m-0 text-[15px] leading-[22px]">
              <strong className="font-semibold">{preparedLine(item)}</strong> No se envió nada: ves la lista exacta y decides tú.
            </p>
            <KeyRow>
              <SecondaryKey to={item.kind === 'enroll' ? REVIEW : classNbr ? `/inscripcion/baja/${classNbr}` : '/inscripcion/mas'}>Revisar</SecondaryKey>
              <QuietButton onClick={() => drop.mutate(item.id)} disabled={drop.isPending}>
                Descartar
              </QuietButton>
            </KeyRow>
          </Card>
        );
      })}
    </>
  );
}

const enrolledItems = (list: readonly EnrolledCourse[]): WeekItem[] =>
  list.map((course) => ({ id: course.code, title: course.title, meetings: course.sections.flatMap((section) => section.meetings) }));

function OtherSections({ sections, title, onReview }: { sections: readonly AlternativeSection[]; title: string; onReview: (sectionId: number) => void }) {
  return (
    <ul aria-label={`Otras secciones de ${title}`} className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
      {sections.map((section) => {
        const seats = seatsLine(section.seats);
        const fits = section.full !== true && section.clashWith.length === 0;
        return (
          <li key={section.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
            <span className="min-w-0">
              <span className="block text-base leading-[22px] font-semibold">Sección {section.section ?? 'sin número'}</span>
              <span className="text-pv-body block text-sm leading-5">{keepHour(meetingsLine(section.meetings))}</span>
              <span className="text-pv-body block text-sm leading-5">
                {section.clashWith.length ? `Choca con ${listEs(section.clashWith)}. ` : ''}
                {[seats.figure, seats.rest.split(';')[0]].filter(Boolean).join(' ')}
              </span>
            </span>
            {fits && <SecondaryKey onClick={() => onReview(section.id)}>Revisar la {section.section}</SecondaryKey>}
          </li>
        );
      })}
    </ul>
  );
}

function OutCourse({ item, reviews, main }: { item: ReviewItem; reviews: Reviews; main: boolean }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { best, sections } = reviews.alternatives[item.code] ?? { best: null, sections: [] };
  const own = reviews.review!.items.filter((other) => other.code === item.code);
  const full = own.some((other) => other.full);
  const review = (sectionId: number) => {
    const ask: Ask = { mode: 'swap', code: item.code, sectionId };
    navigate(REVIEW, { state: { ask } });
  };
  const Key = main ? MainKey : SecondaryKey;
  const now = new Date();
  const seats = best ? seatsLine(best.seats) : null;
  const seatsRead = best?.seats.latest ? readWhen(best.seats.latest.at, now) : null;
  const later = best ? laterLine(enrolledItems(reviews.enrolled.courses), best.meetings, item.meetings)?.replace(' sales ', ' saldrías ') : null;
  return (
    <>
      <p className="m-0 text-[15px] leading-[22px]">
        {main ? '' : `${item.title}. `}
        {outLine(item, reviews.review!.finishedAt, full)}
        {main && reviews.enrolled.courses.length > 0 && (reviews.waitlisted.length ? ' Lo que entró no hay que repetirlo.' : ' Lo demás ya está inscrito y no hay que repetirlo.')}
      </p>
      {best ? (
        <div className="bg-pv-bg flex flex-col gap-2 rounded-[var(--pv-r-visor)] px-3.5 py-3">
          <h3 className="m-0 text-[15px] leading-[22px] font-semibold">
            {item.title} también cabe en la sección {best.section}
          </h3>
          <Lines>
            <Line icon="hoy">{keepHour(sentence(`${meetingsLine(best.meetings).replace(/^./, (c) => c.toUpperCase())}, sin choque`))}</Line>
            {seats && (
              <Line icon="ok">{keepHour(sentence(`${[seats.figure, seats.rest.split(';')[0]].filter(Boolean).join(' ')}${seatsRead ? `, leído ${seatsRead}` : ''}`))}</Line>
            )}
            {later && <Line icon="curso">{keepHour(later)}</Line>}
            {best.practiceNeeded && <Line icon="aviso">Lleva práctica: MiCampus escoge una y la ves en la revisión.</Line>}
          </Lines>
        </div>
      ) : (
        full && <p className="text-pv-body m-0 text-[15px] leading-[22px]">No hay otra sección con cupo que te quepa.</p>
      )}
      <KeyRow>
        {best ? <Key onClick={() => review(best.id)}>Revisar e inscribir la {best.section}</Key> : !full && <Key to={REVIEW}>Revisar otra vez</Key>}
        {sections.length > 0 && (
          <QuietButton onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Esconder las secciones' : 'Ver otras secciones'}
          </QuietButton>
        )}
      </KeyRow>
      {open && <OtherSections sections={sections} title={item.title} onReview={review} />}
    </>
  );
}

/** Some entered and some did not. */
export function Partial({ reviews, out }: { reviews: Reviews; out: readonly ReviewItem[] }) {
  const refresh = useRefreshReviews();
  const review = reviews.review!;
  const seen = useMutation({ mutationFn: () => markSeen(review.id), onSuccess: refresh });
  const n = reviews.enrolled.courses.length;
  return (
    <StateCard title={partialTitle(review)} label="Lo que entró" live>
      {out.map((item, index) => (
        <OutCourse key={item.code} item={item} reviews={reviews} main={index === 0} />
      ))}
      {n > 0 && (
        <button
          type="button"
          onClick={() => seen.mutate()}
          disabled={seen.isPending}
          className="text-pv-ink inline-flex min-h-11 items-center self-start text-[15px] font-semibold underline underline-offset-4"
        >
          Seguir con {courses(n)}, {credits(reviews.enrolled.credits)}
        </button>
      )}
    </StateCard>
  );
}

/** Class by class, and the exact words of MiCampus one tap away. */
export function Answers({ review }: { review: Review }) {
  const checked = review.checkedAt ? `Leído otra vez a las ${time(review.checkedAt)}, después de enviar` : 'Lo que contestó al enviar. Todavía no he vuelto a leer tu horario.';
  const order = [...review.items].sort((a, b) => Number(a.outcome === 'out') - Number(b.outcome === 'out'));
  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading title="Lo que contestó MiCampus" hint={keepHour(checked)} />
      <Card>
        <ClassRows
          label="Lo que contestó MiCampus"
          rows={order.map((item) => ({
            key: item.classNbr,
            glyph: item.outcome === 'in' ? 'ok' : item.outcome === 'waitlisted' ? 'espera' : 'falla',
            title: item.title,
            section: item.section,
            practice: item.practice,
            meetings: item.meetings,
            trailing: answerWord(item),
          }))}
        />
        <details>
          <summary className="text-pv-ink inline-flex min-h-11 cursor-pointer items-center text-[15px] font-semibold underline underline-offset-4">
            Ver sus palabras exactas
          </summary>
          <dl className="m-0 flex flex-col gap-2 pt-1 text-sm leading-5">
            {order.map((item) => (
              <div key={item.classNbr}>
                <dt className="font-semibold">{item.title}</dt>
                <dd className="text-pv-body m-0 break-words">{item.message ?? 'No contestó por esta clase.'}</dd>
              </div>
            ))}
          </dl>
        </details>
      </Card>
    </div>
  );
}

export function AnswerWeek({ reviews, out }: { reviews: Reviews; out: readonly ReviewItem[] }) {
  const live = enrolledItems(reviews.enrolled.courses);
  const was: WeekItem[] = out.map((item) => ({ id: `was-${item.classNbr}`, title: item.title, meetings: item.meetings, kind: 'was' }));
  if (!live.length && !was.length) return null;
  return (
    <Card title="Tu semana">
      <Week items={[...live, ...was]} />
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">
        {was.length
          ? `Lo punteado es donde ${was.length === 1 ? 'iba' : 'iban'} ${listEs(out.map((item) => `${item.title}${item.section ? `, sección ${item.section}` : ''}`))}.`
          : keepHour(weekSummary(live) ?? '')}
      </p>
    </Card>
  );
}

/** All in: what is left, which is not here but in MiCampus. */
export function Enrolled({ reviews, now }: { reviews: Reviews; now: Date }) {
  const { enrolled, finish, review } = reviews;
  const n = enrolled.courses.length;
  // One closed by hand confirmed nothing: then it is the reading of the schedule.
  const answered = review && ['done', 'reconciled'].includes(review.state) ? review : null;
  const confirmed = readWhen(answered?.checkedAt ?? answered?.finishedAt ?? enrolled.readAt, now);
  const start = finish.classesStart ? ` Las clases empiezan el ${shortDate(finish.classesStart)}.` : '';
  return (
    <StateCard
      label="Tu inscripción"
      title={
        <span className="flex items-center gap-3">
          <span className="bg-pv-ink text-pv-sf grid size-11 shrink-0 place-items-center rounded-full">
            <Icon name="hecho" className="size-6" />
          </span>
          {enrolledTitle(n)}
        </span>
      }
    >
      <p className="m-0 text-[15px] leading-[22px]">
        {keepHour(sentence(`${credits(enrolled.credits).replace(/^c/, 'C')}${confirmed ? `, confirmado por MiCampus ${confirmed}` : ''}`))}
        {start}
      </p>
      <div className="flex flex-col gap-1">
        <h3 className="text-pv-body m-0 text-sm leading-5 font-semibold">Inscrita no es terminada. Falta para que quede en firme:</h3>
        <ol className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
          {finishSteps(finish, now).map((step, index) => (
            <li key={step.title} className="flex items-start justify-between gap-3 py-2.5">
              <span>
                <span className="block text-base leading-[22px] font-semibold">
                  {index + 1}. {step.title}
                </span>
                <span className="text-pv-body block text-sm leading-5">{step.when}</span>
              </span>
              {step.amount && <span className="font-mono text-base leading-[22px]">{step.amount}</span>}
            </li>
          ))}
        </ol>
      </div>
      <KeyRow>
        <MainKey href={reviews.links.pay}>Formalizar y pagar en MiCampus</MainKey>
      </KeyRow>
      <p className="text-pv-mute m-0 text-sm leading-5">Se abre MiCampus. mikampus no paga ni firma por ti; cuando vuelvas, lo leo otra vez.</p>
    </StateCard>
  );
}

export function EnrolledList({ reviews }: { reviews: Reviews }) {
  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading title={`Inscritas en ${reviews.term?.label ?? 'el próximo ciclo'}`} />
      <Card>
        <ClassRows
          label="Tus materias inscritas"
          rows={reviews.enrolled.courses.flatMap((course) =>
            course.sections.map((section, index) => ({
              key: section.classNbr,
              glyph: 'ok' as const,
              title: course.title,
              section: section.section,
              practice: section.practice,
              meetings: section.meetings,
              // Once for the course, beside its first class that is not a practice.
              trailing: index === course.sections.findIndex((own) => !own.practice) ? credits(course.credits) : null,
            }))
          )}
        />
      </Card>
    </div>
  );
}

/** Dropping is apart and serious: a quiet link that opens the list, each one with its own page. */
export function DropList({ list, open: startsOpen = false }: { list: Reviews['droppable']; open?: boolean }) {
  const [open, setOpen] = useState(startsOpen);
  if (!list.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <SectionHeading title="Soltar una materia" hint="Es aparte y es serio: el cupo se pierde y puede quedar en tu récord." />
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-pv-ink inline-flex min-h-11 items-center gap-1.5 self-start px-1 text-[15px] font-semibold underline underline-offset-4"
        >
          Dar de baja una materia
          <Icon name="atras" className="size-4 rotate-180" />
        </button>
      ) : (
        <Card className="mt-1.5">
          <Rows label="Dar de baja una materia">
            {list.map((course) => (
              <Row
                key={course.classNbr}
                title={course.title}
                meta={`${course.termLabel ?? 'Sin ciclo'}, ${credits(course.credits)}`}
                to={`/inscripcion/baja/${course.classNbr}`}
                trailing={<Icon name="atras" className="size-5 rotate-180" />}
              />
            ))}
          </Rows>
        </Card>
      )}
    </div>
  );
}
