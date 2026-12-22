import { Link } from 'react-router-dom';
import { Tag } from '../ui/Tag.tsx';
import type { CourseSummary } from './api.ts';
import { ASKS_FOR_ACTION, VERDICT_WORD, lineText, standingLine } from './copy.ts';
import { CourseBar } from './CourseBar.tsx';

/**
 * One course of the list. It is one link, whole: on the phone it opens the
 * course's page; on a wide screen the list keeps the course beside it, so the
 * click selects it instead (`onSelect`).
 */
export function CourseCard({
  course,
  selected,
  onSelect,
}: {
  course: CourseSummary;
  selected: boolean;
  /** Present on a wide screen, where the course opens beside the list. */
  onSelect?: (courseId: number) => void;
}) {
  const { standing } = course;
  const line = standingLine(standing);
  const asks = ASKS_FOR_ACTION.has(standing.verdict);
  return (
    <Link
      to={`/notas/${course.courseId}`}
      onClick={(event) => {
        if (!onSelect) return;
        event.preventDefault();
        onSelect(course.courseId);
      }}
      aria-current={selected ? 'true' : undefined}
      className={`bg-pv-sf text-pv-ink flex min-w-0 flex-col gap-2 rounded-[var(--pv-r-card)] p-4 no-underline transition-colors duration-100 hover:bg-[color-mix(in_oklab,var(--pv-sf),var(--pv-ink)_4%)] lg:p-5 ${
        selected ? 'shadow-[inset_0_0_0_1.5px_var(--pv-ink)]' : 'shadow-[inset_0_0_0_1px_var(--pv-cardln)]'
      }`}
    >
      <span className="flex min-h-6 items-center gap-2">
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-base leading-5 font-semibold">
          {course.name}
          {course.hasNewGrade && <Tag tone="ink">nota nueva</Tag>}
        </span>
        <span className="ml-auto shrink-0 text-sm leading-5">
          {asks ? <Tag tone="ink">{VERDICT_WORD[standing.verdict]}</Tag> : <span className="text-pv-body">{VERDICT_WORD[standing.verdict]}</span>}
        </span>
      </span>
      <CourseBar standing={standing} label={lineText(line)} />
      <span className="text-pv-body text-[15px] leading-[22px] [&_strong]:text-pv-ink [&_strong]:font-mono [&_strong]:text-[17px] [&_strong]:[font-stretch:75%]">
        {line.map((part, i) => (part.strong ? <strong key={i}>{part.text}</strong> : <span key={i}>{part.text}</span>))}
      </span>
    </Link>
  );
}
