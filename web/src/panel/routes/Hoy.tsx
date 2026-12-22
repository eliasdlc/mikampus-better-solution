import { NavLink } from 'react-router-dom';
import { Horario } from '../../routes/Horario.tsx';
import { Aula } from '../../routes/Aula.tsx';
import { AulaEscondidas } from '../../routes/AulaEscondidas.tsx';

// Hoy (`/hoy`): what is left today. Two old screens cover it until it is redone:
// the schedule (default) and the PVA work list, which used to be a destination of
// its own. A plain link row switches between them so nothing is unreachable.
function Covering() {
  const link = ({ isActive }: { isActive: boolean }) =>
    `inline-flex min-h-11 items-center rounded-[var(--pv-r-key)] px-4 text-[15px] font-semibold no-underline ${
      isActive ? 'bg-pv-sf text-pv-ink' : 'text-pv-body hover:bg-pv-ink/[0.055]'
    }`;
  return (
    <nav aria-label="Hoy" className="mb-4 flex gap-1">
      <NavLink to="/hoy" end className={link}>
        Horario
      </NavLink>
      <NavLink to="/hoy/aula" className={link}>
        Aula
      </NavLink>
    </nav>
  );
}

export function Hoy() {
  return (
    <>
      <Covering />
      <Horario />
    </>
  );
}

export function HoyAula() {
  return (
    <>
      <Covering />
      <Aula />
    </>
  );
}

export function HoyAulaEscondidas() {
  return (
    <>
      <Covering />
      <AulaEscondidas />
    </>
  );
}
