import { useState, type ReactNode } from 'react';
import { Glyph } from '../hoy/Glyph.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MainKey, QuietButton } from '../ui/Keys.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Visor } from '../ui/Visor.tsx';
import type { ActiveFocus, DoneFocus } from './api.ts';
import { fullTitle, safeUrl, whenLine, type Task } from './tasks.ts';
import { atWords, clockOf, duration } from './time.ts';

// The card of Ahora: one task with its first step and the time left, then the
// two states after it (En curso, Listo). The radius is 26 on the phone and 38 on
// desktop, so the sunken display and the keys inside sit at 10.
//
// "Listo" is a mark in mikampus. It never submits anything, and while the task
// still has a submission pending the screen says so in words.

const SHELL =
  'bg-pv-sf flex min-w-0 flex-col gap-4 rounded-[var(--pv-r-now)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] [--pv-r-key:10px] min-[1100px]:gap-5 min-[1100px]:rounded-[38px] min-[1100px]:p-7';
const TITLE = 'font-display m-0 text-[26px] leading-[30px] text-balance min-[1100px]:text-[44px] min-[1100px]:leading-[48px]';
const LABEL = 'text-pv-mute m-0 text-sm leading-5 font-semibold';

const CAPTION: Record<Task['kind'], string> = {
  due: 'quedan para entregar',
  quiz: 'quedan para que cierre',
  rescue: 'quedan para rescatarla',
};

export const minutesUntil = (task: Task, now: number): number => Math.ceil((Date.parse(task.at) - now) / 60_000);

function OpenInPva({ url }: { url: string | null }) {
  const link = safeUrl(url);
  if (!link) return null;
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className="text-pv-ink font-semibold underline underline-offset-2">
      Abrir en la PVA
    </a>
  );
}

function SubmissionNote({ task, lead }: { task: Task | null; lead: string }) {
  if (!task) return null;
  return (
    <p className="text-pv-body m-0 text-[15px] leading-[22px]">
      {lead} <OpenInPva url={task.url} />
    </p>
  );
}

// ── The task, not started ───────────────────────────────────────────────────

function TaskBlock({ task, today, now, onStart, onChoose, compact = false }: {
  task: Task;
  today: string;
  now: number;
  onStart: (task: Task) => void;
  onChoose?: () => void;
  compact?: boolean;
}) {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h2 className={compact ? 'font-display m-0 text-[22px] leading-[27px] text-balance min-[1100px]:text-[28px] min-[1100px]:leading-8' : TITLE}>{fullTitle(task)}</h2>
        <p className="text-pv-mute m-0 text-sm leading-5">{whenLine(task, today)}</p>
      </div>
      <div className="flex flex-col gap-1">
        <p className={LABEL}>Primer paso</p>
        <p className="m-0 text-lg leading-[26px] min-[1100px]:text-xl min-[1100px]:leading-7">{task.firstStep}.</p>
      </div>
      {!compact && <Visor label="Tiempo que falta" figure={duration(minutesUntil(task, now))} caption={CAPTION[task.kind]} />}
      <div className="flex flex-wrap items-center gap-2">
        <MainKey large={!compact} onClick={() => onStart(task)}>{task.keyLabel}</MainKey>
        {onChoose && <QuietButton onClick={onChoose}>Elegir otra</QuietButton>}
      </div>
    </>
  );
}

// ── In progress ─────────────────────────────────────────────────────────────

function InProgress({ active, task, now, busy, onFinish, onLater }: {
  active: ActiveFocus;
  task: Task | null;
  now: number;
  busy: boolean;
  onFinish: () => void;
  onLater: () => void;
}) {
  const elapsed = Math.max(0, Math.floor((now - Date.parse(active.startedAt)) / 60_000));
  const left = task ? `; vence en ${duration(minutesUntil(task, now))}` : '';
  return (
    <>
      <p className="m-0 flex items-center gap-2 text-sm leading-5 font-semibold">
        <span aria-hidden className="bg-pv-ink size-2 rounded-full" />
        En curso desde {atWords(clockOf(active.startedAt))}
      </p>
      <h2 className={TITLE}>{active.title}</h2>
      <Visor label="Tiempo que llevas" figure={duration(elapsed)} caption={`llevas${left}`} />
      <div className="flex flex-wrap items-center gap-2">
        <MainKey large onClick={onFinish} disabled={busy}>
          Listo
        </MainKey>
        <QuietButton onClick={onLater} disabled={busy}>
          Dejarlo para después
        </QuietButton>
      </div>
      <SubmissionNote task={task} lead="Listo es solo una marca en mikampus: no entrega la tarea. Entrégala en la PVA:" />
      <p className="text-pv-mute m-0 text-sm leading-5">Si cierras mikampus, el tiempo sigue y lo retomo aquí.</p>
    </>
  );
}

// ── Done ────────────────────────────────────────────────────────────────────

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="flex items-center gap-3">
      <span aria-hidden className="flex gap-1">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`h-1.5 w-16 rounded-full ${i < done ? 'bg-pv-ink' : 'bg-pv-sf2'}`} />
        ))}
      </span>
      <span className="text-pv-body text-sm leading-5">
        {done} de {total} {total === 1 ? 'tarea' : 'tareas'} de hoy, {done === 1 ? 'hecha' : 'hechas'}
      </span>
    </div>
  );
}

