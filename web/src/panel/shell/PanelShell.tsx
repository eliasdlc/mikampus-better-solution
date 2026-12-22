import { useEffect, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  DESTINATIONS,
  activeDestination,
  destinationForKey,
  shouldHandleDestinationKey,
  type Destination,
} from '../rules.ts';
import { Icon } from '../ui/Icon.tsx';
import { ShellProvider, useShell } from './ShellContext.tsx';
import { SyncState } from './SyncState.tsx';
import { useCareerPercent } from './useCareerPercent.ts';

// The navigation of DESIGN.md. From 1024 px a 248 px sidebar on the chassis with
// no border; below it a floating bar of four labelled destinations. Settings and
// the sync state are outside the four: the foot of the sidebar, the top right on
// the phone. A pushed page keeps its parent active.

// The design folder's icon set has no magnifier (search is a command palette
// opened with Ctrl+K), so this one is drawn in the same line weight.
function SearchGlyph({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`size-5 shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden
    >
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </svg>
  );
}

function CareerPercent({ value }: { value: number | null }) {
  // Only when the data exists. It carries no color: it is a figure, not an alert.
  if (value == null) return null;
  return <span className="text-pv-mute font-mono text-xs leading-4 font-normal [font-stretch:75%]">{value} %</span>;
}

function SidebarItem({ dest, active, percent }: { dest: Destination; active: boolean; percent: number | null }) {
  const showPercent = dest.id === 'carrera' && percent != null;
  return (
    <Link
      to={dest.to}
      aria-current={active ? 'page' : undefined}
      aria-keyshortcuts={dest.key}
      className={`group flex min-h-11 items-center gap-3 rounded-[var(--pv-r-key)] px-3 text-[15px] leading-5 no-underline transition-colors duration-100 ${
        active
          ? 'bg-pv-sf text-pv-ink font-[650] shadow-[inset_0_0_0_1px_var(--pv-cardln)]'
          : 'text-pv-body hover:bg-pv-ink/[0.055] hover:text-pv-ink font-medium'
      }`}
    >
      <Icon name={dest.icon} duotone={active} className={`size-5 ${active ? 'text-pv-ac' : 'text-pv-mute'}`} />
      {dest.label}
      <span className="ml-auto flex items-center">
        {showPercent && (
          <span className="group-hover:hidden group-focus-visible:hidden">
            <CareerPercent value={percent} />
          </span>
        )}
        {/* aria-keyshortcuts on the link already says the key; read twice it is noise. */}
        <kbd
          aria-hidden
          className="bg-pv-sf2 text-pv-mute hidden min-w-[22px] rounded-md px-1.5 text-center font-mono text-xs leading-5 group-hover:block group-focus-visible:block"
        >
          {dest.key}
        </kbd>
      </span>
    </Link>
  );
}

function TabBarItem({ dest, active, percent }: { dest: Destination; active: boolean; percent: number | null }) {
  const showPercent = dest.id === 'carrera' && percent != null;
  return (
    <Link
      to={dest.to}
      aria-current={active ? 'page' : undefined}
      className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[var(--pv-r-tab)] text-xs leading-4 no-underline transition-[transform,background-color] duration-100 active:scale-[0.96] ${
        active ? 'bg-pv-bg text-pv-ink font-bold' : 'text-pv-mute font-semibold'
      }`}
    >
      <Icon name={dest.icon} duotone={active} className={`size-6 ${active ? 'text-pv-ac' : ''}`} />
      <span className="flex items-baseline gap-1">
        {dest.label}
        {showPercent && <span className="font-mono text-[11px] font-normal [font-stretch:75%]">{percent} %</span>}
      </span>
    </Link>
  );
}

