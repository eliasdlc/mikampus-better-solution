import { Link } from 'react-router-dom';
import { Horario } from '../../routes/Horario.tsx';

// Hoy (`/hoy`): what is left today. The old schedule covers it until it is
// redone; the PVA work list is one link away.
export function Hoy() {
  return (
    <>
      <Link
        to="/hoy/aula"
        className="text-pv-body hover:text-pv-ink mb-2 inline-flex min-h-11 items-center rounded-[var(--pv-r-key)] text-[15px] font-semibold no-underline print:hidden"
      >
        Ver el trabajo de la PVA
      </Link>
      <Horario />
    </>
  );
}
