import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchStatus } from '../../lib/api.ts';
import { Icon } from '../ui/Icon.tsx';
import { MainKey, QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState } from '../ui/States.tsx';
import { Switch } from '../ui/Switch.tsx';
import { fetchReading, fetchSync, setReading, type Reading, type ReadingGroupKey } from './api.ts';
import { Glyph } from './glyphs.tsx';
import { Command, Group, Outcome, Panel, SignInSheet } from './pieces.tsx';
import { sentence } from '../format.ts';
import { accountLine, accountState, passwordPlace, whenRead, type AccountState } from './status.ts';

// Conexiones: the three accounts (PVA, MiCampus, and Teams with the mail, one
// Microsoft account), their last reading and how to sign in again; where the
// passwords live; and what mikampus reads. The orange key appears only when a
// session already closed: nothing here knows when one will, so it never says a date.

const needsSignIn = (state: AccountState | null) => state?.kind === 'expired';

export function Conexiones() {
  const now = new Date();
  const status = useQuery({ queryKey: ['agent-status'], queryFn: fetchStatus, retry: false });
  const sync = useQuery({ queryKey: ['ajustes', 'sync'], queryFn: fetchSync, retry: false });
  const reading = useQuery({ queryKey: ['ajustes', 'reading'], queryFn: fetchReading, retry: false });
  const [signIn, setSignIn] = useState(false);

  const pva = sync.data ? accountState(sync.data.sources, sync.data.pvaHold, 'pva') : null;
  const micampus = sync.data ? accountState(sync.data.sources, sync.data.hold, 'micampus') : null;
  // One orange key per view: the first account that asks gets it.
  const orangeFor = needsSignIn(micampus) ? 'micampus' : needsSignIn(pva) ? 'pva' : null;
  const place = passwordPlace(status.data?.credentialStore ?? null);

  return (
    <div className="grid items-start gap-6 min-[1280px]:grid-cols-2">
      <Group title="Tus cuentas" hint="Leer no vence mientras la sesión siga abierta.">
        {sync.isPending ? (
          <Skeleton lines={6} label="Cargando tus cuentas" />
        ) : sync.isError && !sync.data ? (
          <OfflineState action={<SecondaryKey onClick={() => void sync.refetch()}>Reintentar</SecondaryKey>} />
        ) : (
          <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
            <Teams reading={reading.data ?? null} now={now} />
            <AccountRow
              name="PVA"
              what="Tareas, cuestionarios, notas y materiales"
              line={pva ? accountLine(pva, now, true) : null}
              state={pva}
              orange={orangeFor === 'pva'}
              onSignIn={() => setSignIn(true)}
            />
            <AccountRow
              name="MiCampus"
              what="Horario, pagos, pénsum, inscripción y trámites"
              line={micampus ? accountLine(micampus, now, false) : null}
              state={micampus}
              orange={orangeFor === 'micampus'}
              onSignIn={() => setSignIn(true)}
            />
          </Panel>
        )}
        <div className="flex flex-col gap-2 px-1">
          {status.isPending ? null : (
            <p className="text-pv-body m-0 flex items-start gap-2 text-sm leading-5">
              <Glyph name="llave" className="mt-px size-4" />
              <span>{place.text}</span>
            </p>
          )}
          {place.command && (
            <>
              <p className="text-pv-mute m-0 text-sm leading-5">Para pasarlas al llavero, corre esto en la terminal:</p>
              <Command command={place.command} />
            </>
          )}
        </div>
      </Group>

      <WhatItReads reading={reading} />

      <SignInSheet open={signIn} onClose={() => setSignIn(false)} username={status.data?.credential?.username ?? null} />
    </div>
  );
}

function AccountRow({
  name,
  what,
  line,
  state,
  orange,
  onSignIn,
}: {
  name: string;
  what: string;
  line: string | null;
  state: AccountState | null;
  orange: boolean;
  onSignIn: () => void;
}) {
  const asks = needsSignIn(state);
  const icon = asks || state?.kind === 'failing' ? 'falla' : state?.kind === 'ok' ? 'ok' : 'pend';
  return (
    <div className="flex flex-col gap-3 py-3.5">
      <div className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-3">
        <Icon name={icon} duotone={asks} className="text-pv-body mt-0.5 size-5" />
        <div className="min-w-0">
          <p className="m-0 text-base leading-[22px] font-semibold">{name}</p>
          <p className="text-pv-body m-0 text-sm leading-5">{what}</p>
          {line && <p className={`m-0 text-sm leading-5 ${asks ? 'text-pv-ink font-semibold' : 'text-pv-body'}`}>{line}</p>}
        </div>
        {!orange && (
          <div className="self-center">
            {asks ? (
              <SecondaryKey onClick={onSignIn}>Entrar</SecondaryKey>
            ) : (
              <QuietButton onClick={onSignIn} className="-mr-2 px-2">
                Volver a entrar
              </QuietButton>
            )}
          </div>
        )}
      </div>
      {orange && (
        <MainKey onClick={onSignIn} className="w-full">
          Entrar a {name === 'PVA' ? 'la PVA' : name}
        </MainKey>
      )}
    </div>
  );
}

