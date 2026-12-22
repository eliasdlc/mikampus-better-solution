import type { Opens } from '../../../../src/shared/panel/career.ts';

/** `A`, `A y B`, `A, B y C`. */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

/** "Abre Ingeniería de software II, y por ella Calidad de software y Trabajo de grado." */
export function opensSentence(opens: Opens): string {
  const direct = `Abre ${joinNames(opens.direct)}`;
  if (opens.chain.length === 0) return `${direct}.`;
  return `${direct}, y por ${opens.direct.length === 1 ? 'ella' : 'ellas'} ${joinNames(opens.chain)}.`;
}
