import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

// The card: a flat surface separated from the chassis by tone. No border in
// light, a 6 % hairline in dark (--pv-cardln). Radius 24 with padding 20 (16 on
// the phone), so what sits inside is the radius minus the padding.
const SURFACE =
  'bg-pv-sf flex min-w-0 flex-col gap-3.5 rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5';

export function Card({
  children,
  title,
  meta,
  className = '',
  as: Tag = 'section',
}: {
  children: ReactNode;
  /** Card title, 16/20 Archivo 600. */
  title?: string;
  /** Right-aligned metadata in the card header (freshness, a count). */
  meta?: ReactNode;
  className?: string;
  as?: 'section' | 'div' | 'article';
}) {
  return (
    <Tag className={`${SURFACE} ${className}`}>
      {(title || meta) && (
        <div className="flex min-h-6 items-center gap-2">
          {title && <h2 className="text-base leading-5 font-semibold">{title}</h2>}
          {meta && <span className="text-pv-mute ml-auto text-sm leading-5">{meta}</span>}
        </div>
      )}
      {children}
    </Tag>
  );
}

/**
 * A card that is one link, whole (A11): the entire surface is the target, with
 * hover and a visible focus ring. The title is the link's accessible name, so a
 * screen reader reads "Dinero" and not the whole card twice.
 */
export function CardLink({
  to,
  title,
  meta,
  children,
  className = '',
}: {
  to: string;
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={`${SURFACE} text-pv-ink no-underline transition-colors duration-100 hover:bg-[color-mix(in_oklab,var(--pv-sf),var(--pv-ink)_4%)] ${className}`}
    >
      <span className="flex min-h-6 items-center gap-2">
        <span className="text-base leading-5 font-semibold">{title}</span>
        {meta && <span className="text-pv-mute ml-auto text-sm leading-5">{meta}</span>}
      </span>
      {children}
    </Link>
  );
}
