import { Card } from '../ui/Card.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Row, Rows } from '../ui/Row.tsx';
import { DropList } from './Answer.tsx';
import { useReviews } from './reviews.ts';

// Más opciones (`/inscripcion/mas`): what the old Inscripción, Planear, Builder
// and Ciclo screens could do that the new page does not draw. Nothing is lost:
// each one is a row here. Dropping a class of any term starts here too.
export function Mas() {
  const { data } = useReviews();
  return (
    <>
      <PageHeader title="Más opciones" back={{ to: '/inscripcion' }} hint="Lo que no hace falta todos los días." />
      <div className="flex max-w-[720px] flex-col gap-4">
        <Card>
          <Rows label="Más opciones de Inscripción">
            <Row
              icon="notas"
              title="Hoja para Secretaría"
              meta="Tus materias con su sección, para imprimir si te toca ir en persona."
              to="/inscripcion/hoja"
            />
            <Row
              icon="hoy"
              title="Las fechas del ciclo"
              meta="En qué etapa estás, qué se puede hacer en ella y cargar a mano una fecha que MiCampus no publica."
              to="/inscripcion/ciclo"
            />
            <Row
              icon="destraba"
              title="Armar a mano y buscar en la oferta"
              meta="Las dos propuestas (ponerse al día y avanzar), elegir grupos con candados, varios planes y el carrito de MiCampus."
              to="/inscripcion/anterior"
            />
          </Rows>
        </Card>
        {data && <DropList list={data.droppable} open />}
      </div>
    </>
  );
}
