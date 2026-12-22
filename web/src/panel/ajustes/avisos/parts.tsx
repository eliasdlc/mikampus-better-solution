import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../ui/Icon.tsx';

// The small pieces of the Avisos page, as the mock `ajustes-avisos` draws them:
// a section head (18/24 title, one quiet line), a list card with hairlines
// between rows, and a row with an optional glyph. The shared Row is a 16/22
// title on a 60 px grid with a link mode; these rows also hold a key or a
// switch, so they are composed here around the same measures.

export function SectionHead({ id, title, meta }: { id: string; title: string; meta?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 px-1">
      <h2 id={id} className="m-0 text-lg leading-6 font-semibold">
        {title}
      </h2>
      {meta && <p className="text-pv-mute m-0 text-sm leading-5">{meta}</p>}
    </div>
  );
}

export function Section({ id, title, meta, children }: { id: string; title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2.5">
      <SectionHead id={id} title={title} meta={meta} />
      {children}
    </section>
  );
}

/** A card holding rows: 6 px by 20 (4 by 16 on the phone), a hairline between rows. */
export function ListCard({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul
      aria-label={label}
      className="bg-pv-sf m-0 flex list-none flex-col rounded-[var(--pv-r-card)] px-4 py-1 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:px-5 lg:py-1.5 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]"
    >
      {children}
    </ul>
  );
}

export function SettingRow({
  icon,
  title,
  meta,
  trailing,
}: {
  icon?: IconName;
  title: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <li
      className={`grid min-h-[60px] items-center gap-x-3 py-2.5 ${
        icon ? 'grid-cols-[20px_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto]'
      }`}
    >
      {icon && <Icon name={icon} className="text-pv-body mt-px size-5 self-start" />}
      <div className="min-w-0">
        <span className="block text-base leading-[22px] font-semibold">{title}</span>
        {meta && <span className="text-pv-body block text-sm leading-5">{meta}</span>}
      </div>
      {trailing ?? <span />}
    </li>
  );
}