/** Phone only: search, sync state and Ajustes, top right. */
export function ShellControls() {
  const { pathname } = useLocation();
  const { openSearch } = useShell();
  const inSettings = pathname === '/ajustes' || pathname.startsWith('/ajustes/');
  return (
    <div className="flex items-center lg:hidden print:hidden">
      <button
        type="button"
        onClick={openSearch}
        aria-label="Buscar"
        className="text-pv-body hover:bg-pv-ink/[0.055] grid size-11 place-items-center rounded-[var(--pv-r-key)]"
      >
        <SearchGlyph />
      </button>
      <SyncState variant="phone" />
      <Link
        to="/ajustes"
        aria-label="Ajustes"
        aria-current={inSettings ? 'page' : undefined}
        className={`hover:bg-pv-ink/[0.055] grid size-11 place-items-center rounded-[var(--pv-r-key)] ${inSettings ? 'text-pv-ac' : 'text-pv-body'}`}
      >
        <Icon name="ajustes" duotone={inSettings} />
      </Link>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { headerClaimed, openSearch } = useShell();
  const percent = useCareerPercent();
  const current = activeDestination(pathname);
  const inSettings = pathname === '/ajustes' || pathname.startsWith('/ajustes/');

  // Keys 1 to 4. Never while typing, never with a modifier (Ctrl+1 is a browser tab).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
      if (!shouldHandleDestinationKey({ key, ctrlKey, metaKey, altKey, shiftKey, target })) return;
      const dest = destinationForKey(event.key);
      if (!dest) return;
      event.preventDefault();
      navigate(dest.to);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  return (
    <div className="app-shell bg-pv-bg text-pv-ink min-h-full lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <a
        href="#contenido"
        className="bg-pv-ink text-pv-bg sr-only z-50 rounded-[var(--pv-r-key)] px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Saltar al contenido
      </a>

      {/* Desktop: the sidebar, on the chassis, no border. */}
      <aside className="hidden print:hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:gap-0.5 lg:self-start lg:overflow-y-auto lg:py-5 lg:pr-3 lg:pl-5">
        <Link
          to="/"
          className="font-display text-pv-ink mb-5 flex min-h-11 items-center rounded-[var(--pv-r-key)] px-3 text-[19px] leading-6 no-underline"
        >
          mikampus
        </Link>
        <nav aria-label="Secciones" className="flex flex-col gap-0.5">
          {DESTINATIONS.map((dest) => (
            <SidebarItem key={dest.id} dest={dest} active={current === dest.id} percent={percent} />
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-0.5">
          <button
            type="button"
            onClick={openSearch}
            className="text-pv-body hover:bg-pv-ink/[0.055] flex min-h-11 items-center gap-3 rounded-[var(--pv-r-key)] px-3 text-[15px] leading-5 font-medium"
          >
            <SearchGlyph className="text-pv-mute" />
            Buscar
            <kbd className="bg-pv-sf2 text-pv-mute ml-auto rounded-md px-1.5 font-mono text-xs leading-5">Ctrl K</kbd>
          </button>
          <SyncState variant="sidebar" />
          <Link
            to="/ajustes"
            aria-current={inSettings ? 'page' : undefined}
            className={`flex min-h-11 items-center gap-3 rounded-[var(--pv-r-key)] px-3 text-[15px] leading-5 no-underline transition-colors duration-100 ${
              inSettings
                ? 'bg-pv-sf text-pv-ink font-[650] shadow-[inset_0_0_0_1px_var(--pv-cardln)]'
                : 'text-pv-body hover:bg-pv-ink/[0.055] font-medium'
            }`}
          >
            <Icon name="ajustes" duotone={inSettings} className={inSettings ? 'text-pv-ac' : 'text-pv-mute'} />
            Ajustes
          </Link>
        </div>
      </aside>

      <div className="min-w-0">
        {/* Phone: a slim bar for screens that have no PageHeader yet. */}
        {!headerClaimed && (
          <div
            className="flex items-center justify-between gap-2 px-4 lg:hidden print:hidden"
            style={{ paddingTop: 'calc(0.5rem + var(--safe-top))' }}
          >
            <Link to="/" className="font-display text-pv-ink min-h-11 content-center text-[19px] leading-6 no-underline">
              mikampus
            </Link>
            <ShellControls />
          </div>
        )}
        <main
          id="contenido"
          tabIndex={-1}
          className="w-full max-w-[1240px] px-4 pt-3 pb-[calc(7.5rem+var(--safe-bottom))] outline-none print:max-w-none print:p-0 lg:pt-5 lg:pr-10 lg:pb-12 lg:pl-5"
        >
          {children}
        </main>
      </div>

      {/* Phone: the floating bar, 12 px from the edges, glass, one shadow. */}
      <nav
        aria-label="Secciones"
        className="bg-pv-glass fixed right-3 left-3 z-30 mx-auto grid max-w-[560px] grid-cols-4 gap-0.5 rounded-[var(--pv-r-bar)] p-1.5 shadow-[var(--pv-float)] backdrop-blur-[20px] backdrop-saturate-[1.6] lg:hidden print:hidden"
        style={{ bottom: 'calc(0.75rem + var(--safe-bottom))' }}
      >
        {DESTINATIONS.map((dest) => (
          <TabBarItem key={dest.id} dest={dest} active={current === dest.id} percent={percent} />
        ))}
      </nav>
    </div>
  );
}

export function PanelShell({ children, onSearch }: { children: ReactNode; onSearch: () => void }) {
  return (
    <ShellProvider onSearch={onSearch}>
      <Frame>{children}</Frame>
    </ShellProvider>
  );
}
