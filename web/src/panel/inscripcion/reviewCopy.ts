// What Inscripción says about a send to MiCampus: before, after, and when it
// did not answer. Pure (scripts/test-panel-inscripcion-review-copy.mjs). It
// never says more than what MiCampus answered.
import { longDate, moneyFromCents, relativeThenExact, shortDate, time } from '../format.ts';
import { keepHour, listEs, sentence } from './copy.ts';
import type { DropFacts, Made, Review, ReviewItem, Reviews, ReviewState } from './reviews.ts';

export const courses = (n: number) => `${n} ${n === 1 ? 'materia' : 'materias'}`;
export const credits = (n: number | null) => (n === null ? 'créditos sin dato' : `${n} ${n === 1 ? 'crédito' : 'créditos'}`);

/** The courses of a review, without the second class of each. */
export const mainItems = (items: readonly ReviewItem[]) => items.filter((item) => !item.practice);

export function totalCredits(items: readonly { credits: number | null; practice?: boolean }[]): number | null {
  const own = items.filter((item) => !item.practice).map((item) => item.credits);
  return own.every((value) => value !== null) ? own.reduce<number>((sum, value) => sum + value!, 0) : null;
}

/** "Se agregan 5 materias, 21 créditos, a tu inscripción de 2027-2." */
export function addsLine(review: Pick<Review, 'items' | 'termLabel'>): string {
  const n = mainItems(review.items).length;
  return `${n === 1 ? 'Se agrega' : 'Se agregan'} ${courses(n)}, ${credits(totalCredits(review.items))}, a tu inscripción${review.termLabel ? ` de ${review.termLabel}` : ''}.`;
}

export type SendFate = 'nothing' | 'reading' | 'sent';
const PROVES_NOTHING_SENT = ['no_review', 'expired', 'changed', 'already_in', 'code', 'stopped'];

/** What a failed confirmation lets the page say: only a refusal, or the review read again, proves that nothing was sent. */
export function sendFate(code: string | null, state: ReviewState | undefined): SendFate {
  if (code && PROVES_NOTHING_SENT.includes(code)) return 'nothing';
  if (state === undefined) return 'reading';
  return ['open', 'expired', 'stopped', 'discarded'].includes(state) ? 'nothing' : 'sent';
}

/** Few seats is a tag; no live count says only what the cart said. */
export function itemSeats(item: Pick<ReviewItem, 'seats' | 'status'>): { few: boolean; text: string } {
  const open = item.seats?.open ?? null;
  if (item.status === 'waitlist') return { few: true, text: 'lista de espera' };
  // A closed section can still show open seats: full goes first.
  if (open === 0 || item.seats?.full || item.status === 'closed') return { few: true, text: 'llena' };
  if (open !== null && open > 0) return open <= 3 ? { few: true, text: open === 1 ? 'queda 1' : `quedan ${open}` } : { few: false, text: `${open} cupos` };
  return { few: false, text: item.status === 'open' ? 'con cupo' : 'cupos sin leer' };
}

const outOf = (review: Review) => {
  const out = new Set(review.items.filter((item) => item.outcome === 'out').map((item) => item.code));
  return mainItems(review.items).filter((item) => out.has(item.code));
};

/** What of the last send did not enter and is still not enrolled, until the student moves on. */
export function pendingOut(reviews: Reviews): ReviewItem[] {
  const { review } = reviews;
  if (!review || review.seen || !['done', 'reconciled'].includes(review.state)) return [];
  const enrolled = new Set(reviews.enrolled.courses.map((course) => course.code));
  return outOf(review).filter((item) => !enrolled.has(item.code));
}

export function partialTitle(review: Review): string {
  const total = mainItems(review.items).length;
  const out = outOf(review);
  const waiting = mainItems(review.items).filter((item) => item.outcome === 'waitlisted').length;
  const entered = total - out.length - waiting;
  const one = out.length === 1 ? `${out[0].title} ${review.items.some((item) => item.code === out[0].code && item.full) ? 'se llenó mientras confirmabas' : 'no entró'}` : null;
  if (entered === 0) return one ?? (waiting ? `No entraron ${out.length} de ${total}` : `No entró ninguna de las ${total}`);
  const count = `${entered === 1 ? 'Entró' : 'Entraron'} ${entered} de ${total}`;
  return one ? `${count}. ${one}` : count;
}

