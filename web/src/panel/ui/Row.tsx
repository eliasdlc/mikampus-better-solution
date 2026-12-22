import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon, type IconName } from './Icon.tsx';

// A list is a stack of rows with a hairline between them (never a rule to the
// screen edge): the line is the top shadow of every row after the first.
export function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
      {children}
    </ul>
  );
}

export function Row({
  icon,
  title,
  meta,
  trailing,
  to,
  muted = false,
}: {
  icon?: IconName;
  title: ReactNode;
  /** The second line: when, where, why. */
  meta?: ReactNode;
  /** Right side: a time, a figure, a tag. Mono if it is a number. */
  trailing?: ReactNode;
  /** Makes the whole row a link. */
  to?: string;
  /** A past item reads quieter. */
  muted?: boolean;
}) {
  const body = (
    <>
      {icon && <Icon name={icon} className="text-pv-body mt-0.5 size-5" />}
      <span className="min-w-0">
        <span className={`block text-base leading-[22px] font-semibold ${muted ? 'text-pv-mute' : ''}`}>{title}</span>
        {meta && <span className="text-pv-body block text-sm leading-5">{meta}</span>}
      </span>
      {trailing && <span className="text-pv-body self-center text-sm leading-5">{trailing}</span>}
    </>
  );
  const layout = `grid min-h-[60px] ${icon ? 'grid-cols-[20px_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto]'} items-start gap-x-3 py-2.5`;
  return (
    <li>
      {to ? (
        <Link to={to} className={`${layout} text-pv-ink no-underline hover:bg-pv-ink/[0.055]`}>
          {body}
        </Link>
      ) : (
        <div className={layout}>{body}</div>
      )}
    </li>
  );
}
