import { useEffect, useId, useState } from 'react';
import { Sheet } from '../../ui/Sheet.tsx';
import { MainKey } from '../../ui/Keys.tsx';
import { time as clock } from '../../format.ts';

// The hour of the digest. A native time field: the system picker on the phone,
// typing on the laptop, and the value is the `HH:MM` the agent keeps.
export function HourSheet({
  open,
  value,
  onClose,
  onSave,
  pending,
  error,
}: {
  open: boolean;
  value: string;
  onClose: () => void;
  onSave: (next: string) => void;
  pending: boolean;
  error: string | null;
}) {
  const [draft, setDraft] = useState(value);
  const id = useId();
  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(draft);

  return (
    <Sheet open={open} onClose={onClose} title="Hora del resumen">
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">
        Llega todos los días a esta hora, también los fines de semana. Si la laptop está dormida, llega al despertar
        si todavía es de mañana.
      </p>
      <label htmlFor={id} className="flex flex-col gap-1.5 text-[15px] leading-[22px]">
        <span>Hora</span>
        <input
          id={id}
          type="time"
          step={300}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="bg-pv-bg text-pv-ink min-h-12 w-full rounded-[var(--pv-r-key)] border-0 px-3.5 font-mono text-base shadow-[inset_0_0_0_1.5px_var(--pv-mute)]"
        />
      </label>
      {error && (
        <p role="alert" className="m-0 text-[15px] leading-[22px]">
          {error}
        </p>
      )}
      <MainKey disabled={!valid || pending} onClick={() => onSave(draft)}>
        {valid ? `Recibirlo a las ${clock(draft)}` : 'Elige una hora'}
      </MainKey>
    </Sheet>
  );
}
