import { chooseTask, tasksFrom } from '../ahora/tasks.ts';
import { useNow, usePanelQuery } from '../ahora/usePanelQuery.ts';
import { longDate } from '../format.ts';
import { Agenda } from '../hoy/Agenda.tsx';
import { fetchHoy } from '../hoy/api.ts';
import { Board } from '../hoy/Board.tsx';
import { NextCard } from '../hoy/NextCard.tsx';
import { FirstRead, isFirstRead, Offline, SourceFailures } from '../hoy/Notices.tsx';
import { Week } from '../hoy/Week.tsx';
import { Card } from '../ui/Card.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState } from '../ui/States.tsx';

// Hoy (`/hoy`): what is left today. "Lo próximo" is the one dominant element;
// the day with the line of now, "Esta semana" by day and the board follow. Two
// columns from 1100 px, one below. The whole week (with .ics and print) and the
// PVA work list stay one link away, inside "Esta semana".
export function Hoy() {
  const { data: hoy, loading, failed, readAt } = usePanelQuery('hoy', fetchHoy);
  const now = useNow();

  const header = <PageHeader title="Hoy" hint={hoy ? capitalize(longDate(hoy.today)) : undefined} />;
  if (!hoy) {
    return (
      <>
        {header}
        {failed ? <Offline readAt={null} /> : <Skeleton loading={loading} lines={6} label="Cargando Hoy" />}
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

  const task = chooseTask(tasksFrom(hoy, now), null).current;
  const day = hoy.agenda;
  return (
    <>
      {header}
      <div className="flex flex-col gap-4">
        {failed && <Offline readAt={readAt} />}
        <SourceFailures sources={hoy.sources} />
        <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="flex flex-col gap-4">
            <NextCard hoy={hoy} task={task} now={now} />
            <Card title="El día" meta={longDate(hoy.today)}>
              {day.length === 0 ? (
                <EmptyState title="Hoy no tienes clases ni entregas" next="Lo que viene con fecha está en Esta semana." />
              ) : (
                <Agenda items={day} generatedAt={hoy.generatedAt} label="El día" />
              )}
            </Card>
          </div>
          <Week hoy={hoy} />
        </div>
        <Board soon={hoy.board.soon} later={hoy.board.later} today={new Date(now)} />
      </div>
    </>
  );
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
