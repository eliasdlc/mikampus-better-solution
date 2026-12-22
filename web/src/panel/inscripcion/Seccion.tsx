import { useId, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { courseMeetings, planClashes } from '../../../../src/shared/panel/enrollment.ts';
import { Card } from '../ui/Card.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MainKey, QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState, OfflineState } from '../ui/States.tsx';
import { choicesOf, type ProposalCourse, type SectionChoice } from './api.ts';
import { keepHour, laterLine, listEs, meetingsLine, orderChoices, rangeLine, readWhen, seatsLine, sentence, waitLine, weekSummary } from './copy.ts';
import { useEnrollment, useSavePlan } from './useEnrollment.ts';
import { Week, type WeekItem } from './Week.tsx';

// Cambiar sección (`/inscripcion/seccion/:courseId`): seats and clash before
// choosing, the week as it would look, and the key that keeps the current one.
// A clash is said with the hatch, the border and the word "Choca". A full
// section cannot be chosen. Choosing saves the plan in mikampus, nothing else.

const DAY_LONG: Record<string, string> = { Mo: 'lunes', Tu: 'martes', We: 'miércoles', Th: 'jueves', Fr: 'viernes', Sa: 'sábado' };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function describe(choice: SectionChoice, saved: boolean, later: string | null) {
  const name = `Sección ${choice.section ?? 'sin número'}.`;
  if (choice.full) return <>{[name, choice.current && (saved ? 'La de tu plan.' : 'La de tu propuesta.'), 'Llena.', waitLine(choice.seats.latest)].filter(Boolean).join(' ')}</>;
  if (choice.clashWith.length) {
    return (
      <>
        {name} <strong className="text-pv-ink font-semibold">Choca</strong> con {listEs(choice.clashWith)}.
      </>
    );
  }
  return <>{keepHour([name, choice.current && (saved ? 'La de tu plan.' : 'La de tu propuesta.'), 'Sin choque.', later].filter(Boolean).join(' '))}</>;
}

type ChoiceProps = { choice: SectionChoice; name: string; checked: boolean; saved: boolean; later: string | null; onPick: () => void };

function Choice({ choice, name, checked, saved, later, onPick }: ChoiceProps) {
  const seats = seatsLine(choice.seats);
  const ring = checked
    ? 'shadow-[inset_0_0_0_2px_var(--pv-ink)]'
    : choice.choosable
      ? 'shadow-[inset_0_0_0_1px_var(--pv-cardln)]'
      : 'shadow-[inset_0_0_0_1px_var(--pv-ln)]';
  return (
    <label
      className={`flex items-start gap-3 rounded-[var(--pv-r-card)] p-4 ${ring} ${
        choice.choosable ? 'bg-pv-sf has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--pv-focus)] cursor-pointer' : 'bg-pv-bg text-pv-body cursor-not-allowed'
      }`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={!choice.choosable}
        onChange={onPick}
        className="accent-[var(--pv-ac)] mt-0.5 size-5 shrink-0"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-base leading-[22px] font-semibold">{keepHour(meetingsLine(choice.meetings))}</span>
        <span className="text-pv-body block text-sm leading-5">{describe(choice, saved, later)}</span>
      </span>
      <span className="shrink-0 text-right">
        {seats.figure ? (
          <>
            <span className="block font-mono text-base leading-[22px] font-semibold">{seats.figure}</span>
            <span className="text-pv-body block text-[13px] leading-5">{seats.rest.split(';')[0].replace(' cupos', '')}</span>
          </>
        ) : (
          <span className="text-pv-body block text-[13px] leading-5">{seats.rest.split(';')[0]}</span>
        )}
      </span>
    </label>
  );
}

export function Seccion() {
  const { courseId } = useParams();
  const [params] = useSearchParams();
  const query = useEnrollment();
  const save = useSavePlan();
  const navigate = useNavigate();
  const group = useId();
  const course: ProposalCourse | undefined = query.data?.proposal.courses.find((c) => String(c.courseId) === courseId);
  const proposed = Number(params.get('propuesta'));
  const [picked, setPicked] = useState<number | null>(null);

  if (!query.data) {
    return (
      <>
        <PageHeader title="Cambiar sección" back={{ to: '/inscripcion' }} />
        {query.loading ? <Skeleton lines={6} label="Cargando las secciones" /> : <OfflineState action={<SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>} />}
      </>
    );
  }
  const data = query.data;
  if (!course || course.sections.length === 0) {
    return (
      <>
        <PageHeader title={course?.title ?? 'Cambiar sección'} back={{ to: '/inscripcion' }} />
        <EmptyState
          title={course ? `MiCampus todavía no publica las secciones de ${course.title}` : 'Esa materia no está en tu plan'}
          next={course ? 'Cuando las lea, aquí ves sus horarios y cupos.' : 'Vuelve a Inscripción y elige desde tu plan.'}
          action={<SecondaryKey to="/inscripcion">Volver a Inscripción</SecondaryKey>}
        />
      </>
    );
  }

  const current = course.sections.find((s) => s.current) ?? null;
  const fallback = course.sections.find((s) => s.id === proposed && s.choosable) ?? current;
  const selected = course.sections.find((s) => s.id === (picked ?? fallback?.id)) ?? null;
  const changed = Boolean(selected && (!current || selected.id !== current.id));

  const others = data.proposal.courses.filter((c) => c.code !== course.code && c.section);
  const otherItems: WeekItem[] = others.map((c) => ({ id: c.code, title: c.title, meetings: courseMeetings(c) }));
  const items: WeekItem[] = [...otherItems];
  // The practice goes with the current section: trying another one leaves it out.
  if (selected) {
    const meetings = changed ? selected.meetings : [...selected.meetings, ...(course.practice.section?.meetings ?? [])];
    items.push({ id: `sel-${selected.id}`, title: course.title, meetings, kind: changed ? 'new' : 'plan' });
  }
  if (changed && current) items.push({ id: `was-${current.id}`, title: course.title, meetings: current.meetings, kind: 'was' });

  const clash = selected
    ? planClashes([
        { courseId: course.courseId ?? -1, title: course.title, meetings: selected.meetings },
        ...others.map((c) => ({ courseId: c.courseId ?? -2, title: c.title, meetings: courseMeetings(c) })),
      ])[0] ?? null
    : null;
  const clashCourse = clash ? others.find((c) => c.title === clash.titles[1]) : null;
  const seatsRead = readWhen(data.sources.seats, new Date());

  const use = () => {
    if (!selected) return;
    const plan = choicesOf(data.proposal.courses).map((c) => (c.code === course.code ? { ...c, sectionId: selected.id } : c));
    save.mutate(plan, { onSuccess: () => navigate('/inscripcion') });
  };
  const keep = current ? `Dejar la ${current.section}` : 'Volver sin cambiar';
  const live = items.filter((i) => i.kind !== 'was');

  return (
    <>
      <PageHeader
        title={course.title}
        back={{ to: '/inscripcion' }}
        hint={`${course.credits == null ? 'Créditos sin dato' : `${course.credits} créditos`}. ${seatsRead ? sentence(`Cupos leídos ${seatsRead}`) : 'Sin lectura de cupos.'}`}
      />
      <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[1100px]:gap-6">
        <div className="flex flex-col gap-4">
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="sr-only">Secciones de {course.title}</legend>
            {orderChoices(course.sections).map((choice) => (
              <Choice
                key={choice.id}
                choice={choice}
                name={group}
                checked={selected?.id === choice.id}
                saved={data.proposal.saved}
                later={current && !choice.current ? laterLine(otherItems, choice.meetings, current.meetings) : null}
                onPick={() => setPicked(choice.id)}
              />
            ))}
          </fieldset>
          {clash && (
            <p role="status" className="m-0 flex items-start gap-2.5 px-4 text-[15px] leading-[22px]">
              <Icon name="falla" className="mt-px size-5" />
              <span>
                <strong className="font-semibold">Así no cabe.</strong> {capital(listEs(clash.days.map((d) => DAY_LONG[d] ?? d)))},{' '}
                {rangeLine(clash.start, clash.end)}, tendrías dos clases a la vez.
              </span>
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center [&>*]:w-full sm:[&>*]:w-auto">
            {clash ? (
              <>
                <MainKey to="/inscripcion">{current ? `Quedarme con la ${current.section}` : 'Volver sin cambiar'}</MainKey>
                {clashCourse?.courseId != null && <QuietButton to={`/inscripcion/seccion/${clashCourse.courseId}`}>Mover {clashCourse.title}</QuietButton>}
              </>
            ) : changed && selected ? (
              <>
                <MainKey onClick={use} disabled={save.isPending}>
                  Usar la sección {selected.section}
                </MainKey>
                <QuietButton to="/inscripcion">{keep}</QuietButton>
              </>
            ) : (
              <MainKey to="/inscripcion">{keep}</MainKey>
            )}
          </div>
          {save.isError && (
            <p role="alert" className="m-0 text-[15px] font-semibold">
              No pude guardarlo: {(save.error as Error).message}
            </p>
          )}
          {course.practice.needed && (
            <p className="m-0 text-[15px] leading-[22px]">
              {!course.practice.section
                ? 'Esta materia lleva práctica y no la has elegido: sus horas no salen en la semana.'
                : changed
                  ? `La práctica ${course.practice.section.section ?? ''} va con tu sección de ahora: si cambias, tienes que elegir otra.`
                  : keepHour(sentence(`Va con la práctica ${course.practice.section.section ?? ''}, ${meetingsLine(course.practice.section.meetings)}`))}
            </p>
          )}
          <p className="text-pv-mute m-0 text-sm leading-5">Cambiar la sección la guarda en tu plan de mikampus. MiCampus no cambia.</p>
        </div>
        <Card title="Así quedaría tu semana">
          <Week items={items} label="Así quedaría tu semana" />
          {changed && selected && current && (
            <p aria-hidden className="text-pv-body m-0 flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5">
              <span className="inline-flex items-center gap-1.5">
                <span className="bg-pv-ink inline-block size-3 rounded-[3px]" /> sección {selected.section}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-3 rounded-[3px] [outline:1px_dashed_var(--pv-mute)]" /> donde estaba la {current.section}
              </span>
            </p>
          )}
          <p className="text-pv-body m-0 text-[15px] leading-[22px]">
            {clash
              ? `Lo rayado son las horas donde se pisan ${listEs(clash.titles)}.`
              : keepHour(weekSummary(live) ?? '')}
          </p>
        </Card>
      </div>
    </>
  );
}
