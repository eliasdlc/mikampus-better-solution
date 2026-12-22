// The Panel's small rules, pure so a test can pin them (scripts/test-panel-format.mjs).
// Anything the shell or a piece decides from a path, a key or a typed word lives
// here and not inside a component.

import type { IconName } from './ui/iconData.ts';

export type DestinationId = 'ahora' | 'hoy' | 'notas' | 'carrera';

export type Destination = {
  id: DestinationId;
  to: string;
  label: string;
  /** The number key that goes there (1 to 4). */
  key: string;
  icon: IconName;
  /** Pushed pages that keep this destination active and answer "Atrás" to it. */
  children: readonly string[];
};

// Four fixed destinations decide faster than five (LEY-01). Dinero, Inscripción
// and Trámites are cards of Hoy that open as pushed pages; the history of
// changes opens from "Desde ayer" in Ahora. Settings is not one of the four.
export const DESTINATIONS: readonly Destination[] = [
  { id: 'ahora', to: '/', label: 'Ahora', key: '1', icon: 'ahora', children: ['/cambios'] },
  { id: 'hoy', to: '/hoy', label: 'Hoy', key: '2', icon: 'hoy', children: ['/dinero', '/inscripcion', '/tramites'] },
  { id: 'notas', to: '/notas', label: 'Notas', key: '3', icon: 'notas', children: [] },
  { id: 'carrera', to: '/carrera', label: 'Carrera', key: '4', icon: 'carrera', children: [] },
];

function startsAtSegment(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

/** The destination a path belongs to, or null (Ajustes, unknown). */
export function activeDestination(pathname: string): DestinationId | null {
  if (pathname === '/') return 'ahora';
  for (const d of DESTINATIONS) {
    if (d.to !== '/' && startsAtSegment(pathname, d.to)) return d.id;
    if (d.children.some((child) => startsAtSegment(pathname, child))) return d.id;
  }
  return null;
}

/** A page that is not one of the four destinations itself: it carries "Atrás". */
export function isPushedPage(pathname: string): boolean {
  return !DESTINATIONS.some((d) => d.to === pathname);
}

export function destinationForKey(key: string): Destination | null {
  return DESTINATIONS.find((d) => d.key === key) ?? null;
}

type KeyEventLike = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  target: { tagName?: string; isContentEditable?: boolean } | null;
};

/**
 * Keys 1 to 4 go to a destination, but never while the student is typing and
 * never when a modifier is held (Ctrl+1 is the browser's own tab shortcut).
 */
export function shouldHandleDestinationKey(event: KeyEventLike): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (!destinationForKey(event.key)) return false;
  const tag = event.target?.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
  if (event.target?.isContentEditable) return false;
  return true;
}

/** True when what was typed is exactly the word. Case matters: it is a deliberate act. */
export function matchesWord(typed: string, word: string): boolean {
  return word.length > 0 && typed.trim() === word;
}

/** A skeleton that appears for a fast load is a flash; it waits this long first. */
export const SKELETON_DELAY_MS = 300;
