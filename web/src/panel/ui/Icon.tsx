import { ICONS, type IconName } from './iconData.ts';

export type { IconName };

// Phosphor 2.1 at 256 units. `duotone` adds the 20 % fill layer: the active
// destination and the state glyphs use it, everything else is the line glyph.
// The color is `currentColor`, so the parent decides it (naranja only on
// selection, DESIGN.md). Decorative by default: pass `label` when the glyph is
// the only thing that says what a control does.
export function Icon({
  name,
  duotone = false,
  label,
  className = '',
}: {
  name: IconName;
  duotone?: boolean;
  label?: string;
  className?: string;
}) {
  const paths = duotone ? ICONS[name].duotone : ICONS[name].regular;
  // 20 px unless the caller sets a size: an SVG with no size fills its box, which
  // is how a color-only className turned a gear into a 160 px sprawl.
  const sized = /(^|\s)size-/.test(className) ? className : `size-5 ${className}`;
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      className={`shrink-0 ${sized}`}
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      focusable="false"
    >
      {paths.map((p, i) => (
        <path key={i} d={p.d} opacity={'opacity' in p ? p.opacity : undefined} />
      ))}
    </svg>
  );
}
