import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card } from '../ui/Card.tsx';
import { SecondaryKey } from '../ui/Keys.tsx';
import type { SourceRead } from './api.ts';
import { readHoldsNow } from './api.ts';
import { holdsTruth, readWhen } from './rules.ts';

// The holds, as mikampus knows them: the reading on demand and its three
// different truths, never mixed (not read yet, read and empty, could not be
// read). The old Holds screen did the same job; this card replaces it.

export function HoldsCard({ source, count, now }: { source: SourceRead; count: number; now: Date }) {
  const queryClient = useQueryClient();
  const read = useMutation({
    mutationFn: readHoldsNow,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['panel', 'tramites'] });
      void queryClient.invalidateQueries({ queryKey: ['holds'] });
    },
  });
  const truth = holdsTruth(source, count);
  const when = readWhen(source, now);

  const sentence = {
    not_read: 'Todavía no he leído tus retenciones.',
    read_empty: `Leí tus retenciones${when ? ` ${when}` : ''} y no tienes ninguna.`,
    // `when` already ends with the period of "p. m.": no second one after it.
    present: `Tienes ${count === 1 ? '1 retención' : `${count} retenciones`}${when ? `, leídas ${when}` : '.'}`,
    failed: `No pude leer tus retenciones.${when ? ` Lo que ves es de ${when}` : ''}`,
  }[truth];

  return (
    <Card title="Retenciones">
      <p role={truth === 'failed' ? 'alert' : undefined} className="text-pv-body m-0 text-[15px] leading-[22px]">
        {sentence}
      </p>
      {truth === 'present' && (
        <p className="text-pv-mute m-0 text-sm leading-5">
          mikampus no puede decir cuáles de ellas frenan tu inscripción: el portal no publica ese dato. El detalle está en MiCampus.
        </p>
      )}
      {read.isError && (
        <p role="alert" className="text-pv-ink m-0 text-sm leading-5 font-semibold">
          MiCampus no respondió: {read.error.message}. Vuelve a intentarlo.
        </p>
      )}
      <SecondaryKey onClick={() => read.mutate()} disabled={read.isPending} className="self-start">
        {read.isPending ? 'Leyendo MiCampus…' : truth === 'not_read' ? 'Leer mis retenciones' : truth === 'failed' ? 'Reintentar la lectura' : 'Leer de nuevo'}
      </SecondaryKey>
    </Card>
  );
}
