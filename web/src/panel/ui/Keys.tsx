import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { matchesWord } from '../rules.ts';
import { Icon, type IconName } from './Icon.tsx';

// The keys of the instrument (DESIGN.md). One key per view is the main key, the
// only orange one and the only one with thickness: it sinks 2 px when pressed.
// Everything else is flat. Radius 12 (10 inside Ahora), never a pill.

type KeyTarget = { to?: string; href?: string };

type KeyProps = KeyTarget &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'> & {
    children: ReactNode;
    icon?: IconName;
    className?: string;
  };

const BASE =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--pv-r-key)] px-[18px] text-[15px] leading-5 font-semibold whitespace-nowrap no-underline transition-[transform,box-shadow,background-color] duration-100 ease-out disabled:cursor-not-allowed disabled:opacity-50';

// Renders a router link, an external anchor or a button, so a key that goes to
// MiCampus and a key that saves look and behave the same.
function Key({ base, to, href, icon, children, className = '', ...rest }: KeyProps & { base: string }) {
  const classes = `${base} ${className}`;
  const inner = (
    <>
      {icon && <Icon name={icon} className="-ml-1 size-5" />}
      {children}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={classes}>
        {inner}
      </Link>
    );
  }
  if (href) {
    return (
      <a href={href} className={classes} target="_blank" rel="noopener noreferrer">
        {inner}
      </a>
    );
  }
  const { type = 'button', ...button } = rest;
  return (
    <button type={type} className={classes} {...button}>
      {inner}
    </button>
  );
}

/** The main key: orange, with thickness. One per view. `large` is the one of Ahora. */
export function MainKey({ large = false, ...props }: KeyProps & { large?: boolean }) {
  return (
    <Key
      {...props}
      base={`${BASE} ${large ? '!min-h-[52px] !px-7 !text-[17px] min-[1100px]:!px-10' : ''} bg-pv-ac text-pv-on font-bold shadow-[0_3px_0_var(--pv-acdeep)] hover:brightness-95 active:translate-y-0.5 active:shadow-[0_1px_0_var(--pv-acdeep)]`}
    />
  );
}

/** Secondary key: flat, on the surface tone. */
export function SecondaryKey(props: KeyProps) {
  return <Key {...props} base={`${BASE} bg-pv-sf2 text-pv-ink hover:bg-pv-ink/10`} />;
}

/** Quiet button: no fill, for the second action next to a main key. */
export function QuietButton(props: KeyProps) {
  return <Key {...props} base={`${BASE} bg-transparent text-pv-ink hover:bg-pv-ink/[0.055]`} />;
}

/**
 * The red key (DESIGN.md, round 4). It lives in one place only: the key that
 * confirms something that cannot be undone. It is flat, and it stays disabled
 * until the student types the word, so it can never be hit by reflex.
 * The way out names what is kept ("Conservar la materia"), never "Cancelar".
 */
export function RedKey({
  word,
  label,
  prompt,
  onConfirm,
  pending = false,
  wayOut,
}: {
  word: string;
  label: string;
  /** What the field asks for, e.g. "Escribe BORRAR para confirmar". */
  prompt?: ReactNode;
  /** The key that keeps things as they are, beside the red one. */
  wayOut?: ReactNode;
  /** Gets what the student typed, so the server can check it too. */
  onConfirm: (typed: string) => void;
  pending?: boolean;
}) {
  const [typed, setTyped] = useState('');
  const id = useId();
  const ready = matchesWord(typed, word) && !pending;
  const key = (
    <button type="button" disabled={!ready} onClick={() => onConfirm(typed)} className={`${BASE} bg-pv-red text-pv-redon font-bold hover:brightness-90`}>
      {label}
    </button>
  );
  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className="flex flex-col gap-1.5 text-[15px] leading-[22px]">
        <span>{prompt ?? `Escribe ${word} para confirmar.`}</span>
        <input
          id={id}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="bg-pv-bg text-pv-ink min-h-12 w-full rounded-[var(--pv-r-key)] border-0 px-3.5 font-mono text-base shadow-[inset_0_0_0_1.5px_var(--pv-mute)]"
        />
      </label>
      {wayOut ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {key}
          {wayOut}
        </div>
      ) : (
        key
      )}
    </div>
  );
}
