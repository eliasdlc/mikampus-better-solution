import type { ReactNode } from 'react';
import { shortDate } from '../format.ts';
import { External } from '../dinero/External.tsx';
import { MainKey, SecondaryKey } from '../ui/Keys.tsx';
import { Tag } from '../ui/Tag.tsx';
import type { DoneItem, PendingItem } from './api.ts';
import { MICAMPUS_STUDENT_CENTER, blocksWords, closesWords, courseList, daysFigure, doneWords, holdPathId } from './rules.ts';

// The cards of Trámites (mocks `tramites` and `tramites-retencion`). Only the
// first pending one wears the orange key; every card says what MiCampus says and
// what mikampus does not know, and the text read from MiCampus is rendered as text.

const SURFACE = 'bg-pv-sf flex min-w-0 flex-col gap-3.5 rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5';

/** One labelled line of a pending item: what for, how long, where. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[8.5rem_minmax(0,1fr)] [&+&]:shadow-[0_-1px_0_var(--pv-ln)]">
      <dt className="text-pv-mute text-sm leading-5">{label}</dt>
      <dd className="text-pv-ink m-0 text-[15px] leading-[22px]">{children}</dd>
    </div>
  );
}

function Head({ title, figure, date, children }: { title: string; figure?: string | null; date?: string | null; children?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="font-display m-0 text-xl leading-6 text-balance lg:text-[22px] lg:leading-7">{title}</h2>
        {children}
      </div>
      {figure && (
        <div className="shrink-0 text-right">
          <p className="m-0 font-mono text-[22px] leading-7 font-semibold lg:text-[28px] lg:leading-8">{figure}</p>
          {date && <p className="text-pv-body m-0 text-[13px] leading-[18px]">{date}</p>}
        </div>
      )}
    </div>
  );
}

/** The key of an item: the first pending one is the orange key of the page. */
function ItemKey({ first, href, children }: { first: boolean; href: string; children: ReactNode }) {
  const Key = first ? MainKey : SecondaryKey;
  return (
    <Key href={href} className="self-start">
      <External />
      {children}
    </Key>
  );
}

export function EvaluationCard({ item, first }: { item: Extract<PendingItem, { kind: 'evaluation' }>; first: boolean }) {
  const names = item.courses.map((c) => c.course);
  const opens = item.opensOn ? `Abre el ${shortDate(item.opensOn)}.` : null;
  return (
    <article className={SURFACE}>
      <Head title="Evaluar a tus profesores" figure={daysFigure(item.daysLeft)} date={item.dueAt ? closesWords(item.dueAt) : null}>
        <p className="text-pv-mute m-0 mt-1 text-sm leading-5">
          {names.length === 1 ? 'Te falta 1: ' : `Te faltan ${names.length}: `}
          {courseList(names)}
        </p>
      </Head>
      <dl className="m-0 flex flex-col">
        <Fact label="Lo que dice MiCampus">
          {item.courses.map((c) => `${c.course}${c.component ? ` (${c.component})` : ''}: ${c.stateText}`).join('. ')}
          {opens ? `. ${opens}` : ''}
        </Fact>
        <Fact label="Si no la llenas">No lo sé: mikampus no lo lee de MiCampus.</Fact>
        <Fact label="Dónde">Se llena en MiCampus. Yo no puedo hacerlo por ti; cuando vuelvas, lo leo y lo marco hecho.</Fact>
      </dl>
      <ItemKey first={first} href={MICAMPUS_STUDENT_CENTER}>
        {names.length === 1 ? `Evaluar ${names[0]} en MiCampus` : 'Evaluar en MiCampus'}
      </ItemKey>
    </article>
  );
}

/** MiCampus wrote a state mikampus does not recognize: it is said as it is, never counted as done. */
export function UnknownEvaluationCard({ item, first }: { item: Extract<PendingItem, { kind: 'evaluation_unknown' }>; first: boolean }) {
  return (
    <article className={SURFACE}>
      <Head title={`Evaluación de ${item.course}`} figure={daysFigure(item.daysLeft)} date={item.dueAt ? closesWords(item.dueAt) : null} />
      <dl className="m-0 flex flex-col">
        <Fact label="Lo que dice MiCampus">«{item.stateText}»</Fact>
        <Fact label="Lo que no sé">No reconozco ese estado, así que no sé si está pendiente o hecha. Míralo en MiCampus.</Fact>
      </dl>
      <ItemKey first={first} href={MICAMPUS_STUDENT_CENTER}>
        Ver en MiCampus
      </ItemKey>
    </article>
  );
}

export function HoldCard({ item, first }: { item: Extract<PendingItem, { kind: 'hold' }>; first: boolean }) {
  const Key = first ? MainKey : SecondaryKey;
  return (
    <article className={SURFACE}>
      <Head title={item.title}>
        {item.blocksEnrollment === true && (
          <p className="m-0 mt-2">
            <Tag tone="ink" icon="aviso">
              frena tu inscripción
            </Tag>
          </p>
        )}
      </Head>
      <dl className="m-0 flex flex-col">
        <Fact label="Lo que dice MiCampus">{item.description ?? 'Solo el título: MiCampus no da más detalle de esta retención.'}</Fact>
        <Fact label="Inscripción">{blocksWords(item.blocksEnrollment)}</Fact>
      </dl>
      <Key to={`/tramites/retencion/${holdPathId(item)}`} className="self-start">
        Ver la retención
      </Key>
    </article>
  );
}

/** Done, folded: what was marked done, and when mikampus first saw it done if it did. */
export function DoneFold({ done }: { done: DoneItem[] }) {
  if (done.length === 0) return null;
  const count = done.reduce((sum, item) => sum + item.courses.length, 0);
  return (
    <details className="bg-pv-sf group rounded-[var(--pv-r-card)] shadow-[inset_0_0_0_1px_var(--pv-cardln)]">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 px-4 py-3 text-base font-semibold lg:px-5 [&::-webkit-details-marker]:hidden">
        Hechos <span className="text-pv-mute text-sm font-normal">{count}</span>
        <span aria-hidden className="text-pv-mute ml-auto transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <ul className="m-0 flex list-none flex-col px-4 pb-3 lg:px-5 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
        {done.map((item) => (
          <li key={item.id} className="py-2.5">
            <p className="m-0 text-base leading-[22px] font-semibold">Evaluación profesoral</p>
            <p className="text-pv-body m-0 text-sm leading-5">{courseList(item.courses)}</p>
            <p className="text-pv-mute m-0 text-sm leading-5">{doneWords(item.doneAt)}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
