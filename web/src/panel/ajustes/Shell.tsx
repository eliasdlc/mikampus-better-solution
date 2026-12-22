import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { fetchStatus } from '../../lib/api.ts';
import { Icon } from '../ui/Icon.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { PERMISSIONS_KEY, fetchPermissions } from './agentes/api.ts';
import { agentsLine } from './agentes/rules.ts';
import { fetchCards, fetchReading, fetchSync } from './api.ts';
import { fetchAvisos } from './avisos/api.ts';
import { Glyph, type GlyphName } from './glyphs.tsx';
import { accountState, avisosLine, cardsLine, connectionsLine, dataLine, type IndexLine } from './status.ts';

// The shell of Ajustes (DESIGN.md, "Ajustes (ronda 4)"). On the phone, an index
// whose sections open as pushed pages with "Atrás"; from 1024 px, the index on
// the left and the section on the right. A section is only its content: the
// shell draws the title, the index and the way back, so a section file never does.

export type Slug = 'conexiones' | 'agentes' | 'tarjetas' | 'avisos' | 'datos' | 'mas';

export const SECTIONS: { slug: Exclude<Slug, 'mas'>; title: string; glyph: GlyphName | 'conexion' }[] = [
  { slug: 'conexiones', title: 'Conexiones', glyph: 'conexion' },
  { slug: 'agentes', title: 'Agentes de IA', glyph: 'agente' },
  { slug: 'tarjetas', title: 'Tarjetas de Hoy', glyph: 'tablero' },
  { slug: 'avisos', title: 'Avisos', glyph: 'avisos' },
  { slug: 'datos', title: 'Mis datos', glyph: 'datos' },
];
const MORE = { slug: 'mas' as const, title: 'Más opciones' };

export function titleOf(slug: Slug): string {
  return slug === 'mas' ? MORE.title : SECTIONS.find((s) => s.slug === slug)!.title;
}

const WIDE = '(min-width: 1024px)';

export function useWideSettings(): boolean {
  const [wide, setWide] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia(WIDE).matches));
  useEffect(() => {
    const media = window.matchMedia(WIDE);
    const update = () => setWide(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return wide;
}

// Each line of the index says its state in words; the one that asks for
// something is bold. A line whose data did not arrive says what the section is.
function useIndexLines(): Record<Slug, IndexLine> {
  const now = new Date();
  const status = useQuery({ queryKey: ['agent-status'], queryFn: fetchStatus, retry: false });
  const sync = useQuery({ queryKey: ['ajustes', 'sync'], queryFn: fetchSync, retry: false });
  const reading = useQuery({ queryKey: ['ajustes', 'reading'], queryFn: fetchReading, retry: false });
  const cards = useQuery({ queryKey: ['ajustes', 'cards'], queryFn: fetchCards, retry: false });
  const permissions = useQuery({ queryKey: PERMISSIONS_KEY, queryFn: fetchPermissions, retry: false });
  const avisos = useQuery({ queryKey: ['avisos'], queryFn: fetchAvisos, retry: false });
  const pva = sync.data ? accountState(sync.data.sources, sync.data.pvaHold, 'pva') : null;
  const micampus = sync.data ? accountState(sync.data.sources, sync.data.hold, 'micampus') : null;
  return {
    conexiones: connectionsLine(pva, micampus, reading.data ?? null),
    agentes: agentsLine(permissions.data ?? null),
    tarjetas: cardsLine(cards.data ?? null),
    avisos: avisosLine(avisos.data?.settings ?? null),
    datos: dataLine(status.data?.backup ?? null, now),
    mas: { text: 'Tema, sesión, actualizaciones y diagnósticos', asks: false },
  };
}

function SectionIcon({ glyph, active }: { glyph: GlyphName | 'conexion'; active: boolean }) {
  const tone = active ? 'text-pv-ac' : 'text-pv-body';
  return glyph === 'conexion' ? (
    <Icon name="conexion" duotone={active} className={`mt-0.5 size-5 ${tone}`} />
  ) : (
    <Glyph name={glyph} className={`mt-0.5 size-5 ${tone}`} />
  );
}

/** The index: five sections in a card, then "Más opciones" as one quiet line. */
export function SettingsIndex({ current, wide }: { current: Slug | null; wide: boolean }) {
  const lines = useIndexLines();
  return (
    <nav aria-label="Apartados de Ajustes" className="flex flex-col gap-2">
      <ul className="bg-pv-sf m-0 flex list-none flex-col gap-0.5 rounded-[var(--pv-r-card)] p-1.5 shadow-[inset_0_0_0_1px_var(--pv-cardln)]">
        {SECTIONS.map((section) => {
          const active = wide && current === section.slug;
          const line = lines[section.slug];
          return (
            <li key={section.slug}>
              <Link
                to={`/ajustes/${section.slug}`}
                aria-current={active ? 'page' : undefined}
                className={`text-pv-ink grid min-h-[60px] grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-[18px] px-3.5 py-3 no-underline transition-colors duration-100 ${
                  active ? 'bg-pv-bg' : 'hover:bg-pv-ink/[0.055]'
                }`}
              >
                <SectionIcon glyph={section.glyph} active={active} />
                <span className="min-w-0">
                  <span className={`block text-base leading-[22px] ${active ? 'font-bold' : 'font-semibold'}`}>{section.title}</span>
                  <span className={`block text-sm leading-5 ${line.asks ? 'text-pv-ink font-semibold' : 'text-pv-body'}`}>{line.text}</span>
                </span>
                {!wide && <Glyph name="abrir" className="text-pv-body size-4 self-center" />}
              </Link>
            </li>
          );
        })}
      </ul>
      <Link
        to={`/ajustes/${MORE.slug}`}
        aria-current={wide && current === 'mas' ? 'page' : undefined}
        className={`flex min-h-11 items-center justify-between gap-3 rounded-[var(--pv-r-key)] px-5 text-[15px] leading-5 no-underline transition-colors duration-100 ${
          wide && current === 'mas' ? 'bg-pv-sf text-pv-ink font-semibold' : 'text-pv-body hover:bg-pv-ink/[0.055] hover:text-pv-ink'
        }`}
      >
        <span>
          {MORE.title}
          <span className="text-pv-mute sr-only lg:not-sr-only lg:block lg:text-sm">{lines.mas.text}</span>
        </span>
        {!wide && <Glyph name="abrir" className="size-4" />}
      </Link>
    </nav>
  );
}

/**
 * A section of Ajustes. Desktop: "Ajustes" as the page, the index beside the
 * section with its own heading. Phone: the section is a pushed page.
 */
export function SettingsPage({ slug, children }: { slug: Slug; children: ReactNode }) {
  const wide = useWideSettings();
  const title = titleOf(slug);
  if (!wide) {
    return (
      <>
        <PageHeader title={title} back={{ to: '/ajustes' }} />
        <div className="flex flex-col gap-6">{children}</div>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Ajustes" />
      <div className="grid grid-cols-[288px_minmax(0,1fr)] items-start gap-7">
        <SettingsIndex current={slug} wide />
        <section aria-labelledby="ajustes-seccion" className="flex min-w-0 flex-col gap-5">
          <h2 id="ajustes-seccion" className="font-display m-0 mt-1 text-[22px] leading-[27px]">
            {title}
          </h2>
          {children}
        </section>
      </div>
    </>
  );
}
