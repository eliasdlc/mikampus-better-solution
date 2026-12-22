import { PageHeader } from './PageHeader.tsx';
import { EmptyState } from './States.tsx';
import { SecondaryKey } from './Keys.tsx';

// The page of a route no old screen covers yet. It says so plainly, keeps the
// shell (so the student can leave), and never fakes content (no invented numbers).
export function NotReady({
  title,
  back,
  note = 'La estoy rehaciendo con el diseño nuevo.',
}: {
  title: string;
  back?: { to: string };
  note?: string;
}) {
  return (
    <>
      <PageHeader title={title} back={back} />
      <EmptyState
        title="Todavía no está lista"
        next={note}
        action={<SecondaryKey to="/">Volver a Ahora</SecondaryKey>}
      />
    </>
  );
}
