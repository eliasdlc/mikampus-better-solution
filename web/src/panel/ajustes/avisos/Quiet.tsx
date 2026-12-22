import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Switch } from '../../ui/Switch.tsx';
import { SecondaryKey } from '../../ui/Keys.tsx';
import { Skeleton } from '../../ui/Skeleton.tsx';
import { time as clock } from '../../format.ts';
import { fetchChannels, fetchClassReminders, setClassReminders, testChannel, toggleChannel } from './api.ts';
import { ListCard, Section } from './parts.tsx';

// Below the digest, quiet: what the student turns on by hand. Each keeps
// working exactly as before the digest existed (src/notify.js).

export function BeforeClass() {
  const qc = useQueryClient();
  const reminders = useQuery({ queryKey: ['class-reminders'], queryFn: fetchClassReminders });
  const save = useMutation({
    mutationFn: setClassReminders,
    onSuccess: (fresh) => qc.setQueryData(['class-reminders'], fresh),
  });
  const data = reminders.data;

  return (
    <Section id="clase-t" title="Antes de clase" meta="Un aviso con el aula, unos minutos antes de cada clase.">
      {reminders.isPending ? (
        <Skeleton lines={2} />
      ) : !data ? (
        <p className="text-pv-mute m-0 px-1 text-sm leading-5">No pude leer este ajuste. Vuelve a abrir la página.</p>
      ) : (
        <ListCard>
          <li>
            <Switch
              checked={data.enabled}
              disabled={save.isPending}
              onChange={(enabled) => save.mutate({ enabled })}
              label="Avisarme antes de clase"
              description={data.enabled ? `${data.leadMinutes} min antes; solo con la laptop despierta` : 'Apagado'}
            />
          </li>
          {data.enabled && (
            <li className="flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <span className="text-base leading-[22px] font-semibold">Minutos antes</span>
              <span className="ml-auto flex gap-1" role="group" aria-label="Minutos antes de clase">
                {/* A value set before (any 5 to 120) stays visible as one more choice. */}
                {[...new Set([10, 20, 30, data.leadMinutes])].sort((a, b) => a - b).map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    aria-pressed={data.leadMinutes === minutes}
                    disabled={save.isPending}
                    onClick={() => save.mutate({ leadMinutes: minutes })}
                    className={`min-h-11 min-w-11 rounded-[var(--pv-r-key)] px-3 font-mono text-[15px] font-semibold ${
                      data.leadMinutes === minutes ? 'bg-pv-ac text-pv-on' : 'bg-pv-sf2 text-pv-ink hover:bg-pv-ink/10'
                    }`}
                  >
                    {minutes}
                  </button>
                ))}
              </span>
              {data.next && (
                <span className="text-pv-body w-full text-sm leading-5">
                  {data.next.willNotify
                    ? `Próxima: ${data.next.title} a las ${clock(data.next.start)}`
                    : `Próxima: ${data.next.title}; ya está dentro del margen, no avisará.`}
                </span>
              )}
            </li>
          )}
        </ListCard>
      )}
      {save.error && <p className="m-0 px-1 text-sm leading-5">{(save.error as Error).message}</p>}
    </Section>
  );
}

export function OutsideChannels() {
  const qc = useQueryClient();
  const channels = useQuery({ queryKey: ['channels'], queryFn: fetchChannels });
  const [tested, setTested] = useState<Record<number, string>>({});
  const invalidate = () => qc.invalidateQueries({ queryKey: ['channels'] });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) => toggleChannel(id, enabled),
    onSuccess: invalidate,
  });
  const test = useMutation({
    mutationFn: testChannel,
    onSuccess: (result, id) => {
      setTested((all) => ({ ...all, [id]: result.ok ? 'Llegó la prueba.' : `La prueba no llegó: ${result.error ?? 'sin respuesta'}` }));
      invalidate();
    },
  });
  const external = channels.data?.channels.filter((channel) => channel.external) ?? [];

  return (
    <Section
      id="fuera-t"
      title="Fuera de esta laptop"
      meta="Solo lo que te interrumpe sale por aquí: título, una línea y el enlace a mikampus. Nunca una nota ni un monto."
    >
      {channels.isPending ? (
        <Skeleton lines={2} />
      ) : external.length === 0 ? (
        <p className="text-pv-mute m-0 px-1 text-sm leading-5">
          Ningún aviso sale de esta laptop: no tienes canales externos.
        </p>
      ) : (
        <ListCard>
          {external.map((channel) => (
            <li key={channel.id} className="flex flex-col gap-2 py-2.5">
              <Switch
                checked={channel.enabled}
                disabled={toggle.isPending}
                onChange={(enabled) => toggle.mutate({ id: channel.id, enabled })}
                label={channel.label}
                description={channel.dependency ?? undefined}
              />
              <span className="text-pv-body min-w-0 text-sm leading-5">
                Va a <span className="text-pv-ink font-mono break-all">{channel.destination}</span>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <SecondaryKey onClick={() => test.mutate(channel.id)} disabled={test.isPending}>
                  Mandar una prueba
                </SecondaryKey>
                {(tested[channel.id] ?? channel.lastError) && (
                  <span role="status" className="text-pv-body text-sm leading-5">
                    {tested[channel.id] ?? `Última falla: ${channel.lastError}`}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ListCard>
      )}
    </Section>
  );
}
