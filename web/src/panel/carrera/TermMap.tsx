import { useEffect, useState } from 'react';
import type { MapCourse, MapTerm } from '../../../../src/shared/panel/career.ts';
import { Icon } from '../ui/Icon.tsx';
import { Tag } from '../ui/Tag.tsx';
import { joinNames } from './copy.ts';

const STATE_WORD = { aprobado: 'aprobado', en_curso: 'en curso', estimado: 'estimado' } as const;

function useNarrow(): boolean {
  const query = '(max-width: 639px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}

const credits = (value: number | null) => (value === null ? 'sin dato' : `${value}\u202fcr`);

// The glyph says the state in shape (and the word is in the card header), so
// meaning never rides on color: a check, a half circle or an empty ring.
function StateGlyph({ status }: { status: MapCourse['status'] }) {
  if (status === 'taken') return <Icon name="ok" className="text-pv-body size-4" />;
  if (status === 'in_progress') return <Icon name="curso" className="text-pv-body size-4" />;
  return <Icon name="pend" className="text-pv-body size-4" />;
}

function CourseName({ course }: { course: MapCourse }) {
  return (
    <>
      {course.title}
      {course.exempt && (
        <>
          {' '}
          <Tag>exonerada</Tag>
        </>
      )}
    </>
  );
}

function TermCard({ term }: { term: MapTerm }) {
  const closed = term.state === 'aprobado';
  return (
    <li
      className={`bg-pv-sf flex min-w-0 flex-col gap-2 rounded-[var(--pv-r-card)] p-4 ${
        term.state === 'en_curso' ? 'shadow-[inset_0_0_0_1.5px_var(--pv-mute)]' : 'shadow-[inset_0_0_0_1px_var(--pv-cardln)]'
      }`}
    >
      <p className="m-0 flex items-baseline gap-2">
        <span className="font-mono text-base font-semibold">{term.cycle ?? 'sin ciclo'}</span>
        <span className="text-pv-body text-[13px]">{STATE_WORD[term.state]}</span>
        <span className="text-pv-body ml-auto font-mono text-[13px]">{credits(term.credits)}</span>
      </p>
      {closed ? (
        <p className="text-pv-body m-0 flex gap-2 text-[15px] leading-[22px]">
          <Icon name="ok" className="mt-[3px] size-4" />
          <span>
            {term.courses.map((course, i) => (
              <span key={course.code}>
                {i > 0 && ', '}
                <CourseName course={course} />
              </span>
            ))}
          </span>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
          {term.courses.map((course) => (
            <li key={course.code} className="flex items-start gap-2 py-2">
              <span className="mt-[3px]">
                <StateGlyph status={course.status} />
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-[15px] leading-[22px] ${course.status === 'in_progress' ? 'font-semibold' : ''}`}>
                  <CourseName course={course} />
                </span>
                {course.opens && (
                  <span className="text-pv-body flex items-start gap-1 text-[13px] leading-5">
                    <Icon name="destraba" className="mt-0.5 size-3.5" />
                    <span>destraba {joinNames(course.opens.direct)}</span>
                  </span>
                )}
              </span>
              <span className="text-pv-body font-mono text-[13px] leading-[22px]">{credits(course.credits)}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Legend() {
  return (
    <p className="text-pv-body m-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm leading-5">
      <span className="inline-flex items-center gap-1.5"><StateGlyph status="taken" /> aprobada</span>
      <span className="inline-flex items-center gap-1.5"><StateGlyph status="in_progress" /> en curso</span>
      <span className="inline-flex items-center gap-1.5"><StateGlyph status="estimated" /> pendiente</span>
      <span><Tag>exonerada</Tag> cumple el requisito, 0 créditos</span>
    </p>
  );
}

/**
 * The curriculum by pensum year and cycle. What is approved and what runs now
 * is what MiCampus says; the cycles ahead are estimated from the degree path
 * and carry that word. On the phone the approved cycles fold into one row.
 */
export function TermMap({ terms }: { terms: MapTerm[] }) {
  const narrow = useNarrow();
  const folded = narrow ? terms.filter((t) => t.state === 'aprobado') : [];
  const shown = narrow ? terms.filter((t) => t.state !== 'aprobado') : terms;
  const foldedCourses = folded.reduce((acc, t) => acc + t.courses.length, 0);
  const exempt = folded.reduce((acc, t) => acc + t.courses.filter((c) => c.exempt).length, 0);

  // A new heading whenever the pensum year changes along the sequence.
  const groups: { year: number | null; terms: MapTerm[] }[] = [];
  for (const term of shown) {
    const last = groups[groups.length - 1];
    if (last && last.year === term.year) last.terms.push(term);
    else groups.push({ year: term.year, terms: [term] });
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="mapa">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 id="mapa" className="m-0 text-lg leading-6 font-semibold">Mapa del pénsum, por ciclo</h2>
        <Legend />
      </div>
      {folded.length > 0 && (
        <details className="bg-pv-sf rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)]">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-base leading-5 font-semibold">
            <Icon name="ok" className="size-5" />
            <span>
              {folded[0].cycle ?? 'Antes'} a {folded[folded.length - 1].cycle ?? 'ahora'}: {foldedCourses} materias cumplidas
              {exempt > 0 && <span className="text-pv-body block text-sm font-normal">{exempt} exoneradas</span>}
            </span>
          </summary>
          <ul className="m-0 mt-3 grid list-none gap-3 p-0">
            {folded.map((term, i) => (
              <TermCard key={`${term.cycle}-${i}`} term={term} />
            ))}
          </ul>
        </details>
      )}
      {groups.map((group, g) => (
        <div key={`${group.year}-${g}`} className="flex flex-col gap-2">
          <h3 className="text-pv-body m-0 text-sm leading-5 font-semibold">
            {group.year === null ? 'Sin año del pénsum' : `Año ${group.year} del pénsum`}
          </h3>
          <ul className="m-0 grid list-none items-start gap-4 p-0 min-[640px]:grid-cols-2 min-[1100px]:grid-cols-3">
            {group.terms.map((term, i) => (
              <TermCard key={`${term.cycle}-${i}`} term={term} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
