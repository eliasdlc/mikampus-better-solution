import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createChannel,
  fetchChannels,
  fetchClassReminders,
  removeChannel,
  setClassReminders,
  testNotificationChannel,
  toggleChannel,
} from '../../lib/api.ts';
import { disablePush, enablePush, getPushState } from '../../lib/push.ts';
import { QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { Switch } from '../ui/Switch.tsx';
import { Field, Group, Outcome, Panel } from './pieces.tsx';

// The notification settings of the old Ajustes page, with the pieces of the
// Panel: notifications on this device, the reminder before class and the
// channels that leave this laptop. They stay here until the Avisos page of the
// design carries them; then this file goes with web/src/routes/Ajustes.tsx.
export function AvisosAntiguos() {
  return (
    <>
      <Notificaciones />
      <AntesDeClase />
      <Canales />
    </>
  );
}

function Notificaciones() {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey: ['push-state'], queryFn: getPushState, staleTime: 0 });
  const enable = useMutation({ mutationFn: enablePush, onSuccess: (s) => queryClient.setQueryData(['push-state'], s) });
  const disable = useMutation({ mutationFn: disablePush, onSuccess: (s) => queryClient.setQueryData(['push-state'], s) });
  const s = state.data;
  const busy = enable.isPending || disable.isPending;
  return (
    <Group title="Notificaciones en este dispositivo" hint="Cuando abre un cupo que vigilas, te aviso al instante aunque tengas la app cerrada.">
      <Panel>
        {!s ? (
          <p className="text-pv-body m-0 py-3.5 text-sm leading-5">Revisando este dispositivo.</p>
        ) : !s.supported ? (
          <p className="text-pv-body m-0 py-3.5 text-sm leading-5">
            Este dispositivo no recibe notificaciones. En iPhone, instala mikampus en tu pantalla de inicio (Compartir, Agregar a inicio) y ábrela desde ahí.
          </p>
        ) : s.permission === 'denied' ? (
          <p className="text-pv-body m-0 py-3.5 text-sm leading-5">Bloqueaste las notificaciones de mikampus. Se vuelven a permitir en los ajustes del navegador para este sitio.</p>
        ) : (
          <Switch
            label="Notificaciones"
            description={s.subscribed ? 'Encendidas en este dispositivo.' : 'Apagadas en este dispositivo.'}
            checked={s.subscribed}
            disabled={busy}
            onChange={(on) => (on ? enable.mutate() : disable.mutate())}
          />
        )}
      </Panel>
      {(enable.error || disable.error) && <Outcome ok={false}>{(enable.error ?? disable.error)!.message}</Outcome>}
    </Group>
  );
}

function AntesDeClase() {
  const queryClient = useQueryClient();
  const reminders = useQuery({ queryKey: ['class-reminders'], queryFn: fetchClassReminders });
  const save = useMutation({ mutationFn: setClassReminders, onSuccess: (fresh) => queryClient.setQueryData(['class-reminders'], fresh) });
  const [lead, setLead] = useState('');
  const data = reminders.data;
  const on = data?.enabled ?? false;
  return (
    <Group title="Aviso antes de clase" hint="Sale del horario guardado; no consulta MiCampus. Llega solo con la laptop encendida y despierta.">
      <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
        <Switch
          label="Avisarme antes de cada clase"
          description={data?.next ? `La próxima hoy: ${data.next.title}, a las ${data.next.start}${data.next.room ? ` en ${data.next.room}` : ''}.` : 'Hoy no queda ninguna clase.'}
          checked={on}
          disabled={!data || save.isPending}
          onChange={(enabled) => save.mutate({ enabled })}
        />
        {on && (
          <form
            className="flex flex-wrap items-end gap-3 py-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              const minutes = Number(lead);
              if (Number.isInteger(minutes) && minutes >= 5 && minutes <= 120) save.mutate({ leadMinutes: minutes });
            }}
          >
            <div className="min-w-[10rem] flex-1">
              <Field label={`Minutos antes (ahora ${data?.leadMinutes ?? 20})`} type="number" value={lead} onChange={setLead} placeholder={String(data?.leadMinutes ?? 20)} />
            </div>
            <SecondaryKey type="submit" disabled={!lead || save.isPending}>
              Guardar
            </SecondaryKey>
          </form>
        )}
      </Panel>
      {save.isError && <Outcome ok={false}>{save.error.message}</Outcome>}
    </Group>
  );
}

