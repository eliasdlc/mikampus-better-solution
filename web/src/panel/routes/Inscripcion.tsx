import { Navigate, useLocation } from 'react-router-dom';
import { Inscripcion as InscripcionAntigua } from '../../routes/Inscripcion.tsx';
import { Ciclo } from '../../routes/Ciclo.tsx';
import { Baja } from '../inscripcion/Baja.tsx';
import { EnrollmentHome } from '../inscripcion/Home.tsx';
import { Materias } from '../inscripcion/Materias.tsx';
import { Seccion } from '../inscripcion/Seccion.tsx';
import { Review } from '../inscripcion/Review.tsx';
import { Hoja } from '../inscripcion/Hoja.tsx';
import { Mas } from '../inscripcion/Mas.tsx';

// Inscripción (`/inscripcion`): when is it my turn and what do I take. A pushed
// page of Hoy. Its own pages hang under it: changing courses, changing a
// section, the review that enrolls, dropping a class, the sheet for Secretaría,
// "Más opciones", the cycle stage page and the old workspace (plans by hand,
// the catalog and the cart), which no longer enrolls or drops.

export function Inscripcion() {
  // An old link (`/inscripcion?etapa=grupos`, `?recomendado=1`, a plan id) was
  // for the old workspace: it keeps landing there with its query.
  const { search } = useLocation();
  if (search) return <Navigate to={`/inscripcion/anterior${search}`} replace />;
  return <EnrollmentHome />;
}

export const InscripcionMaterias = Materias;
export const InscripcionSeccion = Seccion;
export const InscripcionBaja = Baja;
export const InscripcionHoja = Hoja;
export const InscripcionMas = Mas;

/** "Esto cambia en MiCampus" opens over Inscripción, and closing it stays there. */
export function InscripcionRevisar() {
  return (
    <>
      <EnrollmentHome />
      <Review />
    </>
  );
}

/** The workspace before the Panel: plan, groups and cart. */
export function InscripcionAnterior() {
  return <InscripcionAntigua />;
}

export function InscripcionCiclo() {
  return <Ciclo />;
}
