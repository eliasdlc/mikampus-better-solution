import type { ReactNode } from 'react';
import { sentence } from '../format.ts';
import { Icon, type IconName } from './Icon.tsx';
import { SecondaryKey } from './Keys.tsx';
import { pausedWords } from './paused.ts';

// The four states every card and page has besides "loaded" (A07). Each one says
// what is true and what the student can do next; none of them apologizes, uses a
// spinner or leans on color. Loading is Skeleton.

function Block({
  icon,
  title,
  children,
  action,
  ring = false,
}: {
  icon: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  /** The failure ring (ink, 1.5 px): a failure is a card with a glyph and words, never red or amber. */
  ring?: boolean;
}) {
  return (
    <div
      role={ring ? 'alert' : 'status'}
      className={`bg-pv-sf flex flex-col gap-3 rounded-[var(--pv-r-card)] p-4 lg:p-5 ${
        ring ? 'shadow-[inset_0_0_0_1.5px_var(--pv-ink)]' : 'shadow-[inset_0_0_0_1px_var(--pv-cardln)]'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <Icon name={icon} className="mt-px size-5" duotone={ring} />
        <div className="min-w-0">
          <p className="m-0 text-[17px] leading-[22px] font-semibold">{title}</p>
          {children && <div className="text-pv-body mt-1 text-[15px] leading-[22px]">{children}</div>}
        </div>
      </div>
      {action && <div className="flex flex-wrap items-center gap-2 pl-[30px]">{action}</div>}
    </div>
  );
}

/** Nothing here yet, and the next step. "No le debes ningún trámite a la universidad". */
export function EmptyState({ title, next, action }: { title: string; next?: ReactNode; action?: ReactNode }) {
  return (
    <Block icon="vacio" title={title} action={action}>
      {next}
    </Block>
  );
}

/** No connection: say what is shown and when it was read. */
export function OfflineState({ readAt, action }: { readAt?: string; action?: ReactNode }) {
  return (
    <Block icon="sinred" title="Sin conexión con mikampus" action={action}>
      {readAt ? sentence(`Lo que ves es de ${readAt}`) : 'Todavía no hay nada guardado para mostrar.'}
    </Block>
  );
}

/**
 * The student turned this reading off: what is shown is what was saved before,
 * said with the words of the board of Hoy, with the way to the switch.
 */
export function PausedState({ readAt }: { readAt?: string }) {
  return (
    <Block icon="espera" title="En pausa" action={<SecondaryKey to="/ajustes/conexiones">Ir a Conexiones</SecondaryKey>}>
      {pausedWords(readAt)}
    </Block>
  );
}

/**
 * One source failed and the rest is fine: the old data stays and carries its
 * label (`PVA, 11:05`), the failure is named, and the fix is one key.
 */
export function PartialFailure({
  source,
  readAt,
  detail,
  action,
}: {
  source: string;
  readAt?: string;
  detail?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Block icon="falla" title={`No pude leer ${source}`} action={action} ring>
      {readAt ? `${sentence(`Lo que ves de ${source} es de ${readAt}`)} ` : null}
      {detail}
    </Block>
  );
}

/** First time: what this is and the one thing to do to start. */
export function FirstTime({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <Block icon="ahora" title={title} action={action}>
      {children}
    </Block>
  );
}
