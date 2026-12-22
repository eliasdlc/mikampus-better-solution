import { Inscripcion as InscripcionAntigua } from '../../routes/Inscripcion.tsx';
import { Ciclo } from '../../routes/Ciclo.tsx';

// Inscripción (`/inscripcion`): when is it my turn and what do I take. The old
// workspace covers it, plan and groups and cart, until it is redone. The cycle
// stage page, which it links to, lives under it (`/inscripcion/ciclo`).
export function Inscripcion() {
  return <InscripcionAntigua />;
}

export function InscripcionCiclo() {
  return <Ciclo />;
}
