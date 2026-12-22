import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Academico } from '../../routes/Academico.tsx';
import { Aula } from '../../routes/Aula.tsx';
import { AulaEscondidas } from '../../routes/AulaEscondidas.tsx';
import { AulaMateria } from '../../routes/AulaMateria.tsx';
import { Horario } from '../../routes/Horario.tsx';

// What the old screens do and the Panel design does not draw: the whole week
// with its .ics and its print, the index with its simulator and goals, and the
// files and forums of a course. They stay as pushed pages of their destination,
// so rebuilding a screen never loses one. The new screen links to them.

function Kept({ back, label, children }: { back: string; label: string; children: ReactNode }) {
  return (
    <>
      <Link
        to={back}
        className="text-pv-body hover:text-pv-ink mb-2 inline-flex min-h-11 items-center rounded-[var(--pv-r-key)] text-[15px] font-semibold no-underline print:hidden"
      >
        Atrás a {label}
      </Link>
      {children}
    </>
  );
}

export function HoySemana() {
  return (
    <Kept back="/hoy" label="Hoy">
      <Horario />
    </Kept>
  );
}

export function HoyAula() {
  return (
    <Kept back="/hoy" label="Hoy">
      <Aula />
    </Kept>
  );
}

// It already carries its own way back to Aula.
export function HoyAulaEscondidas() {
  return <AulaEscondidas />;
}

export function NotasHistorial() {
  return (
    <Kept back="/notas" label="Notas">
      <Academico />
    </Kept>
  );
}

export function NotasCursoAula() {
  const { courseId } = useParams();
  return (
    <Kept back={`/notas/${courseId}`} label="la materia">
      <AulaMateria />
    </Kept>
  );
}