// Channels that leave this laptop. Each says where it goes and what it sends
// before it is turned on, and each one starts off.
function Canales() {
  const queryClient = useQueryClient();
  const selectId = useId();
  const channels = useQuery({ queryKey: ['channels'], queryFn: fetchChannels });
  const [kind, setKind] = useState('ntfy');
  const [destination, setDestination] = useState('');
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['channels'] });
  const create = useMutation({ mutationFn: createChannel, onSuccess: () => { setDestination(''); invalidate(); } });
  const toggle = useMutation({ mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) => toggleChannel(id, enabled), onSuccess: invalidate });
  const remove = useMutation({ mutationFn: removeChannel, onSuccess: invalidate });
  const test = useMutation({ mutationFn: testNotificationChannel, onSuccess: invalidate });
  const adapters = channels.data?.adapters.filter((a) => a.external) ?? [];

  return (
    <Group title="Avisos hacia afuera" hint="Estos salen de tu laptop a un servicio que eliges. Empiezan apagados y solo mandan título, texto corto y un enlace a tu mikampus; nunca tu contraseña ni tus notas.">
      <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
        {channels.data?.channels.map((channel) => (
          <div key={channel.id} className="flex flex-col gap-1.5 py-3">
            <Switch
              label={channel.label}
              description={channel.destination}
              checked={channel.enabled}
              disabled={toggle.isPending}
              onChange={(enabled) => toggle.mutate({ id: channel.id, enabled })}
            />
            {channel.dependency && <p className="text-pv-mute m-0 text-sm leading-5">Depende de {channel.dependency}.</p>}
            <p className="text-pv-mute m-0 font-mono text-[12px] leading-5 break-all">{JSON.stringify(channel.payloadSample)}</p>
            {channel.lastError && <p className="text-pv-ink m-0 text-sm leading-5 font-semibold">La última vez falló: {channel.lastError}</p>}
            <div className="flex flex-wrap gap-2">
              <SecondaryKey onClick={() => test.mutate(channel.id)}>Probar</SecondaryKey>
              <QuietButton onClick={() => remove.mutate(channel.id)}>Quitar</QuietButton>
            </div>
          </div>
        ))}
        <form
          className="flex flex-wrap items-end gap-3 py-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (destination.trim()) create.mutate({ kind, destination: destination.trim() });
          }}
        >
          <label htmlFor={selectId} className="flex flex-col gap-1.5 text-[15px] leading-[22px]">
            <span>Tipo</span>
            <select
              id={selectId}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              className="bg-pv-bg text-pv-ink min-h-12 rounded-[var(--pv-r-key)] border-0 px-3 text-base shadow-[inset_0_0_0_1.5px_var(--pv-mute)]"
            >
              {adapters.map((adapter) => (
                <option key={adapter.kind} value={adapter.kind}>
                  {adapter.label}
                </option>
              ))}
            </select>
          </label>
          <div className="min-w-[14rem] flex-1">
            <Field label="Destino, la URL completa" value={destination} onChange={setDestination} placeholder="https://ntfy.tudominio/mikampus" mono />
          </div>
          <SecondaryKey type="submit" disabled={!destination.trim() || create.isPending}>
            Agregar apagado
          </SecondaryKey>
        </form>
      </Panel>
      {create.isError && <Outcome ok={false}>{create.error.message}</Outcome>}
      {test.data && <Outcome ok={test.data.ok}>{test.data.ok ? 'Prueba enviada.' : `La prueba falló: ${test.data.error}`}</Outcome>}
    </Group>
  );
}
