import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { EnrollmentPhase } from '../../../../src/shared/panel/enrollment.ts';
import { moneyFromCents, relativeThenExact } from '../format.ts';
import { Card } from '../ui/Card.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { Tag } from '../ui/Tag.tsx';
import type { Enrollment, ProposalCourse, Section } from './api.ts';
import { keepHour, listEs, meetingsLine, readWhen, seatsLine, sentence, whyLine } from './copy.ts';

// The pieces of the Inscripción pages that are not in ui/: the three phases,
// a line with a glyph, what can stop you, the cost and the list of courses.

const STEPS: { label: string; of: EnrollmentPhase[] }[] = [
  { label: 'Preparar', of: ['far', 'published'] },
  { label: 'Inscribir', of: ['open', 'closed'] },
  { label: 'Formalizar y pagar', of: ['enrolled'] },
];

/** Preparar, Inscribir, Formalizar y pagar: done, current, ahead. */
export function Steps({ phase }: { phase: EnrollmentPhase }) {
  const current = STEPS.findIndex((step) => step.of.includes(phase));
  return (
    <span className="flex flex-wrap items-center gap-x-5 gap-y-1">
      {STEPS.map((step, index) => {
        const state = index < current ? 'hecho' : index === current ? 'ahora' : 'después';
        const icon: IconName = index < current ? 'ok' : index === current ? 'curso' : 'pend';
        return (
          <span key={step.label} className={`inline-flex items-center gap-1.5 ${index === current ? 'text-pv-ink font-semibold' : ''}`}>
            <Icon name={icon} className="size-4" />
            {step.label}
            <span className="sr-only">({state})</span>
          </span>
        );
      })}
    </span>
  );
}

/** A line with a glyph: bold lead, then the rest. */
export function Line({ icon, lead, children }: { icon: IconName; lead?: ReactNode; children?: ReactNode }) {
  return (
    <li className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-2.5 text-[15px] leading-[22px]">
      <Icon name={icon} className="text-pv-body mt-px size-5" />
      <span>
        {lead && <strong className="font-semibold">{lead}</strong>} {children}
      </span>
    </li>
  );
}

export function Lines({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col gap-2 p-0">
      {children}
    </ul>
  );
}

/** Holds, debt and courses to pass, each said as known or unknown. */
export function BlockerLines({ data, now, compact = false }: { data: Enrollment; now: Date; compact?: boolean }) {
  const { holds, debt, toPass } = data.blockers;
  const holdsRead = holds.known ? readWhen(holds.readAt, now) : null;
  const nothing = holds.known && holds.items.length === 0 && debt.known && debt.overdue.length === 0 && toPass.length === 0;
  if (compact && nothing) {
    return (
      <Lines label="Lo que puede frenarte">
        <Line icon="ok" lead="Nada te frena.">
          Sin retenciones y sin deuda vencida.
        </Line>
      </Lines>
    );
  }
  return (
    <Lines label="Lo que puede frenarte">
      {!holds.known ? (
        <Line icon="espera" lead="Retenciones: sin leer todavía.">
          Cuando lea tu centro del estudiante, sale aquí.
        </Line>
      ) : holds.items.length === 0 ? (
        <Line icon="ok" lead="Retenciones: ninguna.">
          {holdsRead ? keepHour(sentence(`Leído ${holdsRead}`)) : null}
        </Line>
      ) : (
        holds.items.map((hold) => (
          <Line key={hold.title} icon="candado" lead={`${hold.title}.`}>
            {hold.says ?? 'MiCampus no explica qué pide.'}
          </Line>
        ))
      )}
      {!debt.known ? (
        <Line icon="pago" lead="Deuda: sin lectura de tu cuenta.">
          No sé si debes algo vencido.
        </Line>
      ) : debt.overdue.length > 0 ? (
        debt.overdue.map((row) => (
          <Line key={row.label + row.dueOn} icon="pago" lead={`${row.label} venció ${relativeThenExact(row.dueOn, now)}.`}>
            Una deuda vencida puede ponerte una retención.
          </Line>
        ))
      ) : debt.next && !compact ? (
        <Line icon="pago" lead={`${debt.next.label} vence ${relativeThenExact(debt.next.dueOn, now)}.`}>
          Una deuda vencida puede ponerte una retención.
        </Line>
      ) : !compact ? (
        <Line icon="ok" lead="Deuda: nada vencido." />
      ) : null}
      {toPass.length > 0 && (
        <Line icon="notas" lead={listEs(toPass.map((ask) => ask.title))}>
          {toPass.length === 1 ? 'tiene que quedar aprobada.' : 'tienen que quedar aprobadas.'}
        </Line>
      )}
    </Lines>
  );
}

/** "Lo que costaría": always "estimado", and the missing piece named when there is none. */
// An estimate in whole pesos: cents would be a precision it does not have.
const pesos = (cents: number, currency: string) => moneyFromCents(Math.round(cents / 100) * 100, currency);

