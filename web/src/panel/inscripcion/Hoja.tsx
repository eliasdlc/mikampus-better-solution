import { useQuery } from '@tanstack/react-query';
import { HojaSecretaria } from '../../components/HojaSecretaria.tsx';
import { fetchMesa } from '../../lib/api.ts';
import { MainKey, SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState, OfflineState } from '../ui/States.tsx';
import { useEnrollment } from './useEnrollment.ts';

// La hoja para Secretaría (`/inscripcion/hoja`): the printable list of the plan,
// what is left when MiCampus does not enroll. It reuses the sheet of the old
// Inscripción (components/HojaSecretaria.tsx) over the same plan.
export function Hoja() {
  const enrollment = useEnrollment();
  const term = enrollment.data?.term?.term ?? null;
  const planId = enrollment.data?.proposal.planId ?? null;
  const mesa = useQuery({
    queryKey: ['mesa', term, planId],
    queryFn: () => fetchMesa(term ?? undefined, planId),
    enabled: Boolean(term),
    retry: false,
  });

  return (
    <>
      <PageHeader
        title="Hoja para Secretaría"
        back={{ to: '/inscripcion/mas' }}
        hint="Tus materias con su sección, para llevar impresas si te toca ir en persona."
      />
      <div className="flex max-w-[820px] flex-col gap-4">
        {!enrollment.data && enrollment.loading ? (
          <Skeleton lines={6} label="Armando la hoja" />
        ) : !term ? (
          <EmptyState title="Todavía no sé cuál es tu próximo ciclo" next="Cuando MiCampus lo publique, la hoja sale de tu plan." />
        ) : !planId ? (
          <EmptyState
            title="Todavía no has guardado un plan"
            next="La hoja sale del plan guardado. Guárdalo en Inscripción y vuelve."
            action={<SecondaryKey to="/inscripcion">Ir a Inscripción</SecondaryKey>}
          />
        ) : mesa.isPending ? (
          <Skeleton lines={6} label="Armando la hoja" />
        ) : mesa.isError ? (
          <OfflineState action={<SecondaryKey onClick={() => void mesa.refetch()}>Reintentar</SecondaryKey>} />
        ) : (
          <>
            <div className="print:hidden">
              <MainKey onClick={() => window.print()}>Imprimir la hoja</MainKey>
            </div>
            <div className="bg-pv-sf rounded-[var(--pv-r-card)] p-4 lg:p-5 print:p-0">
              <HojaSecretaria mesa={mesa.data} termLabel={enrollment.data?.term?.label} />
            </div>
          </>
        )}
      </div>
    </>
  );
}
