import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchFocus, finishTask, startTask, undoFocus, type Focus } from '../ahora/api.ts';
import { NowCard } from '../ahora/NowCard.tsx';
import { afterNow, chooseTask, fullTitle, progressToday, safeUrl, tasksFrom, termAheadLine, type Task } from '../ahora/tasks.ts';
import { clockOf } from '../ahora/time.ts';
import { keepReading, useNow, usePanelQuery } from '../ahora/usePanelQuery.ts';
import { fetchCambios } from '../cambios/api.ts';
import { sinceYesterdayLine } from '../cambios/text.ts';
import { longDate } from '../format.ts';
import { Agenda } from '../hoy/Agenda.tsx';
import { fetchHoy } from '../hoy/api.ts';
import { Icon } from '../ui/Icon.tsx';
import { FirstRead, isFirstRead, Offline, SourceFailures } from '../hoy/Notices.tsx';
import { Card } from '../ui/Card.tsx';
import { SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState } from '../ui/States.tsx';

// Ahora (`/`): what do I do right now. One task with its first step and the
// time left, the key that says what it does, "Elegir otra" with 3 options at
// most, and what comes after it today. "En curso" and "Listo" are marks kept in
// mikampus (they survive a reload) and never submit anything.

function SinceYesterday() {
  const { data, failed } = usePanelQuery('cambios', fetchCambios);
  const line = data ? sinceYesterdayLine(data.items) : failed ? 'no pude leer los cambios.' : 'leyendo los cambios…';
  return (
    <Link
      to="/cambios"
      className="bg-pv-sf text-pv-ink hover:bg-pv-ink/[0.055] flex min-h-14 items-center gap-3 rounded-[var(--pv-r-card)] px-4 py-3 no-underline shadow-[inset_0_0_0_1px_var(--pv-cardln)]"
    >
      <Icon name="cambios" className="text-pv-body size-5" />
      <span className="min-w-0 flex-1 text-base leading-[22px]">
        <strong>Desde ayer:</strong> {line}
      </span>
      <Icon name="abrir" className="text-pv-mute size-5" />
    </Link>
  );
}

export function Ahora() {
  const hoyQuery = usePanelQuery('hoy', fetchHoy);
  const focusQuery = usePanelQuery('ahora', fetchFocus, 30_000);
  const now = useNow();
  const client = useQueryClient();
  const [chosen, setChosen] = useState<string | null>(null);

  // Every answer of the focus routes is the whole new state: put it in the cache.
  const keep = (focus: Focus) => keepReading(client, 'ahora', focus);
  const start = useMutation({ mutationFn: startTask, onSuccess: keep });
  const finish = useMutation({ mutationFn: finishTask, onSuccess: keep });
  const undo = useMutation({ mutationFn: undoFocus, onSuccess: keep });
  const busy = start.isPending || finish.isPending || undo.isPending;

  const hoy = hoyQuery.data;
  const focus = focusQuery.data;
  const header = <PageHeader title="Ahora" hint={hoy ? capitalize(longDate(hoy.today)) : undefined} />;

  if (!hoy || !focus) {
    const offline = hoyQuery.failed || focusQuery.failed;
    return (
      <>
        {header}
        {offline ? <Offline readAt={null} /> : <Skeleton loading lines={6} label="Cargando Ahora" />}
      </>
    );
  }
  if (isFirstRead(hoy.sources) && hoy.agenda.length === 0 && !hoy.next) {
    return (
      <>
        {header}
        <FirstRead />
      </>
    );
  }

  const all = tasksFrom(hoy, now);
  const doneKeys = new Set(focus.doneToday.map((entry) => entry.taskKey));
  const open = all.filter((task) => !doneKeys.has(task.key));
  const { current, others } = chooseTask(open, chosen);
  const lastDone = focus.doneToday[focus.doneToday.length - 1] ?? null;
  const mode = focus.active ? 'curso' : lastDone ? 'listo' : 'idle';
  const byKey = (key: string | undefined): Task | null => all.find((task) => task.key === key) ?? null;

  // Opening the task's link and marking it started are one gesture. The window
  // opens first, inside the click, so the browser does not take it for a popup.
  const begin = (task: Task) => {
    const link = safeUrl(task.url);
    if (link) window.open(link, '_blank', 'noopener,noreferrer');
    setChosen(null);
    start.mutate({ taskKey: task.key, title: fullTitle(task), courseLabel: task.courseLabel });
  };

  const left = afterNow(hoy.agenda, mode === 'curso' ? focus.active?.taskKey ?? null : current?.key ?? null);
  const offline = hoyQuery.failed || focusQuery.failed;
  const failedAction = start.isError || finish.isError || undo.isError;

  return (
    <>
      {header}
      <div className="flex flex-col gap-4">
        {offline && <Offline readAt={hoyQuery.readAt} />}
        <SourceFailures sources={hoy.sources} />
        <SinceYesterday />
        {failedAction && (
          <p role="alert" className="text-pv-ink m-0 text-[15px] leading-[22px] font-semibold">
            No pude guardar el cambio en mikampus. Inténtalo otra vez.
          </p>
        )}
        <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[1100px]:gap-6">
          <NowCard
            mode={mode}
            today={hoy.today}
            now={now}
            busy={busy}
            current={current}
            others={others}
            active={focus.active}
            activeTask={byKey(focus.active?.taskKey)}
            lastDone={lastDone}
            doneTask={byKey(lastDone?.taskKey)}
            progress={progressToday(open, focus.doneToday, hoy.today)}
            onStart={begin}
            onFinish={() => finish.mutate()}
            onUndo={() => undo.mutate()}
            onChoose={(task) => setChosen(task.key)}
            empty={
              <EmptyState
                title="No tienes nada pendiente"
                next={
                  hoy.next
                    ? `Lo próximo es ${hoy.next.title} a las ${clockOf(hoy.next.startsAt)}.`
                    : (termAheadLine(hoy.termAhead) ?? 'Cuando haya una clase o una entrega con fecha, aparece aquí.')
                }
                action={<SecondaryKey to="/hoy">Ver Hoy</SecondaryKey>}
              />
            }
          />
          <section aria-labelledby="after-title" className="flex flex-col gap-2">
            <h2 id="after-title" className="m-0 px-1 text-lg leading-6 font-semibold">
              Después, hoy
            </h2>
            <Card as="div">
              {left.length === 0 ? (
                <p className="text-pv-body m-0 text-base leading-6">No te queda nada más hoy.</p>
              ) : (
                <Agenda items={left} generatedAt={hoy.generatedAt} label="Después, hoy" />
              )}
            </Card>
          </section>
        </div>
      </div>
    </>
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
