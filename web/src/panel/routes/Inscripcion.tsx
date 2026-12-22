import { Navigate, useLocation } from 'react-router-dom';
import { Inscripcion as InscripcionAntigua } from '../../routes/Inscripcion.tsx';
import { Ciclo } from '../../routes/Ciclo.tsx';
import { EnrollmentHome } from '../inscripcion/Home.tsx';
import { Materias } from '../inscripcion/Materias.tsx';
import { Seccion } from '../inscripcion/Seccion.tsx';
import { Review } from '../inscripcion/Review.tsx';
import { Hoja } from '../inscripcion/Hoja.tsx';
import { Mas } from '../inscripcion/Mas.tsx';
import { useEnrollment } from '../inscripcion/useEnrollment.ts';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState } from '../ui/States.tsx';

// Inscripción (`/inscripcion`): when is it my turn and what do I take. A pushed
// page of Hoy. Its own pages hang under it: changing courses, changing a
// section, the review, the sheet for Secretaría, "Más opciones", the cycle
// stage page and, until the next slice, the old workspace that enrolls and drops.

export function Inscripcion() {
  // An old link (`/inscripcion?etapa=grupos`, `?recomendado=1`, a plan id) was
  // for the old workspace: it keeps landing there with its query.
  const { search } = useLocation();
  if (search) return <Navigate to={`/inscripcion/anterior${search}`} replace />;
  return <EnrollmentHome />;
}

export const InscripcionMaterias = Materias;
export const InscripcionSeccion = Seccion;
export const InscripcionHoja = Hoja;
export const InscripcionMas = Mas;

export function InscripcionRevisar() {
  const { data, loading } = useEnrollment();
  return (
    <>
      <PageHeader title="Revisar e inscribir" back={{ to: '/inscripcion' }} />
      {data ? (
        <Review
          plan={{
            term: data.term?.label ?? null,
            credits: data.proposal.credits,
            courses: data.proposal.courses,
            enrollUrl: data.links.cart,
          }}
        />
      ) : loading ? (
        <Skeleton lines={5} label="Cargando tu plan" />
      ) : (
        <OfflineState />
      )}
    </>
  );
}

/** The workspace before the Panel: plan, groups, cart, enroll and drop. */
export function InscripcionAnterior() {
  return <InscripcionAntigua />;
}

export function InscripcionCiclo() {
  return <Ciclo />;
}
