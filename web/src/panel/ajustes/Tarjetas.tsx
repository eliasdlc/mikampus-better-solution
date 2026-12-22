import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { SecondaryKey } from '../ui/Keys.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState } from '../ui/States.tsx';
import { Switch } from '../ui/Switch.tsx';
import { CARD_KEYS, fetchCards, setCardVisible, type CardKey, type CardPrefs } from './api.ts';
import { Glyph, type GlyphName } from './glyphs.tsx';
import { Group, Outcome, Panel } from './pieces.tsx';

// Tarjetas de Hoy (DESIGN.md, "Elegir tarjetas"): which cards Hoy shows. Hiding
// asks for nothing, because it is undone right here. The order is not edited:
// the date sets it. Hiding Dinero never hides the payment notice.

const CARDS: Record<CardKey, { title: string; what: string; icon: { icon: IconName } | { glyph: GlyphName } }> = {
  dinero: { title: 'Dinero', what: 'Lo que debes y para cuándo', icon: { icon: 'pago' } },
  tramites: { title: 'Trámites', what: 'Lo que la universidad te pide que no es estudiar', icon: { glyph: 'tramite' } },
  notas: { title: 'Notas', what: 'La materia que más pide de ti', icon: { icon: 'notas' } },
  inscripcion: { title: 'Inscripción', what: 'Tu cita y lo que la frena', icon: { icon: 'hoy' } },
};

// The order of the mock: money and procedures first, the far appointment last.
const ORDER: CardKey[] = ['dinero', 'tramites', 'notas', 'inscripcion'];

export function Tarjetas() {
  const queryClient = useQueryClient();
  const prefs = useQuery({ queryKey: ['ajustes', 'cards'], queryFn: fetchCards, retry: false });
  const change = useMutation({
    mutationFn: ({ key, visible }: { key: CardKey; visible: boolean }) => setCardVisible(key, visible),
    onMutate: ({ key, visible }) => {
      // Hiding is instant and undone in the same place: the switch moves now.
      const previous = queryClient.getQueryData<CardPrefs>(['ajustes', 'cards']);
      if (previous) {
        queryClient.setQueryData<CardPrefs>(['ajustes', 'cards'], {
          cards: previous.cards.map((c) => (c.key === key ? { ...c, visible } : c)),
        });
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(['ajustes', 'cards'], context.previous);
    },
    onSuccess: (fresh) => {
      queryClient.setQueryData(['ajustes', 'cards'], fresh);
      void queryClient.invalidateQueries({ queryKey: ['panel'] });
    },
  });

  const visible = (key: CardKey) => prefs.data?.cards.find((c) => c.key === key)?.visible ?? true;
  const known = new Set<CardKey>(CARD_KEYS);

  return (
    <div className="flex max-w-[640px] flex-col gap-4">
      <Group title="Qué tarjetas ves en Hoy" hint="Ocultar no borra nada; la vuelves a encender aquí mismo.">
        {prefs.isPending ? (
          <Skeleton lines={8} label="Cargando tus tarjetas" />
        ) : prefs.isError && !prefs.data ? (
          <OfflineState action={<SecondaryKey onClick={() => void prefs.refetch()}>Reintentar</SecondaryKey>} />
        ) : (
          <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
            {ORDER.filter((key) => known.has(key)).map((key) => {
              const card = CARDS[key];
              const on = visible(key);
              const off = key === 'notas' ? 'Oculta. Sigue en la barra.' : 'Oculta. La vuelves a encender aquí.';
              return (
                <div key={key} className="grid grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3">
                  {'icon' in card.icon ? (
                    <Icon name={card.icon.icon} className={`size-5 ${on ? 'text-pv-body' : 'text-pv-mute'}`} />
                  ) : (
                    <Glyph name={card.icon.glyph} className={`size-5 ${on ? 'text-pv-body' : 'text-pv-mute'}`} />
                  )}
                  <Switch
                    label={card.title}
                    description={on ? card.what : off}
                    checked={on}
                    onChange={(next) => change.mutate({ key, visible: next })}
                  />
                </div>
              );
            })}
          </Panel>
        )}
        {change.isError && <Outcome ok={false}>No pude cambiarla: {change.error.message}</Outcome>}
      </Group>
      <ul className="m-0 flex list-none flex-col gap-2 p-0 px-1">
        <li className="text-pv-body flex items-start gap-2.5 text-[15px] leading-[22px]">
          <Icon name="hoy" className="mt-0.5 size-5" />
          <span>
            <strong className="text-pv-ink font-semibold">El orden lo pone la fecha:</strong> lo que vence antes sale primero y más grande.
          </span>
        </li>
        <li className="text-pv-body flex items-start gap-2.5 text-[15px] leading-[22px]">
          <Glyph name="avisos" className="mt-0.5 size-5" />
          <span>
            <strong className="text-pv-ink font-semibold">Si ocultas Dinero,</strong> el aviso de un pago que vence esta semana te sigue saliendo en Hoy.
          </span>
        </li>
      </ul>
    </div>
  );
}