export function waitlistTitle(list: readonly { title: string }[]): string {
  return list.length === 1 ? `${list[0].title} está en lista de espera` : `${list.length} materias están en lista de espera`;
}

/** "La sección 072 tenía 2 cupos a las 8:01 a. m.; a las 8:03 a. m. MiCampus la dio por llena." */
export function outLine(item: ReviewItem, finishedAt: string | null, full: boolean): string {
  const name = `La sección ${item.section ?? item.classNbr}`;
  const at = finishedAt ? ` a las ${time(finishedAt)}` : '';
  if (!full) return `${name} no entró${at}.`;
  const seats = item.seats;
  const before = seats?.open && seats.at ? `tenía ${seats.open} ${seats.open === 1 ? 'cupo' : 'cupos'} a las ${time(seats.at)};${at} MiCampus la dio por llena` : `se llenó: MiCampus la dio por llena${at}`;
  return keepHour(sentence(`${name} ${before}`));
}

export function answerWord(item: Pick<ReviewItem, 'outcome' | 'full'>): string {
  if (item.outcome === 'in') return 'inscrita';
  if (item.outcome === 'waitlisted') return 'en lista de espera';
  if (item.outcome === 'out') return item.full ? 'llena, no entró' : 'no entró';
  return 'sin respuesta';
}

/** The difference between the cart and the plan, a line for each thing. */
export function cartLines(cart: Made['cart']): { key: string; lead: string; rest: string }[] {
  const name = (course: { title: string; section?: string | null }) => `${course.title}${course.section ? `, sección ${course.section}` : ''}`;
  return [
    ...cart.missing.map((course) => ({ key: `falta-${course.code}`, lead: `Falta ${name(course)}.`, rest: 'Está en tu plan y no en el carrito.' })),
    ...cart.extra.map((course) => ({
      key: `sobra-${course.classNbr}`,
      lead: `Sobra ${name(course)}.`,
      rest: course.entered ? 'Ya está inscrita y sigue en el carrito.' : course.waitlisted ? 'Ya está en lista de espera y sigue en el carrito.' : 'Está en el carrito y no en tu plan.',
    })),
    ...cart.noSection.map((course) => ({ key: `sin-${course.code}`, lead: `${course.title} no tiene sección.`, rest: 'No se puede enviar hasta que la elijas.' })),
  ];
}

export function waitingWords(waiting: NonNullable<Reviews['waiting']>, review: Review | null) {
  const n = review ? mainItems(review.items).length : 0;
  const drop = waiting.kind === 'drop';
  const what = drop ? `la baja de ${review?.items[0]?.title ?? 'la materia'}` : n === 1 ? 'tu materia' : `tus ${n} materias`;
  if (waiting.state === 'sending') {
    return {
      title: drop ? 'Dando de baja en MiCampus' : 'Inscribiendo en MiCampus',
      lead: `Le envié ${what}.`,
      rest: 'Contesta una por una y puede tardar un minuto.',
      next: 'Puedes salir de esta página: el envío sigue, y aquí te digo qué contestó.',
    };
  }
  return {
    title: drop ? 'No sé si se dio de baja' : n === 1 ? 'No sé si entró' : 'No sé si entraron',
    lead: `MiCampus no contestó después de recibir ${what}.`,
    rest: waiting.reading ? `Estoy leyendo tu horario para saber ${drop ? 'si sigue ahí' : n === 1 ? 'si quedó' : 'cuáles quedaron'}.` : sentence(review?.note ?? 'No pude leer tu horario'),
    next: waiting.reading ? 'No lo envíes otra vez todavía: te digo en cuanto lo lea.' : waiting.closable ? 'Hasta que lo lea, o lo cierres tú, no se envía nada más.' : 'Hasta que lo lea no se envía nada más.',
  };
}

