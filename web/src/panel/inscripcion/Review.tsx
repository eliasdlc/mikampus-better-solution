import { Card } from '../ui/Card.tsx';
import { MainKey, QuietButton } from '../ui/Keys.tsx';
import { meetingsLine } from './copy.ts';

// "Revisar e inscribir" (`/inscripcion/revisar`). The review that lists exactly
// what changes in MiCampus is the next slice; until then this page says it is
// not ready and links to the enrollment page of MiCampus. The next slice
// replaces this file: the plan is its only input.

export type ReviewPlan = {
  term: string | null;
  credits: number | null;
  courses: { code: string; title: string; credits: number | null; section: { section: string | null; meetings: Parameters<typeof meetingsLine>[0] } | null }[];
  /** The enrollment page of MiCampus, where the student enrolls by hand. */
  enrollUrl: string;
};

export function Review({ plan }: { plan: ReviewPlan }) {
  const n = plan.courses.length;
  return (
    <div className="flex max-w-[720px] flex-col gap-4">
      <Card title="La revisión todavía no está lista">
        <p className="text-pv-body m-0 text-base leading-6">
          Aquí vas a ver la lista exacta de lo que cambia en MiCampus antes de confirmar. Todavía no la tengo: por ahora inscribes tú en
          MiCampus, con tu plan a la vista.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center [&>*]:w-full sm:[&>*]:w-auto">
          <MainKey href={plan.enrollUrl}>Abrir la inscripción en MiCampus</MainKey>
          <QuietButton to="/inscripcion">Volver a mi plan</QuietButton>
        </div>
      </Card>
      <Card title={`Tu plan${plan.term ? ` de ${plan.term}` : ''}`} meta={`${n} ${n === 1 ? 'materia' : 'materias'}${plan.credits == null ? '' : `, ${plan.credits} créditos`}`}>
        <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
          {plan.courses.map((course) => (
            <li key={course.code} className="py-2.5">
              <span className="block text-base leading-[22px] font-semibold">{course.title}</span>
              <span className="text-pv-body block text-sm leading-5">
                {course.section
                  ? `Sección ${course.section.section ?? 'sin número'}, ${meetingsLine(course.section.meetings)}`
                  : 'Sin sección elegida'}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
