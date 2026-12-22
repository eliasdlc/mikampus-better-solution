import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../../lib/api.ts';
import { MainKey, QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { Line, Lines } from './Parts.tsx';
import { addsLine, cartLines, courses, itemSeats, mainItems } from './reviewCopy.ts';
import { ClassRows, KeyRow, SeatsMark, Sunken } from './ReviewParts.tsx';
import { confirmEnroll, markSeen, useMadeReview, useRefreshReviews, useSendFate, type Ask, type Made, type Review as MadeReview } from './reviews.ts';

// "Esto cambia en MiCampus" (`/inscripcion/revisar`): the only place that
// enrolls. The server reads the cart and its seats now and gives back the exact
// list; confirming sends the id of that list and nothing else. It is worth 10
// minutes and once. Leaving never enrolls.

const HOME = '/inscripcion';

/** Counts on this side with the time the server said was left, never with its clock. */
export function useExpired(review: MadeReview | null | undefined): boolean {
  const [expired, setExpired] = useState<string | null>(null);
  useEffect(() => {
    if (!review) return;
    const id = window.setTimeout(() => setExpired(review.id), review.expiresInMs);
    return () => window.clearTimeout(id);
  }, [review]);
  return Boolean(review && expired === review.id);
}

export function ExpiredBox({ minutes, nothing }: { minutes: number; nothing: string }) {
  return (
    <>
      <Sunken icon="espera" lead={nothing}>
        Los cupos pudieron cambiar mientras tanto.
      </Sunken>
      <p className="text-pv-mute m-0 text-sm leading-5">Cada revisión vale {minutes} min y una sola vez.</p>
    </>
  );
}

/** The confirmation failed on the way and nothing proves yet whether it went out. */
export function UnknownFate() {
  return (
    <>
      <Sunken icon="espera" lead="No me llegó la respuesta.">
        Estoy preguntando si salió hacia MiCampus.
      </Sunken>
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">No lo envíes otra vez todavía: aquí te digo en cuanto lo sepa.</p>
    </>
  );
}

/** Why nothing was sent: the words of the refusal, or that the confirmation never arrived. */
export const refusalWords = (error: Error, note: string | null) =>
  note ?? (error instanceof ApiError && error.code && error.code !== 'error' ? error.message : 'Tu confirmación no llegó a enviarse a MiCampus.');

function CartDifference({ cart, onAsk }: { cart: Made['cart']; onAsk: (ask: Ask) => void }) {
  const lines = cartLines(cart);
  const entered = cart.extra.some((course) => course.entered);
  return (
    <>
      <p className="m-0 text-[15px] leading-[22px]">MiCampus inscribe todo lo que esté en el carrito, así que primero tiene que ser lo que quieres.</p>
      <Lines label="Lo que no coincide">
        {lines.map((line) => (
          <Line key={line.key} icon="falla" lead={line.lead}>
            {line.rest}
          </Line>
        ))}
      </Lines>
      <KeyRow>
        <MainKey onClick={() => onAsk({ mode: 'arrange' })}>Poner mi plan en el carrito</MainKey>
        {cart.rows > 0 && !entered && <QuietButton onClick={() => onAsk({ mode: 'asCart' })}>Revisar el carrito como está</QuietButton>}
      </KeyRow>
      <p className="text-pv-mute m-0 text-sm leading-5">Cambiar el carrito no inscribe nada. Después ves la lista exacta.</p>
    </>
  );
}

function ReviewList({ review, noSection, onConfirm, onBack }: { review: MadeReview; noSection: Made['cart']['noSection']; onConfirm: () => void; onBack: () => void }) {
  return (
    <>
      <p className="m-0 text-[15px] leading-[22px]">{addsLine(review)}</p>
      <ClassRows
        label="Lo que se agrega"
        rows={review.items.map((item) => ({
          key: item.classNbr,
          glyph: 'plus',
          title: item.title,
          section: item.section,
          practice: item.practice,
          meetings: item.meetings,
          trailing: <SeatsMark {...itemSeats(item)} />,
        }))}
      />
      {noSection.length > 0 && (
        <Lines>
          {noSection.map((course) => (
            <Line key={course.code} icon="aviso" lead={`${course.title} se queda fuera:`}>
              no tiene sección elegida.
            </Line>
          ))}
        </Lines>
      )}
      <Sunken lead="Nada más cambia:">
        no paga, no formaliza y no da de baja.
        <span className="mt-1.5 block">MiCampus contesta una por una; alguna puede no entrar. Esta revisión vale {review.lifeMinutes} min.</span>
      </Sunken>
      <KeyRow>
        <MainKey onClick={onConfirm}>Inscribir {courses(mainItems(review.items).length)}</MainKey>
        <QuietButton onClick={onBack}>Volver sin inscribir</QuietButton>
      </KeyRow>
    </>
  );
}

export function Review() {
  const navigate = useNavigate();
  const location = useLocation();
  const refresh = useRefreshReviews();
  // "Revisar e inscribir la 073" comes with its section; the rest, with the plan.
  const [ask, setAsk] = useState<Ask>((location.state as { ask?: Ask } | null)?.ask ?? { mode: 'plan' });
  const made = useMadeReview(ask);
  const review = made.data?.review ?? null;
  const timedOut = useExpired(review);
  const back = () => navigate(HOME, { replace: true });
  const send = useMutation({
    mutationFn: (id: string) => confirmEnroll(id),
    // Whatever happened, the page behind says it: entered, partly, or not known.
    onSettled: () => refresh(),
  });
  // One tap sends once: the second one of a double tap would come back refused
  // and hide what is happening. Closing the sheet does not stop the send, and
  // whoever left is not brought back.
  const tapped = useRef<string | null>(null);
  const confirm = (id: string) => {
    if (tapped.current === id) return;
    tapped.current = id;
    send.mutate(id, { onSuccess: back });
  };
  // The sheet already said why it stopped: the page behind does not repeat it.
  const read = () => {
    if (review && send.error instanceof ApiError && send.error.code === 'stopped') void markSeen(review.id).then(refresh, () => refresh());
  };
  const close = () => {
    read();
    back();
  };
  const again = () => {
    read();
    send.reset();
    if (ask.mode === 'plan') void made.refetch();
    else setAsk({ mode: 'plan' });
  };

  const refusal = send.error instanceof ApiError ? send.error : null;
  const expired = !send.isPending && (send.error ? refusal?.code === 'expired' : timedOut);
  const failure = made.error ?? (send.error && !expired ? send.error : null);
  const code = failure instanceof ApiError ? failure.code : null;
  const waits = code === 'busy' || code === 'uncertain';
  const { fate, note } = useSendFate(review?.id ?? null, waits ? null : send.error);
  const reading = made.isFetching;
  // It did go out: the page behind says what is known of it.
  useEffect(() => {
    if (fate !== 'sent') return;
    refresh();
    navigate(HOME, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fate]);

  let title = 'Esto cambia en MiCampus';
  let body;
  if (send.isPending && review) {
    title = 'Inscribiendo en MiCampus';
    body = (
      <>
        <Sunken icon="leyendo" lead={`Enviando ${courses(mainItems(review.items).length)}.`}>
          MiCampus contesta una por una y puede tardar un minuto.
        </Sunken>
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">Puedes cerrar esto: el envío sigue, y en Inscripción te digo qué contestó.</p>
      </>
    );
  } else if (reading) {
    title = 'Leyendo tu carrito';
    body = (
      <>
        <Sunken icon="leyendo" lead="Leo en MiCampus lo que se va a enviar y sus cupos de ahora.">
          Puede tardar un minuto. Todavía no cambia nada.
        </Sunken>
        <Skeleton lines={5} card={false} label="Cargando tu carrito" />
      </>
    );
  } else if (expired && review) {
    title = 'Esta revisión venció';
    body = (
      <>
        <ExpiredBox minutes={review.lifeMinutes} nothing="No se inscribió nada." />
        <KeyRow>
          <MainKey onClick={again}>Revisar otra vez</MainKey>
          <QuietButton onClick={back}>Volver sin inscribir</QuietButton>
        </KeyRow>
      </>
    );
  } else if (fate === 'reading' || fate === 'sent') {
    title = 'Todavía no sé si se envió';
    body = (
      <>
        <UnknownFate />
        <KeyRow>
          <MainKey onClick={back}>Volver a Inscripción</MainKey>
        </KeyRow>
      </>
    );
  } else if (failure) {
    const nothingLeft = code === 'empty' || code === 'already_in';
    title = waits ? 'Hay un envío sin terminar' : nothingLeft ? 'No hay nada que enviar' : made.error ? 'No pude preparar la revisión' : 'No se inscribió nada';
    body = (
      <>
        <Sunken icon={waits ? 'espera' : 'falla'}>{waits || made.error ? failure.message : refusalWords(failure, note)}</Sunken>
        <KeyRow>
          {waits || nothingLeft ? <MainKey onClick={back}>Volver a Inscripción</MainKey> : <MainKey onClick={again}>Revisar otra vez</MainKey>}
          {!waits && <SecondaryKey to="/inscripcion/materias">Cambiar materias</SecondaryKey>}
        </KeyRow>
      </>
    );
  } else if (review) {
    body = <ReviewList review={review} noSection={made.data!.cart.noSection} onConfirm={() => confirm(review.id)} onBack={back} />;
  } else if (made.data) {
    title = 'Tu carrito no es tu plan';
    body = <CartDifference cart={made.data.cart} onAsk={setAsk} />;
  }

  return (
    <Sheet open onClose={close} title={title}>
      <div aria-live="polite" className="flex flex-col gap-3.5">
        {body}
      </div>
    </Sheet>
  );
}