export function enrolledTitle(n: number): string {
  return n === 1 ? 'Tu materia está inscrita' : `Tus ${n} materias están inscritas`;
}

/** The two steps that are left, with their dates only when MiCampus gave them. */
export function finishSteps(finish: Reviews['finish'], now: Date): { title: string; when: string; amount: string | null }[] {
  const { formalizeBy, payment } = finish;
  return [
    { title: 'Formalizar la inscripción', when: formalizeBy ? relativeThenExact(formalizeBy, now) : 'MiCampus no me dio la fecha.', amount: null },
    {
      title: payment ? `Pagar ${payment.label}` : 'Pagar',
      when: payment ? relativeThenExact(payment.dueOn, now) : 'El monto y la fecha los ves en MiCampus.',
      amount: payment ? moneyFromCents(payment.cents, payment.currency) : null,
    },
  ];
}

const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

/**
 * What a drop leaves in the record, by date: only the dates MiCampus gives for
 * this class. `here` is the stage of today; what already passed is left out.
 */
export function recordStages(facts: Pick<DropFacts, 'deadlines' | 'today' | 'level'>): { title: string; text: string; here: boolean }[] {
  const { deadlines, today, level } = facts;
  if (!deadlines) return [];
  const { deleteBy, retainBy, penaltyFrom } = deadlines;
  const until = (day: string) => `Estás aquí; cambia ${day === today ? 'mañana' : `el ${shortDate(dayAfter(day))}`}.`;
  const stages: { title: string; text: string; here: boolean }[] = [];
  if (deleteBy && deleteBy >= today) stages.push({ title: `Hasta el ${shortDate(deleteBy)}: nada`, text: level === 'delete' ? until(deleteBy) : 'La materia se borra de tu récord.', here: level === 'delete' });
  if (retainBy && retainBy >= today) {
    const here = level === 'retain';
    stages.push({ title: `Hasta el ${shortDate(retainBy)}: aparece como retirada`, text: `MiCampus lo llama “dropped”.${here ? ` ${until(retainBy)}` : ''}`, here });
  }
  if (penaltyFrom) stages.push({ title: `Desde el ${shortDate(penaltyFrom)}: con penalidad`, text: `MiCampus no explica cuál.${level === 'penalty' ? ' Estás aquí.' : ''}`, here: level === 'penalty' });
  return stages;
}

/** "El cupo se pierde. Quedan 0 libres: ..." */
export function seatLostLine(seats: DropFacts['seats']): string {
  const open = seats?.full ? 0 : seats?.open ?? null;
  if (open === null) return 'No sé cuántos quedan libres: si te arrepientes, puede que no vuelvas a entrar.';
  if (open === 0) return 'Quedan 0 libres: si te arrepientes, puede que no vuelvas a entrar.';
  return `${open === 1 ? 'Queda 1 libre' : `Quedan ${open} libres`} ahora: si se llenan, no vuelves a entrar.`;
}

export function creditsLine({ before, after }: DropFacts['credits']): string {
  return before === null || after === null ? 'Bajan tus créditos.' : `Bajas de ${before} a ${after} créditos.`;
}

/** "Miércoles 12 de mayo. Plazos leídos hoy, 7:32 p. m., de MiCampus." */
export function dropHint(facts: Pick<DropFacts, 'today' | 'deadlines'>, readWhen: string | null): string {
  const day = longDate(facts.today);
  return `${day[0].toUpperCase()}${day.slice(1)}. ${facts.deadlines && readWhen ? keepHour(`Plazos leídos ${readWhen}, de MiCampus.`) : 'Todavía no he leído los plazos de esta clase.'}`;
}

/** What an agent left prepared. */
export function preparedLine(item: Reviews['agents'][number]): string {
  const names = listEs(item.courses.map((course) => course.title));
  if (item.kind === 'drop') return `Quiere dar de baja ${names || 'una materia'}.`;
  return item.courses.length ? `Quiere inscribir ${names}.` : 'Quiere inscribir lo que hay en tu carrito de MiCampus.';
}
