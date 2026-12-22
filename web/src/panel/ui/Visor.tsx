import type { ReactNode } from 'react';

// The sunken display: the signature of the screen. One per screen (the time that
// is left: Ahora, Hoy, Inscripción). The figure is Martian Mono at 87.5 % width,
// and it is the only depth on the page together with the main key.
// Radius 10 = 26 (the Ahora card) minus its 16 padding.
export function Visor({
  figure,
  caption,
  label,
}: {
  /** The figure itself, already formatted (`2 h 10 min`, `97 días`). */
  figure: string;
  /** One line under the figure, in body color. */
  caption?: ReactNode;
  /** Accessible name when the figure alone is not enough ("Tiempo que falta"). */
  label?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="bg-pv-sf2 flex flex-col gap-0.5 rounded-[var(--pv-r-visor)] px-3.5 py-3 shadow-[var(--pv-sunk)] lg:px-5 lg:py-4"
    >
      <span className="font-mono text-[34px] leading-10 font-semibold tracking-[-0.02em] lg:text-[44px] lg:leading-[52px]">
        {figure}
      </span>
      {caption && <span className="text-pv-body text-sm leading-5">{caption}</span>}
    </div>
  );
}