// Teams and the mail are one Microsoft account with a second factor: no
// password is kept for it, only the session the terminal login leaves. What is
// known is whether one is saved and when; when it expires is not.
function Teams({ reading, now }: { reading: Reading | null; now: Date }) {
  const saved = reading?.teams.saved ?? false;
  const savedAt = reading?.teams.savedAt ?? null;
  return (
    <div className="flex flex-col gap-3 py-3.5">
      <div className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-x-3">
        <Glyph name="llave" className="text-pv-body mt-0.5 size-5" />
        <div className="min-w-0">
          <p className="m-0 text-base leading-[22px] font-semibold">Teams y correo</p>
          <p className="text-pv-body m-0 text-sm leading-5">Una sola cuenta de Microsoft. Sale por aquí lo que avisan tus profesores.</p>
          {reading === null ? null : saved ? (
            <p className="text-pv-body m-0 text-sm leading-5">
              {savedAt ? sentence(`Entraste ${whenRead(savedAt, now)}`) : 'Hay una sesión guardada.'} Microsoft no dice cuándo vence; si deja de servir, entra otra vez.
            </p>
          ) : (
            <p className="text-pv-ink m-0 text-sm leading-5 font-semibold">Todavía no has entrado. Se entra desde la terminal, una vez, con tu segundo factor.</p>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1.5 pl-8">
        <p className="text-pv-mute m-0 text-sm leading-5">{saved ? 'Para entrar otra vez:' : 'Para entrar:'}</p>
        <Command command="mikampus teams-login" />
      </div>
    </div>
  );
}

function WhatItReads({ reading }: { reading: ReturnType<typeof useQuery<Reading>> }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: ({ group, on }: { group: ReadingGroupKey; on: boolean }) => setReading(group, on),
    onSuccess: (fresh) => {
      queryClient.setQueryData(['ajustes', 'reading'], fresh);
      // The cards of Hoy say paused from the next read.
      void queryClient.invalidateQueries({ queryKey: ['panel'] });
    },
  });

  return (
    <Group title="Lo que mikampus lee" hint="Si apagas algo, lo ya leído se queda y su tarjeta dice que está en pausa.">
      {reading.isPending ? (
        <Skeleton lines={6} label="Cargando lo que mikampus lee" />
      ) : reading.isError && !reading.data ? (
        <OfflineState action={<SecondaryKey onClick={() => void reading.refetch()}>Reintentar</SecondaryKey>} />
      ) : (
        <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
          {reading.data!.groups.map((group) => {
            const pending = change.isPending && change.variables?.group === group.key;
            const shown = pending ? change.variables!.on : group.on;
            const notes = [
              shown ? null : 'Apagado: no lo leo, y lo ya leído se queda.',
              group.alsoStops.length ? `Apagarlo también deja sin leer: ${group.alsoStops.join(', ')}.` : null,
            ].filter(Boolean);
            return (
              <Switch
                key={group.key}
                label={group.label}
                description={notes.length ? `de ${group.from}. ${notes.join(' ')}` : `de ${group.from}`}
                checked={shown}
                disabled={pending}
                onChange={(on) => change.mutate({ group: group.key, on })}
              />
            );
          })}
          <div className="flex min-h-14 items-center gap-3 py-1.5">
            <div className="min-w-0 flex-1">
              <span className="block text-base leading-[22px] font-semibold">Correo y Teams</span>
              <span className="text-pv-body block text-sm leading-5">
                Solo avisos de tus profesores. No los leo por mi cuenta: solo cuando corres <code className="font-mono text-[13px]">mikampus teams-sync</code>.
              </span>
            </div>
          </div>
        </Panel>
      )}
      {change.isError && <Outcome ok={false}>No pude cambiarlo: {change.error.message}</Outcome>}
    </Group>
  );
}
