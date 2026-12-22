import { clockOf, duration } from '../ahora/time.ts';
import { fullTitle, termAheadLine, whenLine, type Task } from '../ahora/tasks.ts';
import { Card } from '../ui/Card.tsx';
import { MainKey } from '../ui/Keys.tsx';
import { Visor } from '../ui/Visor.tsx';
import type { Hoy } from './api.ts';

// "Lo próximo": the one dominant element of Hoy. The time that is left in the
// sunken display, and the one main key, which goes to the task Ahora puts first.
// When nothing is coming it says so and offers nothing to press.

export function NextCard({ hoy, task, now }: { hoy: Hoy; task: Task | null; now: number }) {
  const next = hoy.next;
  // The answer is at most a minute old; count the minutes since it was made.
  const since = Math.max(0, Math.floor((now - Date.parse(hoy.generatedAt)) / 60_000));
  return (
    <Card title="Lo próximo">
      {next ? (
        <Visor
          label="Tiempo que falta"
          figure={duration(Math.max(0, next.minutesLeft - since))}
          caption={
            next.kind === 'class'
              ? next.ongoing
                ? `quedan en ${next.title}${next.room ? `, ${next.room}` : ''}`
                : `para ${next.title}, ${clockOf(next.startsAt)}${next.room ? `, ${next.room}` : ''}`
              : `para que venza ${next.title}, ${clockOf(next.startsAt)}`
          }
        />
      ) : (
        <p className="text-pv-body m-0 text-base leading-6">
          No tienes nada más hoy ni en los próximos días. {termAheadLine(hoy.termAhead) ?? 'Cuando haya una clase o una entrega, aparece aquí.'}
        </p>
      )}
      {task && (
        <>
          <p className="text-pv-body m-0 text-base leading-6">
            Lo que más pesa: <strong className="text-pv-ink">{fullTitle(task)}</strong>. {whenLine(task, hoy.today)}
          </p>
          <MainKey to="/" className="w-full text-center !whitespace-normal py-2">
            Empezar {fullTitle(task)}
          </MainKey>
        </>
      )}
    </Card>
  );
}
