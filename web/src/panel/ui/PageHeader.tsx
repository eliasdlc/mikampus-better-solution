import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ShellControls } from '../shell/PanelShell.tsx';
import { useClaimHeader } from '../shell/ShellContext.tsx';
import { Icon } from './Icon.tsx';

// The header of a page. A pushed page (Dinero, Inscripción, a course) carries
// "Atrás", always the same word, to its parent. On the phone the header owns the
// top row and puts search, sync state and Ajustes on the right; on desktop those
// live in the sidebar. The title is the h1 of the page: Archivo 800 at 125 % width.
export function PageHeader({
  title,
  back,
  hint,
  actions,
}: {
  title: string;
  /** Where "Atrás" goes. Omit on the four destinations. */
  back?: { to: string };
  /** One quiet line under the title (freshness, a scope). */
  hint?: ReactNode;
  /** Keys that belong to the page, right side on desktop. */
  actions?: ReactNode;
}) {
  useClaimHeader();
  const heading = (
    <h1 className="font-display m-0 min-w-0 flex-1 text-2xl leading-7 text-balance lg:text-[28px] lg:leading-8">{title}</h1>
  );
  return (
    <header className="mb-5 flex flex-col gap-2 print:hidden">
      <div className="flex min-h-11 items-center gap-2" style={{ paddingTop: 'var(--safe-top)' }}>
        {back && (
          <Link
            to={back.to}
            className="text-pv-ink hover:bg-pv-ink/[0.055] -ml-2 inline-flex min-h-11 items-center gap-0.5 rounded-[var(--pv-r-key)] pr-2.5 pl-1 text-base font-semibold no-underline"
          >
            <Icon name="atras" />
            Atrás
          </Link>
        )}
        {/* A destination shares its row with the controls; under "Atrás" the title gets its own. */}
        {back ? <span className="flex-1" /> : heading}
        {actions && <div className="hidden items-center gap-2 lg:flex">{actions}</div>}
        <ShellControls />
      </div>
      {back && heading}
      {hint && <p className="text-pv-mute m-0 text-sm leading-5">{hint}</p>}
    </header>
  );
}
