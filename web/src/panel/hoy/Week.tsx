import { clockOf } from '../ahora/time.ts';
import { safeUrl } from '../ahora/tasks.ts';
import { moneyFromCents, shortDate } from '../format.ts';
import { QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { Card } from '../ui/Card.tsx';
import { EmptyState } from '../ui/States.tsx';
import { Tag } from '../ui/Tag.tsx';
import type { Hoy, WeekDay, WeekItem } from './api.ts';
import { Glyph, type GlyphName } from './Glyph.tsx';
import { readingTag } from './Notices.tsx';

// "Esta semana": fixed, by day, never configured. What is due, the quiz window,
// what can still be rescued and what was lost today, said without blame. What
// mikampus does not know (how many attempts a quiz has) is left out, not guessed.

const GLYPH: Record<WeekItem['kind'], GlyphName> = {
  due: 'entrega',
  quiz: 'cuestionario',
  rescue: 'rescate',
  lost: 'cuestionario',
  payment: 'pago',
  procedure: 'tramite',
};

function itemTitle(item: WeekItem): string {
  // The amount comes in cents with its currency: only moneyFromCents writes it.
  if (item.kind === 'payment') return item.amount ? `${item.title}, ${moneyFromCents(item.amount.cents, item.amount.currency)}` : item.title;
  const course = item.courseLabel ? ` de ${item.courseLabel}` : '';
  return item.kind === 'rescue' ? `Rescatar ${item.title}${course}` : `${item.title}${course}`;
}

function itemMeta(item: WeekItem): string {
  if (item.kind === 'payment') return 'en MiCampus';
  if (item.kind === 'procedure') {
    return item.count ? `te faltan ${item.count}; cierra a las ${clockOf(item.at)}` : `cierra a las ${clockOf(item.at)}`;
  }
  if (item.kind === 'rescue') return `la aceptan hasta las ${clockOf(item.at)}; ya pasó la fecha de entrega`;
  if (item.kind === 'quiz') {
    return item.opensAt ? `abre a las ${clockOf(item.opensAt)}; cierra a las ${clockOf(item.at)}` : `cierra a las ${clockOf(item.at)}`;
  }
  return `${clockOf(item.at)}, en la PVA`;
}

function Item({ item }: { item: WeekItem }) {
  const link = safeUrl(item.url);
  return (
    <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 py-1.5">
      <Glyph name={GLYPH[item.kind]} className="text-pv-body mt-0.5 size-5" />
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-base leading-[22px] font-semibold">{itemTitle(item)}</span>
          {item.dateChanged && <Tag tone="ink">fecha nueva</Tag>}
        </span>
        <span className="text-pv-body block text-sm leading-5">
          {itemMeta(item)}
          {link && (
            <>
              ;{' '}
              <a href={link} target="_blank" rel="noopener noreferrer" className="text-pv-ink font-semibold underline underline-offset-2">
                Abrir en la PVA
              </a>
            </>
          )}
        </span>
      </span>
    </li>
  );
}

function DayRow({ label, sub, items }: { label: string; sub: string | null; items: WeekItem[] }) {
  return (
    <li className="grid grid-cols-1 gap-x-3 gap-y-1 py-2.5 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <span className="flex flex-wrap items-baseline gap-x-2 sm:block">
        <span className="block text-sm leading-5 font-semibold">{label}</span>
        {sub && <span className="text-pv-mute block text-sm leading-5">{sub}</span>}
      </span>
      <ul className="m-0 flex list-none flex-col p-0">
        {items.map((item) => (
          <Item key={item.id} item={item} />
        ))}
      </ul>
    </li>
  );
}

function dayLabel(day: WeekDay): { label: string; sub: string } {
  const sub = day.daysFromToday === 1 ? shortDate(day.date) : `en ${day.daysFromToday} días`;
  return { label: day.daysFromToday === 1 ? 'mañana' : shortDate(day.date), sub };
}

export function Week({ hoy }: { hoy: Hoy }) {
  const { days, rescue, lost } = hoy.week;
  const withItems = days.filter((day) => day.items.length > 0);
  const empty = withItems.length === 0 && rescue.length === 0 && lost.length === 0;
  const range = days.length > 0 ? `${shortDate(days[0].date)} a ${shortDate(days[days.length - 1].date)}` : null;
  const deadlines = hoy.sources.deadlines;
  const tag = deadlines && deadlines.status === 'stale' ? readingTag(deadlines.platform, deadlines.lastSuccessAt) : null;

  return (
    <Card
      title="Esta semana"
      meta={
        <>
          {tag && <Tag>{tag}</Tag>} {range}
        </>
      }
    >
      {lost.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {lost.map((item) => (
            <li key={item.id} className="bg-pv-sf2 rounded-[var(--pv-r-visor)] px-3 py-2.5 text-[15px] leading-[22px]">
              <span className="font-semibold">{itemTitle(item)} cerró.</span>{' '}
              <span className="text-pv-body">Hoy fue el último día. No se cuenta en ningún lado y mañana sale de aquí.</span>
            </li>
          ))}
        </ul>
      )}
      {empty ? (
        <EmptyState
          title="Nada vence esta semana"
          next="Cuando la PVA publique algo con fecha, aparece aquí."
          action={<SecondaryKey to="/hoy/aula">Ver el trabajo de la PVA</SecondaryKey>}
        />
      ) : (
        <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
          {withItems.map((day) => (
            <DayRow key={day.date} {...dayLabel(day)} items={day.items} />
          ))}
          {rescue.length > 0 && <DayRow label="Más adelante" sub="aún se acepta" items={rescue} />}
        </ul>
      )}
      <div className="-mb-1 -ml-[18px] flex flex-wrap items-center gap-x-1 print:hidden">
        <QuietButton to="/hoy/semana">Ver la semana completa</QuietButton>
        <QuietButton to="/hoy/aula">Trabajo de la PVA</QuietButton>
      </div>
    </Card>
  );
}
