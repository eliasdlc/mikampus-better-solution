import { useId } from 'react';

// A switch for settings only: no card carries one. The track is 999, the knob is
// 27 (31 minus 2 x 2). On is the orange track (selection); off is the surface
// tone with a ring so it still reads on a card.
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const descId = useId();
  return (
    <div className="flex min-h-14 items-center gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        <span className="block text-base leading-[22px] font-semibold">{label}</span>
        {description && (
          <span id={descId} className="text-pv-body block text-sm leading-5">
            {description}
          </span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-describedby={description ? descId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-100 disabled:opacity-50 ${
          checked ? 'bg-pv-ac' : 'bg-pv-sf2 shadow-[inset_0_0_0_1.5px_var(--pv-mute)]'
        }`}
      >
        <span
          aria-hidden
          className={`absolute top-0.5 left-0.5 size-[27px] rounded-full bg-[var(--pv-sf)] shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-transform duration-100 ${
            checked ? 'translate-x-5' : ''
          }`}
        />
        {/* The 44 px target is the row; the button keeps the iOS size. */}
      </button>
    </div>
  );
}
