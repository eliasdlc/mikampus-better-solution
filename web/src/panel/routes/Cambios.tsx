import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { dayOf } from '../ahora/time.ts';
import { usePanelQuery } from '../ahora/usePanelQuery.ts';
import { fetchCambios, markSeen, type Change, type ChangeKind } from '../cambios/api.ts';
import { describeChange, groupChanges, placeOf, platformLabel, whenLabel } from '../cambios/text.ts';
import { Glyph, type GlyphName } from '../hoy/Glyph.tsx';
import { Offline } from '../hoy/Notices.tsx';
import { Card } from '../ui/Card.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState } from '../ui/States.tsx';
import { Tag } from '../ui/Tag.tsx';

// Cambios (`/cambios`): what the university moved in the last 7 days, "Desde
// ayer" first. It is a pushed page of Ahora and has no counter: each change is
// already marked in its own screen, so this is only the history. Opening one
// marks it as seen in mikampus; nothing is marked as read in the PVA.

const GLYPH: Record<ChangeKind, GlyphName> = {
  grade_new: 'notas',
  grade_changed: 'notas',
  assignment_new: 'entrega',
  announcement: 'aviso',
  date_moved: 'movida',
  schedule_changed: 'clase',
  hold_added: 'tramite',
  hold_removed: 'tramite',
};

function ChangeRow({ change, today, onOpen }: { change: Change; today: string; onOpen: (id: string) => void }) {
  const { headline, detail } = describeChange(change);
  const place = placeOf(change);
  return (
    <li>
      <Link
        to={place.to}
        onClick={() => onOpen(change.id)}
        className="text-pv-ink hover:bg-pv-ink/[0.055] grid min-h-[60px] grid-cols-[20px_minmax(0,1fr)_20px] items-start gap-x-3 py-2.5 no-underline"
      >
        <Glyph name={GLYPH[change.kind]} className="text-pv-body mt-0.5 size-5" />
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`text-base leading-[22px] ${change.isNew ? 'font-semibold' : 'font-normal'}`}>{headline}</span>
            {change.isNew && <Tag tone="ink">nuevo</Tag>}
          </span>
          {detail && <span className="text-pv-body block text-[15px] leading-[22px]">{detail}</span>}
          <span className="text-pv-mute block text-sm leading-5">
            {platformLabel(change.platform)}, {whenLabel(change.detectedAt, today)}
            <span className="text-pv-ink ml-2 font-semibold">{place.label}</span>
          </span>
        </span>
        <Glyph name="siguiente" className="text-pv-mute mt-0.5 size-5" />
      </Link>
    </li>
  );
}

export function Cambios() {
  const { data, loading, failed, readAt } = usePanelQuery('cambios', fetchCambios);
  const client = useQueryClient();

  // Fire and forget: the page the student is going to must not wait for this.
  const open = (id: string) => {
    markSeen(id)
      .then(() => client.invalidateQueries({ queryKey: ['panel', 'cambios'] }))
      .catch(() => undefined);
  };

  const header = (
    <PageHeader
      title="Últimos 7 días"
      back={{ to: '/' }}
      hint="Cada cambio ya está marcado en su pantalla; aquí solo queda el historial, sin contador."
    />
  );
  if (!data) {
    return (
      <>
        {header}
        {failed ? <Offline readAt={null} /> : <Skeleton loading={loading} lines={5} label="Cargando los cambios" />}
      </>
    );
  }

  const today = dayOf(data.generatedAt) ?? '';
  const groups = groupChanges(data.items);
  return (
    <>
      {header}
      <div className="flex max-w-[760px] flex-col gap-5">
        {failed && <Offline readAt={readAt} />}
        {groups.length === 0 ? (
          <EmptyState
            title="Nada cambió en los últimos 7 días"
            next="Cuando la PVA o MiCampus muevan algo, aparece aquí y marcado en su pantalla."
          />
        ) : (
          groups.map((group) => (
            <section key={group.title} aria-label={group.title} className="flex flex-col gap-2">
              <h2 className="m-0 px-1 text-lg leading-6 font-semibold">{group.title}</h2>
              <Card as="div">
                <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
                  {group.items.map((change) => (
                    <ChangeRow key={change.id} change={change} today={today} onOpen={open} />
                  ))}
                </ul>
              </Card>
            </section>
          ))
        )}
        <p className="text-pv-mute m-0 px-1 text-sm leading-5">Lo de más de 7 días sale del historial.</p>
      </div>
    </>
  );
}
