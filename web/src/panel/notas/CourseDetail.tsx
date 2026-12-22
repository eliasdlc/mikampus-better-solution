import { useMemo, type ReactNode } from 'react';
import { parseServerDate } from '../../lib/time.ts';
import { shortDate } from '../format.ts';
import { SecondaryKey } from '../ui/Keys.tsx';
import { Card } from '../ui/Card.tsx';
import { Tag } from '../ui/Tag.tsx';
import { Visor } from '../ui/Visor.tsx';
import type { CourseDetail as Detail, GradedItem, PendingItem } from './api.ts';
import {
  ASKS_FOR_ACTION,
  UNKNOWN_WORD,
  VERDICT_WORD,
  dueLabel,
  exampleFor,
  exampleText,
  percent,
  points,
} from './copy.ts';

const ROW = 'grid min-h-[60px] grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 py-2.5';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-pv-body m-0 text-sm leading-5 font-semibold">{title}</h3>
      <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">{children}</ul>
    </section>
  );
}

// What the professor wrote is data from the PVA: it is shown as text, quoted,
// and never as markup. The word "Comentario" does not guess who wrote it.
function GradedRow({ item }: { item: GradedItem }) {
  return (
    <li className="py-0.5">
      <div className={ROW}>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 text-base leading-[22px] font-semibold">
            {item.name ?? 'Sin nombre'}
            {item.isNew && <Tag tone="ink">nueva</Tag>}
          </span>
          <span className="text-pv-body block text-sm leading-5">{item.gradedAt ? shortDate(item.gradedAt) : 'sin fecha'}</span>
        </span>
        <span className="self-center font-mono text-[15px] leading-5">
          {points(item.earned)} de {points(item.max)}
        </span>
      </div>
      {item.feedback && (
        <p className="bg-pv-sf2 text-pv-body m-0 mb-2.5 rounded-[var(--pv-r-block)] px-3 py-2 text-sm leading-5">
          Comentario: “{item.feedback}”
        </p>
      )}
    </li>
  );
}

function PendingRow({ item, now }: { item: PendingItem; now: Date }) {
  return (
    <li>
      <div className={ROW}>
        <span className="min-w-0">
          <span className="block text-base leading-[22px] font-semibold">{item.name ?? 'Sin nombre'}</span>
          <span className="text-pv-body block text-sm leading-5">{dueLabel(item.dueAt, now)}</span>
        </span>
        <span className="text-pv-body self-center font-mono text-[15px] leading-5">{points(item.max)} pts</span>
      </div>
    </li>
  );
}

// Due dates ascending, the ones without a date last; the gradebook order breaks ties.
function byDue(items: readonly PendingItem[]): PendingItem[] {
  const at = (item: PendingItem) => (item.dueAt ? parseServerDate(item.dueAt).getTime() : Infinity);
  return [...items].sort((a, b) => at(a) - at(b));
}

/**
 * A course's account: the verdict ("¿Voy a pasar?") with the one figure that
 * matters, an example of how to get there, what was graded with its feedback
 * and what is left. The same body sits beside the list on a wide screen and
 * fills the page of the course on the phone.
 */
export function CourseDetail({ detail, now, embedded = false }: { detail: Detail; now: Date; embedded?: boolean }) {
  const { standing } = detail;
  const example = useMemo(() => exampleFor(standing, detail.graded, detail.pending), [standing, detail.graded, detail.pending]);
  const pending = useMemo(() => byDue(detail.pending), [detail.pending]);
  const known = standing.verdict !== 'no_se_sabe' || standing.reason === 'nada_evaluado';
  const reachable = standing.verdict !== 'ya_no_alcanza' && standing.needed !== null && standing.neededPct !== null;
  const verdict = (
    <Tag tone={ASKS_FOR_ACTION.has(standing.verdict) ? 'ink' : 'quiet'}>{VERDICT_WORD[standing.verdict]}</Tag>
  );

  const answer = () => {
    if (!known && standing.reason) return <p className="text-pv-body m-0 text-[15px] leading-[22px]">{UNKNOWN_WORD[standing.reason]}</p>;
    if (standing.verdict === 'ya_no_alcanza') {
      return (
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">
          Para llegar a {points(standing.passMark)} necesitarías {points(standing.needed ?? 0)} y solo quedan {points(standing.remaining)}. Con todo lo que
          falta llegarías a {points(standing.earned + standing.remaining)} de {points(standing.total ?? 0)}.
        </p>
      );
    }
    if (!reachable) return null;
    if ((standing.needed ?? 0) <= 0) {
      return <p className="m-0 text-[15px] leading-[22px]">Ya tienes los {points(standing.passMark)} que se piden: lo que falta suma.</p>;
    }
    return (
      <Visor
        label="Lo que necesitas"
        figure={`${points(standing.needed ?? 0)} de ${points(standing.remaining)}`}
        caption={
          <>
            es lo que necesitas en lo que falta para llegar a {points(standing.passMark)}: un {percent(standing.neededPct ?? 0)}.
            {standing.averagePct !== null && <> Hasta ahora llevas {percent(standing.averagePct)}.</>}
          </>
        }
      />
    );
  };

  const body = (
    <>
      {answer()}
      {example && <p className="m-0 text-[15px] leading-[22px]">{exampleText(example)}</p>}
      {detail.graded.length > 0 && (
        <Section title={`Evaluado, ${points(standing.graded)} puntos`}>
          {detail.graded.map((item) => (
            <GradedRow key={item.id} item={item} />
          ))}
        </Section>
      )}
      {pending.length > 0 && (
        <Section title={`Falta evaluar, ${points(standing.remaining)} puntos`}>
          {pending.map((item) => (
            <PendingRow key={item.id} item={item} now={now} />
          ))}
        </Section>
      )}
      {detail.graded.length === 0 && detail.pending.length === 0 && (
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">La PVA no muestra evaluaciones en esta materia todavía.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {detail.reportUrl && <SecondaryKey href={detail.reportUrl}>Ver el informe en la PVA</SecondaryKey>}
        {!embedded && <SecondaryKey to={`/notas/${detail.courseId}/aula`}>Archivos y foros</SecondaryKey>}
      </div>
    </>
  );

  return embedded ? (
    <Card title={detail.name} meta={verdict}>
      {body}
      <SecondaryKey to={`/notas/${detail.courseId}`}>Abrir la materia</SecondaryKey>
    </Card>
  ) : (
    <Card title="¿Voy a pasar?" meta={verdict}>
      {body}
    </Card>
  );
}
