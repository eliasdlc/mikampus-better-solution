import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { dayOf } from '../ahora/time.ts';
import { moneyFromCents, relativeThenExact, sentence, shortDate } from '../format.ts';
import { CardLink } from '../ui/Card.tsx';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { pausedWords } from '../ui/paused.ts';
import { Tag } from '../ui/Tag.tsx';
import type { Card, CardKey } from './api.ts';
import { atWords, readAtLabel } from '../ahora/time.ts';
import { platformName, readingTag } from './Notices.tsx';

// The board of Hoy: Dinero, Inscripción, Trámites and Notas. The date orders it
// (the server does that), so what is due within 7 days is a big card with its
// days and the far ones fold into one line under "Más adelante". A card has no
// switch: which ones show is chosen in Ajustes. Every card is one link, whole.
//
// What a card's data does not say is said as unknown. Dinero and Trámites have
// no source yet in some installs: they draw their "sin dato" state and the shape
// they take when `summary` brings it.

const META: Record<CardKey, { title: string; to: string; glyph: IconName }> = {
  dinero: { title: 'Dinero', to: '/dinero', glyph: 'pago' },
  inscripcion: { title: 'Inscripción', to: '/inscripcion', glyph: 'hoy' },
  tramites: { title: 'Trámites pendientes', to: '/tramites', glyph: 'tramite' },
  notas: { title: 'Notas', to: '/notas', glyph: 'notas' },
};

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** `3 días`, `mañana`, `hoy` or `hace 2 días` for the figure of a card. */
export function daysFigure(days: number): string {
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  if (days < 0) return `hace ${-days} días`;
  return `${days} días`;
}

const VERDICT: Record<string, string> = {
  pide_subir: 'pide subir',
  justo: 'va justo, pasas',
  a_tu_ritmo: 'va a tu ritmo, pasas',
  ya_no_alcanza: 'ya no alcanza el mínimo',
  no_se_sabe: 'todavía no se sabe',
};

function Lines({ children }: { children: ReactNode }) {
  return <div className="text-pv-body flex flex-col gap-1 text-[15px] leading-[22px]">{children}</div>;
}