export function CostCard({ data }: { data: Enrollment }) {
  const estimate = data.estimate;
  return (
    <Card
      title="Lo que costaría"
      meta={
        <Tag>
          <span className="font-mono">estimado</span>
        </Tag>
      }
    >
      {estimate.available ? (
        <>
          <div className="flex flex-col gap-0.5">
            <p className="m-0 flex items-baseline gap-2 font-mono text-[30px] leading-[34px] font-semibold">
              <span className="text-base leading-5">RD$</span>
              {pesos(estimate.total, estimate.currency).replace(/^RD\$ /, '')}
            </p>
            {estimate.installments && (
              <p className="text-pv-body m-0 text-sm leading-5">
                en {estimate.installments.count} cuotas de unos {pesos(estimate.installments.amount, estimate.currency)}
              </p>
            )}
          </div>
          <p className="m-0 flex items-baseline justify-between gap-3 py-2 text-[15px] leading-[22px] shadow-[0_-1px_0_var(--pv-ln)]">
            <span>
              {estimate.credits} créditos × {pesos(estimate.pricePerCredit, estimate.currency)}
            </span>
            <span className="font-mono">{pesos(estimate.total, estimate.currency)}</span>
          </p>
          <p className="text-pv-mute m-0 text-sm leading-5">
            Con el precio de {estimate.basis.term}. La universidad puede cambiarlo.
          </p>
        </>
      ) : (
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">
          Todavía no puedo estimarlo: me falta {listEs(estimate.missing)}.
        </p>
      )}
    </Card>
  );
}

function practiceSeats(section: Section): string {
  const { figure, rest } = seatsLine(section.seats);
  return figure ? `${figure} ${rest}` : rest;
}

/** One course of the plan: hours and section, practice, why, seats today and yesterday, change section. */
export function CourseItem({ course, phase, saved, showWhy = true }: { course: ProposalCourse; phase: EnrollmentPhase; saved: boolean; showWhy?: boolean }) {
  // Enrolled is no longer a plan: its section is not changed here.
  const choosing = phase !== 'enrolled' && course.courseId != null && course.sections.length > 0;
  const seats = course.section && phase !== 'enrolled' ? seatsLine(course.section.seats) : null;
  const open = course.section?.seats.latest?.open ?? null;
  const few = phase === 'open' && open !== null && open > 0 && open <= 3;
  return (
    <li className="flex flex-col gap-1 py-3.5 first:pt-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="m-0 text-[17px] leading-[22px] font-semibold">{course.title}</h3>
        <span className="text-pv-body shrink-0 text-sm leading-5">{course.credits == null ? 'créditos sin dato' : `${course.credits} créditos`}</span>
      </div>
      {course.section && (
        <p className="m-0 text-[15px] leading-[22px]">
          {keepHour(meetingsLine(course.section.meetings))}
          {course.section.section && <span className="text-pv-mute text-sm">, sección {course.section.section}</span>}
        </p>
      )}
      {course.practice.section && (
        <p className="m-0 text-[15px] leading-[22px]">
          Práctica: {keepHour(meetingsLine(course.practice.section.meetings))}
          <span className="text-pv-mute text-sm">
            , sección {course.practice.section.section ?? 'sin número'}, {practiceSeats(course.practice.section)}
          </span>
        </p>
      )}
      {course.section && course.practice.needed && !course.practice.section && (
        <p className="m-0 text-[15px] leading-[22px]">
          <strong className="font-semibold">Falta elegir la práctica:</strong> sus horas todavía no cuentan en tu semana.{' '}
          {saved ? (
            <Link to="/inscripcion/anterior?etapa=grupos" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
              Elegir la práctica<span className="sr-only"> de {course.title}</span>
            </Link>
          ) : (
            'La eliges cuando guardes el plan.'
          )}
        </p>
      )}
      {showWhy && <p className="text-pv-body m-0 text-[15px] leading-[22px]">{whyLine(course)}</p>}
      {course.replacement && course.section && (
        <p className="m-0 flex items-start gap-2 text-[15px] leading-[22px]">
          <Icon name="aviso" className="mt-px size-5" />
          <span>
            <strong className="font-semibold">La {course.section.section} se llenó.</strong> Te propongo la {course.replacement.section},{' '}
            {keepHour(sentence(meetingsLine(course.replacement.meetings)))} Tu plan sigue igual hasta que digas.
          </span>
        </p>
      )}
      {(seats || choosing) && (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {seats && (
            <span className="text-pv-body text-sm leading-5">
              {few ? (
                <Tag tone="ink">quedan {open}</Tag>
              ) : (
                seats.figure && <strong className="text-pv-ink font-mono text-[15px] font-semibold">{seats.figure}</strong>
              )}{' '}
              {seats.rest}
            </span>
          )}
          {choosing && (
            <Link
              to={`/inscripcion/seccion/${course.courseId}${course.replacement ? `?propuesta=${course.replacement.id}` : ''}`}
              className="text-pv-ink -my-2 ml-auto inline-flex min-h-11 items-center text-[15px] font-semibold underline underline-offset-4"
            >
              {course.replacement ? 'Ver el cambio' : course.section ? 'Cambiar sección' : 'Elegir sección'}
              <span className="sr-only"> de {course.title}</span>
            </Link>
          )}
        </div>
      )}
    </li>
  );
}

export function CourseList({ courses, ...item }: { courses: readonly ProposalCourse[]; phase: EnrollmentPhase; saved: boolean; showWhy?: boolean }) {
  return (
    <Card>
      <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
        {courses.map((course) => (
          <CourseItem key={course.code} course={course} {...item} />
        ))}
      </ul>
    </Card>
  );
}

/** A section heading outside a card: "Por qué estas 5" and its quiet line. */
export function SectionHeading({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="px-1">
      <h2 className="m-0 text-lg leading-6 font-semibold">{title}</h2>
      {hint && <p className="text-pv-mute m-0 text-sm leading-5">{hint}</p>}
    </div>
  );
}
