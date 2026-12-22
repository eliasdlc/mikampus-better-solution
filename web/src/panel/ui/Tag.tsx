import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

// A tag says a state in words. Meaning never rides on color alone: it always
// carries a word, and a glyph when the state is serious. There is no red or
// amber tag: "frena tu inscripción" is ink on the surface tone, "Choca" is
// inverted ink.
export function Tag({
  children,
  tone = 'quiet',
  icon,
}: {
  children: ReactNode;
  tone?: 'quiet' | 'ink';
  icon?: IconName;
}) {
  const colors = tone === 'ink' ? 'bg-pv-ink text-pv-sf font-semibold' : 'bg-pv-sf2 text-pv-body font-medium';
  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-2 text-[13px] leading-5 whitespace-nowrap ${colors}`}>
      {icon && <Icon name={icon} className="size-3.5" />}
      {children}
    </span>
  );
}