// What each card says in its own words, from its `summary`.
function Body({ card, today }: { card: Card; today: Date }): ReactNode {
  const summary = card.summary;
  switch (card.key) {
    case 'dinero': {
      const owed = num(summary.owed);
      if (owed === null) return <Lines>Sin dato: mikampus todavía no lee tus pagos. Míralos en MiCampus.</Lines>;
      const currency = str(summary.currency);
      const next = obj(summary.next);
      // The big figure is the next payment, because the days beside it are its
      // days: the whole debt next to "3 días" would read as all due in 3 days.
      const total = moneyFromCents(owed, currency);
      const nextAmount = next ? num(next.amount) : null;
      return (
        <>
          <span className="font-mono text-[22px] leading-7 font-semibold">{nextAmount === null ? total : moneyFromCents(nextAmount, currency)}</span>
          {next && (
            <Lines>
              <span>
                {str(next.label) ?? 'Próximo pago'}
                {nextAmount !== owed ? `; en total debes ${total}` : ''}
              </span>
            </Lines>
          )}
        </>
      );
    }
    case 'tramites': {
      const holds = Array.isArray(summary.holds) ? (summary.holds as unknown[]).map(obj).filter((h): h is Obj => h !== null) : [];
      const evaluations = obj(summary.evaluations);
      const pending = evaluations ? num(evaluations.pending) : null;
      if (holds.length === 0 && !pending) {
        // "Nothing owed" is said only when both readings say so.
        return <Lines>{evaluations ? 'No le debes ningún trámite a la universidad.' : 'Sin retenciones. mikampus todavía no lee la evaluación profesoral.'}</Lines>;
      }
      return (
        <>
          {holds.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {holds.slice(0, 3).map((hold, index) => (
                <li key={index} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base leading-[22px]">
                  <span className="font-semibold">{str(hold.title) ?? 'Retención'}</span>
                  {hold.blocksEnrollment === true && <Tag tone="ink" icon="falla">frena tu inscripción</Tag>}
                  {hold.blocksEnrollment === null && <Tag>MiCampus no dice si frena</Tag>}
                </li>
              ))}
            </ul>
          )}
          {evaluations && pending !== null && pending > 0 && (
            <Lines>
              <span>
                Te {pending === 1 ? 'falta' : 'faltan'} <strong className="text-pv-ink">{plural(pending, 'evaluación profesoral', 'evaluaciones profesorales')}</strong>
                {str(evaluations.dueAt) ? `; ${pending === 1 ? 'cierra' : 'cierran'} ${relativeThenExact(str(evaluations.dueAt), today)}, en MiCampus` : ''}
              </span>
            </Lines>
          )}
        </>
      );
    }
    case 'inscripcion': {
      const window = obj(summary.window);
      const blocking = num(summary.blockingHolds) ?? 0;
      const unknown = num(summary.unknownHolds) ?? 0;
      if (!window) return <Lines>Todavía no hay una cita de inscripción publicada.</Lines>;
      const start = str(window.startsAt);
      return (
        <Lines>
          <span>
            <strong className="text-pv-ink">{start ? `Tu cita: ${shortDate(dayOf(start) ?? start)}` : 'Cita sin fecha'}</strong>
            {blocking > 0 ? `; ${plural(blocking, 'retención la frena', 'retenciones la frenan')}` : unknown > 0 ? '; hay retenciones que MiCampus no dice si frenan' : ', sin retenciones'}
          </span>
        </Lines>
      );
    }
    case 'notas': {
      const worst = obj(summary.worst);
      const courses = num(summary.courses) ?? 0;
      if (!worst) return <Lines>{courses === 0 ? 'Todavía no hay materias con notas en la PVA.' : 'Ninguna materia pide atención.'}</Lines>;
      const standing = obj(worst.standing);
      const verdict = str(standing?.verdict) ?? 'no_se_sabe';
      const average = num(standing?.averagePct);
      const needed = num(standing?.neededPct);
      return (
        <>
          <span className="text-base leading-[22px]">
            <strong>{str(worst.name) ?? 'Una materia'}</strong> {VERDICT[verdict] ?? VERDICT.no_se_sabe}
          </span>
          {verdict === 'pide_subir' && average !== null && needed !== null && (
            <Lines>
              Llevas {Math.round(average)} % de lo evaluado; para pasar necesitas {Math.round(needed)} % en lo que falta.
            </Lines>
          )}
        </>
      );
    }
  }
}

/** What a card says when its data is not whole. */
function Condition({ card }: { card: Card }): ReactNode {
  if (card.state === 'paused' && !card.source?.readAt) return <Lines>{pausedWords()}</Lines>;
  if (card.state === 'first_time') return <Lines>Todavía no leí esto. En la próxima lectura aparece aquí.</Lines>;
  if (card.state === 'no_data' && card.key !== 'dinero') return <Lines>Sin dato: mikampus todavía no puede leer esto.</Lines>;
  return null;
}

/** A paused card opens the switch that paused it; the rest open their page. */
function destination(card: Card): string {
  return card.state === 'paused' ? '/ajustes/conexiones' : META[card.key].to;
}

function Figure({ card }: { card: Card }) {
  if (card.daysLeft === null) return null;
  return (
    <div className="flex shrink-0 flex-col items-end text-right">
      <span className="font-mono text-[30px] leading-[34px] font-semibold">{daysFigure(card.daysLeft)}</span>
      {card.dueAt && <span className="text-pv-mute text-sm leading-5">{shortDate(dayOf(card.dueAt))}</span>}
    </div>
  );
}

function SoonCard({ card, today }: { card: Card; today: Date }) {
  const { title } = META[card.key];
  const to = destination(card);
  const old = card.state === 'stale' && card.source ? readingTag(card.source.platform, card.source.readAt) : null;
  const stale = card.state === 'paused' ? 'En pausa' : old;
  const failed = card.state === 'failed' && card.source;
  const condition = Condition({ card });
  return (
    <CardLink to={to} title={title} meta={stale ? <Tag>{stale}</Tag> : <Icon name="abrir" />}>
      <span className="flex items-end justify-between gap-4">
        <span className="flex min-w-0 flex-col gap-2">
          {failed && card.source && (
            <span className="flex items-start gap-2 text-[15px] leading-[22px] font-semibold">
              <Icon name="falla" duotone className="mt-0.5 size-5" />
              <span>
                No pude leer {platformName(card.source.platform)}. {sentence(`Lo que ves es de ${atWords(readAtLabel(card.source.readAt) ?? 'antes')}`)}
              </span>
            </span>
          )}
          {condition ?? <Body card={card} today={today} />}
          {card.state === 'paused' && card.source?.readAt && (
            <Lines>{pausedWords(atWords(readAtLabel(card.source.readAt) ?? 'antes'))}</Lines>
          )}
        </span>
        <Figure card={card} />
      </span>
    </CardLink>
  );
}