function Finished({ done, task, progress, next, today, now, busy, onUndo, onStart, onChoose }: {
  done: DoneFocus;
  /** The task that was marked, if it is still pending in the PVA. */
  task: Task | null;
  progress: { done: number; total: number } | null;
  next: Task | null;
  today: string;
  now: number;
  busy: boolean;
  onUndo: () => void;
  onStart: (task: Task) => void;
  onChoose?: () => void;
}) {
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="bg-pv-ink text-pv-sf grid size-10 shrink-0 place-items-center rounded-full">
          <Icon name="hecho" className="size-6" />
        </span>
        <h2 className="font-display m-0 text-[22px] leading-[27px] text-balance min-[1100px]:text-[28px] min-[1100px]:leading-8">Listo: {done.title}</h2>
      </div>
      <p className="m-0 text-base leading-6">
        Te tomó <strong>{duration(done.minutes)}</strong>.
      </p>
      {progress && <Progress {...progress} />}
      <SubmissionNote task={task} lead={`${done.title} sigue sin entregarse en la PVA; Listo es solo una marca en mikampus.`} />
      <div>
        <QuietButton onClick={onUndo} disabled={busy} className="-ml-[18px]">
          Deshacer
        </QuietButton>
      </div>
      <hr className="bg-pv-sf2 m-0 h-px border-0" />
      {next ? (
        <>
          <p className={LABEL}>Lo siguiente</p>
          <TaskBlock task={next} today={today} now={now} onStart={onStart} onChoose={onChoose} compact />
        </>
      ) : (
        <p className="text-pv-body m-0 text-base leading-6">No te queda nada pendiente con fecha. Lo que llegue, aparece aquí.</p>
      )}
    </>
  );
}

// ── Elegir otra ─────────────────────────────────────────────────────────────

function Choose({ open, onClose, current, others, today, onPick }: {
  open: boolean;
  onClose: () => void;
  current: Task | null;
  others: Task[];
  today: string;
  onPick: (task: Task) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Elegir otra">
      <p className="text-pv-body m-0 text-sm leading-5">{others.length === 1 ? 'La que sigue' : `Las ${others.length} que siguen`}, en orden. Lo demás está en Hoy.</p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {others.map((task) => (
          <li key={task.key}>
            <button
              type="button"
              onClick={() => onPick(task)}
              className="bg-pv-sf2 hover:bg-pv-ink/10 flex min-h-14 w-full items-start gap-3 rounded-[var(--pv-r-key)] px-3 py-2.5 text-left"
            >
              <Glyph name={task.kind === 'quiz' ? 'cuestionario' : task.kind === 'rescue' ? 'rescate' : 'entrega'} className="mt-0.5 size-5" />
              <span className="min-w-0">
                <span className="block text-base leading-[22px] font-semibold">{fullTitle(task)}</span>
                <span className="text-pv-body block text-sm leading-5">{whenLine(task, today)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {current && (
        <div>
          <QuietButton onClick={onClose}>Seguir con {fullTitle(current)}</QuietButton>
        </div>
      )}
    </Sheet>
  );
}

export type NowCardProps = {
  mode: 'idle' | 'curso' | 'listo';
  today: string;
  now: number;
  busy: boolean;
  current: Task | null;
  others: Task[];
  active: ActiveFocus | null;
  activeTask: Task | null;
  lastDone: DoneFocus | null;
  doneTask: Task | null;
  progress: { done: number; total: number } | null;
  onStart: (task: Task) => void;
  onFinish: () => void;
  onUndo: () => void;
  onChoose: (task: Task) => void;
  empty: ReactNode;
};

export function NowCard(props: NowCardProps) {
  const [choosing, setChoosing] = useState(false);
  const { mode, current, others } = props;
  const openChoice = others.length > 0 ? () => setChoosing(true) : undefined;

  let body: ReactNode;
  if (mode === 'curso' && props.active) {
    body = (
      <InProgress active={props.active} task={props.activeTask} now={props.now} busy={props.busy} onFinish={props.onFinish} onLater={props.onUndo} />
    );
  } else if (mode === 'listo' && props.lastDone) {
    body = (
      <Finished
        done={props.lastDone}
        task={props.doneTask}
        progress={props.progress}
        next={current}
        today={props.today}
        now={props.now}
        busy={props.busy}
        onUndo={props.onUndo}
        onStart={props.onStart}
        onChoose={openChoice}
      />
    );
  } else if (current) {
    body = <TaskBlock task={current} today={props.today} now={props.now} onStart={props.onStart} onChoose={openChoice} />;
  } else {
    return <>{props.empty}</>;
  }
  return (
    <>
      <section aria-label="Lo que haces ahora" className={SHELL}>
        {body}
      </section>
      <Choose
        open={choosing}
        onClose={() => setChoosing(false)}
        current={current}
        others={others}
        today={props.today}
        onPick={(task) => {
          setChoosing(false);
          props.onChoose(task);
        }}
      />
    </>
  );
}
