import { useEffect, useId, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth.tsx';
import { MainKey, QuietButton } from '../ui/Keys.tsx';
import { Sheet } from '../ui/Sheet.tsx';

// Small compositions Ajustes repeats, built from the Panel pieces: a group with
// its heading, a command to copy, a text field and the sheet to sign in again.

/** A heading of a section with its one quiet line, then its card. */
export function Group({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <div className="px-1">
        <h3 id={id} className="m-0 text-[17px] leading-[22px] font-semibold">
          {title}
        </h3>
        {hint && <p className="text-pv-mute m-0 mt-0.5 text-sm leading-5">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** A surface for a group of rows, the card without its header. */
export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`bg-pv-sf flex min-w-0 flex-col rounded-[var(--pv-r-card)] px-4 py-1.5 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:px-5 ${className}`}>
      {children}
    </div>
  );
}

/**
 * A command for the terminal, in mono, with a key that copies it. Where signing
 * in or restoring needs the terminal today, the page gives the exact line.
 */
export function Command({ command }: { command: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const id = window.setTimeout(() => setState('idle'), 2400);
    return () => window.clearTimeout(id);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setState('copied');
    } catch {
      setState('failed');
    }
  }
  return (
    <div className="bg-pv-bg flex min-h-12 min-w-0 items-center gap-2 rounded-[var(--pv-r-key)] pr-1 pl-3.5">
      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[13px] leading-5 whitespace-nowrap select-all">{command}</code>
      <QuietButton onClick={() => void copy()} aria-label={`Copiar el comando ${command}`}>
        {state === 'copied' ? 'Copiado' : state === 'failed' ? 'Selecciónalo' : 'Copiar'}
      </QuietButton>
      <span className="sr-only" aria-live="polite">
        {state === 'copied' ? 'Comando copiado' : state === 'failed' ? 'No pude copiarlo: selecciónalo y cópialo' : ''}
      </span>
    </div>
  );
}

/** A labeled text field on the Panel surface. */
export function Field({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  autoComplete = 'off',
  mono = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'password' | 'number';
  placeholder?: string;
  autoComplete?: string;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex flex-col gap-1.5 text-[15px] leading-[22px]">
      <span>{label}</span>
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        className={`bg-pv-bg text-pv-ink placeholder:text-pv-mute min-h-12 w-full rounded-[var(--pv-r-key)] border-0 px-3.5 text-base shadow-[inset_0_0_0_1.5px_var(--pv-mute)] ${mono ? 'font-mono text-[14px]' : ''}`}
      />
    </label>
  );
}

/** What a request answered, said in a line; a failure is an alert, never a color alone. */
export function Outcome({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <p role={ok ? 'status' : 'alert'} className={`m-0 text-[15px] leading-[22px] ${ok ? 'text-pv-body' : 'text-pv-ink font-semibold'}`}>
      {children}
    </p>
  );
}

/**
 * Sign in again: one password opens MiCampus and links the PVA, the same login
 * as the first time. It reaches MiCampus, so it only runs when the student asks.
 */
export function SignInSheet({ open, onClose, username }: { open: boolean; onClose: () => void; username: string | null }) {
  const { login } = useAuth();
  const queryClient = useQueryClient();
  const [user, setUser] = useState(username ?? '');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setUser(username ?? '');
      setPassword('');
      setError(null);
    }
  }, [open, username]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!user.trim() || !password || pending) return;
    setPending(true);
    setError(null);
    try {
      await login({ username: user.trim(), password });
      await queryClient.invalidateQueries();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude entrar.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Entrar otra vez">
      <form onSubmit={submit} className="flex flex-col gap-3.5">
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">
          Con tu contraseña de MiCampus entro otra vez y vuelvo a vincular la PVA. Se guarda donde dice Conexiones.
        </p>
        <Field label="Usuario" value={user} onChange={setUser} autoComplete="username" />
        <Field label="Contraseña" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
        {error && <Outcome ok={false}>{error}</Outcome>}
        <MainKey type="submit" disabled={!user.trim() || !password || pending}>
          {pending ? 'Entrando' : 'Entrar'}
        </MainKey>
      </form>
    </Sheet>
  );
}