function LaterRow({ card, today }: { card: Card; today: Date }) {
  const { title, glyph } = META[card.key];
  const to = destination(card);
  const enrolled = card.key === 'inscripcion' ? enrolledLine(card) : null;
  const text = enrolled ? enrolled : card.state === 'paused' ? 'en pausa, la apagaste en Ajustes' : card.state === 'first_time' || card.state === 'no_data' ? 'sin dato todavía' : laterLine(card, today);
  return (
    <Link
      to={to}
      className="text-pv-ink hover:bg-pv-ink/[0.055] grid min-h-11 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-[var(--pv-r-key)] px-1 py-2 no-underline"
    >
      <Icon name={glyph} className="text-pv-body size-5" />
      <span className="min-w-0 text-base leading-[22px]">
        <span className="font-semibold">{title}</span>
        <span className="text-pv-body">: {text}</span>
      </span>
      <span className="text-pv-mute flex items-center gap-1 text-sm leading-5">
        {card.daysLeft !== null && <span className="font-mono">{daysFigure(card.daysLeft)}</span>}
        <Icon name="abrir" />
      </span>
    </Link>
  );
}

/** Already enrolled in the next term: that is the news, whatever the window says. */
function enrolledLine(card: Card): string | null {
  const enrolled = obj(card.summary.enrolled);
  const term = enrolled ? str(enrolled.term) : null;
  if (!enrolled || !term) return null;
  const credits = num(enrolled.credits);
  return `lista para ${term.toLowerCase()}, ${credits === null ? plural(num(enrolled.courses) ?? 0, 'materia', 'materias') : plural(credits, 'crédito', 'créditos')}`;
}

function laterLine(card: Card, today: Date): string {
  const summary = card.summary;
  if (card.key === 'inscripcion') {
    const window = obj(summary.window);
    const start = window ? str(window.startsAt) : null;
    if (!start) return 'sin cita publicada';
    const blocking = num(summary.blockingHolds) ?? 0;
    return `${shortDate(dayOf(start) ?? start)}${blocking > 0 ? `, ${plural(blocking, 'retención', 'retenciones')}` : ', sin retenciones'}`;
  }
  if (card.dueAt) return relativeThenExact(card.dueAt, today);
  if (card.key === 'tramites') return summary.evaluations ? 'nada pendiente' : 'sin retenciones';
  if (card.key === 'notas') return 'ninguna materia pide atención';
  return 'al día';
}

export function Board({ soon, later, today }: { soon: Card[]; later: Card[]; today: Date }) {
  if (soon.length === 0 && later.length === 0) return null;
  return (
    <section aria-labelledby="board-title" className="flex flex-col gap-3">
      <h2 id="board-title" className="m-0 px-1 text-lg leading-6 font-semibold">
        Tablero
      </h2>
      {soon.length > 0 && (
        <div className="grid gap-4 min-[1100px]:grid-cols-2 [&>*:first-child:nth-last-child(odd)]:min-[1100px]:col-span-2">
          {soon.map((card) => (
            <SoonCard key={card.key} card={card} today={today} />
          ))}
        </div>
      )}
      {later.length > 0 && (
        <div className="bg-pv-sf flex flex-col gap-1 rounded-[var(--pv-r-card)] p-3 shadow-[inset_0_0_0_1px_var(--pv-cardln)]">
          <h3 className="text-pv-mute m-0 px-1 text-sm leading-5 font-semibold">Más adelante</h3>
          {later.map((card) => (
            <LaterRow key={card.key} card={card} today={today} />
          ))}
        </div>
      )}
      <p className="text-pv-mute m-0 px-1 text-sm leading-5">
        El orden lo pone la fecha. Para ocultar una tarjeta, ve a{' '}
        <Link to="/ajustes" className="text-pv-ink font-semibold underline underline-offset-2">
          Ajustes
        </Link>
        .
      </p>
    </section>
  );
}
