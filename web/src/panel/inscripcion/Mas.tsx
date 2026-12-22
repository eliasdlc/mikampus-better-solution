import { Card } from '../ui/Card.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Row, Rows } from '../ui/Row.tsx';

// Más opciones (`/inscripcion/mas`): what the old Inscripción, Planear, Builder
// and Ciclo screens could do that the new page does not draw. Nothing is lost:
// each one is a row here. Dropping and enrolling stay on the old workspace
// until the next slice brings them to the Panel.
export function Mas() {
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
              meta="Las dos propuestas (ponerse al día y avanzar), elegir grupos con candados, varios planes, el carrito de MiCampus y dar de baja."
              to="/inscripcion/anterior"
            />
          </Rows>
        </Card>
        <p className="text-pv-mute m-0 px-1 text-sm leading-5">
          El carrito, inscribir y dar de baja todavía viven en la pantalla anterior. Ahí sí se cambia MiCampus, siempre con tu confirmación.
        </p>
      </div>
    </>
  );
}
