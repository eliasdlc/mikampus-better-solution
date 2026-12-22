import { Fragment } from 'react';
import { clockOf, duration } from '../ahora/time.ts';
import { safeUrl } from '../ahora/tasks.ts';
import type { AgendaItem } from './api.ts';
import { Icon } from '../ui/Icon.tsx';

// The day in clock order with the line of now. The same list serves Hoy (the
// whole day, what passed in a quieter tone) and Ahora (only what is left). A
// class, a delivery and something already delivered each carry their own glyph
// next to the words, so no kind rides on a tone alone.

function NowLine({ label }: { label: string }) {
  return (
    <li aria-label={label} className="flex items-center gap-2 py-2">
      <span className="bg-pv-ink text-pv-bg rounded-full px-2.5 font-mono text-[12px] leading-5 font-semibold whitespace-nowrap">{label}</span>
      <span aria-hidden className="bg-pv-ink h-px flex-1" />
    </li>
  );
}

function Entry({ item, lead, minutesToNext }: { item: AgendaItem; lead: boolean; minutesToNext: number | null }) {
  const muted = item.past;
  const glyph = item.kind === 'class' ? 'clase' : item.kind === 'delivered' ? 'hecho' : 'entrega';
  const title =
    item.kind === 'class'
      ? `${item.title}${item.room ? `, ${item.room}` : ''}`
      : `${item.title}${item.courseLabel ? ` de ${item.courseLabel}` : ''}`;
  const link = item.kind === 'due' ? safeUrl(item.url) : null;

  let meta: React.ReactNode = null;
  if (item.kind === 'class' && item.ongoing) meta = `en curso, termina a las ${clockOf(item.endsAt)}`;
  else if (item.kind === 'class' && lead && minutesToNext !== null) meta = `en ${duration(minutesToNext)}`;
  else if (item.kind === 'delivered') meta = item.submittedAt ? `entregado a las ${clockOf(item.submittedAt)}` : 'entregado';
  else if (item.kind === 'due') {
    meta = (
      <>
        {item.past ? 'sin entregar, ya pasó la hora' : 'sin entregar'}
        {link && (
          <>
            ;{' '}
            <a href={link} target="_blank" rel="noopener noreferrer" className="text-pv-ink font-semibold underline underline-offset-2">
              Abrir en la PVA
            </a>
          </>
        )}
      </>
    );
  }
  return (
    <li className="grid min-h-11 grid-cols-[20px_5.75rem_minmax(0,1fr)] items-start gap-x-3 py-2.5">
      <Icon name={glyph} className={`mt-0.5 size-5 ${muted ? 'text-pv-mute' : 'text-pv-body'}`} />
      <span className={`pt-0.5 font-mono text-[13px] leading-5 ${muted ? 'text-pv-mute' : 'text-pv-ink'}`}>{clockOf(item.at)}</span>
      <span className="min-w-0">
        <span className={`block text-base leading-[22px] ${lead ? 'font-semibold' : ''} ${muted ? 'text-pv-mute' : ''}`}>{title}</span>
        {meta && <span className="text-pv-body block text-sm leading-5">{meta}</span>}
      </span>
    </li>
  );
}

export function Agenda({
  items,
  generatedAt,
  label,
}: {
  items: readonly AgendaItem[];
  /** The instant the answer was made, ISO: the line of now sits at this hour. */
  generatedAt: string;
  label: string;
}) {
  const firstUpcoming = items.findIndex((item) => !item.past);
  // Where the line goes: before the first item that has not finished.
  const lineAt = firstUpcoming === -1 ? items.length : firstUpcoming;
  const nowMs = Date.parse(generatedAt);
  const minutesToNext = firstUpcoming === -1 ? null : Math.ceil((Date.parse(items[firstUpcoming].at) - nowMs) / 60_000);
  const nowLabel = `ahora, ${clockOf(generatedAt)}`;
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)] [&>li[aria-label]]:shadow-none [&>li[aria-label]+li]:shadow-none">
      {items.map((item, index) => (
        <Fragment key={item.id}>
          {index === lineAt && <NowLine label={nowLabel} />}
          <Entry item={item} lead={index === firstUpcoming} minutesToNext={minutesToNext} />
        </Fragment>
      ))}
      {lineAt === items.length && <NowLine label={nowLabel} />}
    </ul>
  );
}
