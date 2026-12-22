import { AulaMateria } from '../../routes/AulaMateria.tsx';

// A course inside Notas (`/notas/:courseId`): its work, its grades and its
// feedback. The old course page covers it; it reads `courseId` from the route.
export function NotasCurso() {
  return <AulaMateria />;
}
