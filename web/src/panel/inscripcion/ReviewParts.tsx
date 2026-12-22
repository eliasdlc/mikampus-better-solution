import type { ReactNode } from 'react';
import type { Meeting } from '../../../../src/shared/schemas.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { Tag } from '../ui/Tag.tsx';
import { keepHour, meetingsLine } from './copy.ts';

// The pieces that "Esto cambia en MiCampus", the answer after sending and
// Dar de baja share.

/** Plus and minus are not in the icon set: two strokes, in the ink of the row. */
function Sign({ minus = false }: { minus?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" className="mt-px size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden focusable="false">
      <path d={minus ? 'M3 10h14' : 'M3 10h14M10 3v14'} />
    </svg>
  );
}

export type ClassRow = {
  key: string;
  glyph: 'plus' | 'minus' | IconName;
  title: string;
  section: string | null;
  practice?: boolean;
  meetings: readonly Meeting[];
  /** The right side: seats, credits or what MiCampus answered. */
  trailing: ReactNode;
  /** Under the hours: the words of MiCampus. */
  detail?: ReactNode;
};

export function ClassRows({ rows, label }: { rows: readonly ClassRow[]; label: string }) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
      {rows.map((row) => (
        <li key={row.key} className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-2.5 py-2">
          {row.glyph === 'plus' || row.glyph === 'minus' ? <Sign minus={row.glyph === 'minus'} /> : <Icon name={row.glyph} className="mt-px size-5" />}
          <span className="min-w-0">
            <span className="block text-sm leading-[22px]">
              <strong className="text-base font-semibold">{row.title}</strong> {row.practice ? 'práctica' : 'sección'} {row.section ?? 'sin número'}
            </span>
            <span className="text-pv-body block text-sm leading-5">{keepHour(meetingsLine(row.meetings))}</span>
            {row.detail && <span className="text-pv-body mt-0.5 block text-sm leading-5 break-words">{row.detail}</span>}
          </span>
          <span className="text-pv-body text-right text-sm leading-[22px]">{row.trailing}</span>
        </li>
      ))}
    </ul>
  );
}

export function SeatsMark({ few, text }: { few: boolean; text: string }) {
  return few ? <Tag tone="ink">{text}</Tag> : <>{text}</>;
}

/** The sunken box: what is true right now, in one or two lines. */
export function Sunken({ icon, lead, children }: { icon?: IconName; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="bg-pv-bg flex items-start gap-2.5 rounded-[var(--pv-r-visor)] px-3.5 py-3 text-[15px] leading-[22px]">
      {icon && <Icon name={icon} className="mt-px size-5" />}
      <div className="min-w-0">
        {lead && <strong className="font-semibold">{lead}</strong>} {children}
      </div>
    </div>
  );
}

/** The keys of a card: side by side, stacked and full width on the phone. */
export function KeyRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center [&>*]:w-full sm:[&>*]:w-auto">{children}</div>;
}

/** A card whose title is the state of the whole page. */
export function StateCard({ title, label, children, live = false }: { title: ReactNode; label: string; children: ReactNode; live?: boolean }) {
  return (
    <section
      aria-label={label}
      aria-live={live ? 'polite' : undefined}
      className="bg-pv-sf flex flex-col gap-4 rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5"
    >
      <h2 className="font-display m-0 text-[22px] leading-[27px] text-balance lg:text-[26px] lg:leading-[30px]">{title}</h2>
      {children}
    </section>
  );
}
