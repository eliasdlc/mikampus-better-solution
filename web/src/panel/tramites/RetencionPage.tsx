import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { External } from '../dinero/External.tsx';
import { Card } from '../ui/Card.tsx';
import { MainKey, SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState, OfflineState } from '../ui/States.tsx';
import { Tag } from '../ui/Tag.tsx';
import { fetchTramites } from './api.ts';
import { Fact } from './Cards.tsx';
import { blocksWords, holdAt, holdLink } from './rules.ts';

// A hold on its own pushed page (`/tramites/retencion/:id`, "Atrás" to Trámites):
// its title, what MiCampus says about it, whether it stops enrollment (the
// portal does not publish that, and the page says so) and its own link. It
// reads the same answer as Trámites; mikampus cannot lift a hold.
export function RetencionPage() {
  const { id } = useParams();
  const query = useQuery({ queryKey: ['panel', 'tramites'], queryFn: fetchTramites, staleTime: 60_000, retry: false });
  const hold = query.data ? holdAt(query.data.pending, id) : null;
  const retry = <SecondaryKey onClick={() => void query.refetch()}>Reintentar</SecondaryKey>;

  if (!query.data) {
    return (
      <>
        <PageHeader title="Retención" back={{ to: '/tramites' }} />
        {query.isPending ? <Skeleton lines={5} label="Cargando la retención" /> : <OfflineState action={retry} />}
      </>
    );
  }
  if (!hold) {
    return (
      <>
        <PageHeader title="Retención" back={{ to: '/tramites' }} />
        <EmptyState
          title="Esa retención ya no está en la lista"
          next="Se actualiza cada vez que se lee MiCampus: puede que ya se haya quitado."
          action={<SecondaryKey to="/tramites">Volver a Trámites</SecondaryKey>}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader title={hold.title} back={{ to: '/tramites' }} />
      <div className="max-w-[44rem]">
        <Card>
          {hold.blocksEnrollment === true && (
            <p className="m-0">
              <Tag tone="ink" icon="aviso">
                frena tu inscripción
              </Tag>
            </p>
          )}
          <dl className="m-0 flex flex-col">
            <Fact label="Lo que dice MiCampus">{hold.description ?? 'Solo el título: MiCampus no da más detalle de esta retención.'}</Fact>
            <Fact label="Inscripción">{blocksWords(hold.blocksEnrollment)}</Fact>
            <Fact label="Dónde">Se resuelve en MiCampus o con la oficina que la puso. mikampus no puede quitarla.</Fact>
          </dl>
          <MainKey href={holdLink(hold.link)} className="self-start">
            <External />
            Ver la retención en MiCampus
          </MainKey>
        </Card>
      </div>
    </>
  );
}
