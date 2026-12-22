import { moneyFromCents } from '../format.ts';
import { Card } from '../ui/Card.tsx';
import { SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState } from '../ui/States.tsx';
import { choicesOf, type Enrollment } from './api.ts';
import { listEs } from './copy.ts';
import { SectionHeading } from './Parts.tsx';
import { useEnrollment, useSavePlan } from './useEnrollment.ts';

// Cambiar materias (`/inscripcion/materias`): take one out, add one, the lighter
// plan, and what cannot be taken yet with its reason. Every change saves the
// plan in mikampus by itself, and the page says so; nothing goes to MiCampus.

const credits = (n: number | null) => (n == null ? 'créditos sin dato' : `${n} créditos`);

function ChangeRow({ title, meta, action }: { title: string; meta: string; action: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block text-base leading-[22px] font-semibold">{title}</span>
        <span className="text-pv-body block text-sm leading-5">{meta}</span>
      </span>
      {action}
    </li>
  );
}

function hint(data: Enrollment): string {
  const n = data.proposal.courses.length;
  const cost = data.estimate.available ? `, unos ${moneyFromCents(Math.round(data.estimate.total / 100) * 100, data.estimate.currency)}` : '';
  return `Plan de ${data.term?.label ?? 'tu próximo ciclo'}: ${n} ${n === 1 ? 'materia' : 'materias'}, ${credits(data.proposal.credits)}${cost}. Se guarda solo.`;
}

export function Materias() {
  const query = useEnrollment();
  const save = useSavePlan();
  const data = query.data;
  if (!data) {
    return (
      <>
        <PageHeader title="Cambiar materias" back={{ to: '/inscripcion' }} />
        {query.loading ? <Skeleton lines={6} label="Cargando tu plan" /> : <OfflineState action={<SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>} />}
      </>
    );
  }

  const plan = choicesOf(data.proposal.courses);
  const without = (code: string) => save.mutate(plan.filter((course) => course.code !== code));
  const add = (code: string, title: string) => save.mutate([...plan, { code, title, sectionId: null }]);
  const { addable, blocked, lighter } = data.options;
  const busy = save.isPending;

  return (
    <>
      <PageHeader title="Cambiar materias" back={{ to: '/inscripcion' }} hint={hint(data)} />
      <p role="status" aria-live="polite" className="text-pv-mute -mt-3 mb-3 text-sm leading-5">
        {busy ? 'Guardando…' : save.isSuccess ? 'Guardado en mikampus. MiCampus no cambia.' : ''}
      </p>
      {save.isError && (
        <p role="alert" className="mb-3 text-[15px] font-semibold">
          No pude guardarlo: {(save.error as Error).message}
        </p>
      )}
      <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[1100px]:gap-6">
        <div className="flex flex-col gap-2.5">
          <SectionHeading title="En tu plan" />
          <Card>
            {plan.length === 0 ? (
              <p className="text-pv-body m-0 text-[15px] leading-[22px]">Tu plan está vacío. Suma materias desde la lista de al lado.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
                {data.proposal.courses.map((course) => (
                  <ChangeRow
                    key={course.code}
                    title={course.title}
                    meta={`${credits(course.credits)}. ${course.opens.length ? `Abre ${listEs(course.opens)}.` : 'No abre otra: puede esperar.'}`}
                    action={
                      <SecondaryKey onClick={() => without(course.code)} disabled={busy} aria-label={`Quitar ${course.title}`}>
                        Quitar
                      </SecondaryKey>
                    }
                  />
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          {lighter && (
            <Card title={`Si ${credits(data.proposal.credits)} es mucho`}>
              <p className="text-pv-body m-0 text-[15px] leading-[22px]">
                Suelta <strong className="text-pv-ink font-semibold">{lighter.drop.title}</strong>
                {lighter.drop.opens === 0 ? ': es la que no abre otra.' : ': es la que menos abre.'} Quedas en{' '}
                <strong className="text-pv-ink font-semibold">
                  {lighter.courses} {lighter.courses === 1 ? 'materia' : 'materias'}, {credits(lighter.credits)}
                </strong>
                .
              </p>
              <div>
                <SecondaryKey onClick={() => without(lighter.drop.code)} disabled={busy}>
                  Usar el plan más ligero
                </SecondaryKey>
              </div>
            </Card>
          )}
          <SectionHeading title="Puedes sumar" />
          <Card>
            {addable.length === 0 ? (
              <p className="text-pv-body m-0 text-[15px] leading-[22px]">
                {data.offer.published ? 'Nada más de tu pénsum está en la oferta y te cabe por requisitos.' : 'Nada más de tu pénsum te cabe por requisitos.'}
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
                {addable.map((course) => {
                  const asks = course.asks.length
                    ? `Pide ${listEs(course.asks.map((a) => `${a.title}${a.status === 'en_curso' ? ': la llevas' : ''}`))}.`
                    : 'No pide ninguna.';
                  return (
                    <ChangeRow
                      key={course.code}
                      title={course.title}
                      meta={`${credits(course.credits)}. ${course.termLabel ? `Del ciclo ${course.termLabel}. ` : ''}${asks}`}
                      action={
                        <SecondaryKey onClick={() => add(course.code, course.title)} disabled={busy} aria-label={`Sumar ${course.title}`}>
                          Sumar
                        </SecondaryKey>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </Card>
          {blocked.length > 0 && (
            <details className="bg-pv-sf group rounded-[var(--pv-r-card)] shadow-[inset_0_0_0_1px_var(--pv-cardln)]">
              <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 px-4 lg:px-5">
                <span className="text-base font-semibold">Todavía no puedes</span>
                <span className="text-pv-mute text-sm">
                  {blocked.length} {blocked.length === 1 ? 'materia' : 'materias'}
                </span>
                <span aria-hidden className="text-pv-body ml-auto transition-transform group-open:rotate-90">
                  ›
                </span>
              </summary>
              <ul className="m-0 flex list-none flex-col px-4 pb-3 lg:px-5 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
                {blocked.map((course) => (
                  <li key={course.code} className="py-2.5">
                    <span className="block text-base leading-[22px] font-semibold">{course.title}</span>
                    <span className="text-pv-body block text-sm leading-5">
                      {course.reason === 'pide'
                        ? `Pide ${listEs(course.missing)}: todavía no ${course.missing.length > 1 ? 'las' : 'la'} tienes.`
                        : `MiCampus no la ofrece en ${data.term?.label ?? 'este ciclo'}.`}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </>
  );
}
