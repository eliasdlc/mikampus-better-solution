import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SecondaryKey } from '../ui/Keys.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState, PartialFailure } from '../ui/States.tsx';
import type { ConnectionKey, Permissions } from './agentes/api.ts';
import { Areas } from './agentes/Areas.tsx';
import { ConnectSheet, ConnectionPicker, Connections, FirstConnection } from './agentes/Connections.tsx';
import { AgentGlyph } from './agentes/glyphs.tsx';
import { Log, useAgentLog } from './agentes/Log.tsx';
import { firstConnection, moment, writingLine } from './agentes/rules.ts';
import { useAgents } from './agentes/useAgents.ts';

// Agentes de IA (DESIGN.md, "Ajustes (ronda 4)"; mocks `ajustes-agentes` and
// `ajustes-revocado`): who is connected, what each one may do, and what it did.
// The gate is src/shared/permissions.ts; this page draws it and never adds a
// promise of its own.
export function Agentes() {
  const agents = useAgents();
  const log = useAgentLog();
  const { permissions } = agents;
  const data = permissions.data;
  const [chosen, setChosen] = useState<ConnectionKey | null>(null);
  const [connecting, setConnecting] = useState<ConnectionKey | null>(null);
  // Picked once: a call of the other agent must not change the rows under the pointer.
  if (data && !chosen) setChosen(firstConnection(data));

  const retry = (
    <SecondaryKey
      onClick={() => {
        void permissions.refetch();
        void log.refetch();
      }}
    >
      Probar otra vez
    </SecondaryKey>
  );
  const readAt = data ? moment(new Date(permissions.dataUpdatedAt).toISOString(), new Date()) : undefined;
  if (permissions.isError && log.isError && !data) return <OfflineState action={retry} />;

  const called = data?.connections.filter((c) => c.lastCallAt).map((c) => c.key) ?? [];
  const connection = chosen ?? 'laptop';
  const command = data?.connections.find((c) => c.key === 'laptop')?.command ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <p className="sr-only" role="status">
        {agents.said}
      </p>
      {permissions.isError &&
        (log.isError ? (
          <OfflineState readAt={readAt} action={retry} />
        ) : (
          <PartialFailure source="los permisos" readAt={readAt} detail="Pueden haber cambiado; el agente se rige por los de ahora." action={retry} />
        ))}
      {permissions.isPending && <Skeleton lines={2} label="Cargando las conexiones" />}
      {data && called.length === 0 && <FirstConnection command={command} />}
      {data && <Connections data={data} agents={agents} onConnect={setConnecting} />}
      {data && !(called.length === 1 && called[0] === connection) && <ConnectionPicker data={data} value={connection} onChange={setChosen} />}

      <div className="grid grid-cols-1 items-start gap-x-6 gap-y-5 min-[1240px]:grid-cols-2">
        {permissions.isPending ? (
          <Skeleton lines={6} label="Cargando los permisos" />
        ) : (
          data && (
            <div className="flex min-w-0 flex-col gap-5">
              <Areas data={data} connection={connection} agents={agents} />
            </div>
          )
        )}
        <div className="flex min-w-0 flex-col gap-5">
          <Log
            log={log}
            data={data}
            onSeePermission={(from, area) => {
              setChosen(from);
              agents.focusArea(area);
            }}
          />
          <YouDecide data={data} connection={connection} />
        </div>
      </div>
      <ConnectSheet
        connection={connecting}
        command={command}
        onClose={() => setConnecting(null)}
        onSeePermissions={(key) => {
          setChosen(key);
          setConnecting(null);
        }}
      />
    </div>
  );
}

function YouDecide({ data, connection }: { data: Permissions | undefined; connection: ConnectionKey }) {
  const line = data ? writingLine(data, connection) : null;
  return (
    <section
      aria-labelledby="siempre-decides"
      className="bg-pv-sf flex flex-col gap-3 rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5"
    >
      <h2 id="siempre-decides" className="m-0 text-base leading-[22px] font-semibold">
        Siempre decides tú
      </h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[15px] leading-[22px]">
        <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
          <AgentGlyph name="editar" className="mt-px" />
          <span className="text-pv-body">
            <strong className="text-pv-ink font-semibold">Entregar, inscribir o dar de baja:</strong> un agente lo prepara y tú lo confirmas, uno
            por uno.
          </span>
        </li>
        <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
          <AgentGlyph name="nunca" className="mt-px" />
          <span className="text-pv-body">
            <strong className="text-pv-ink font-semibold">Nunca:</strong> pagar, enviar correos o darse permisos.
          </span>
        </li>
      </ul>
      {line && (
        <p className="text-pv-body m-0 pt-3 text-sm leading-5 shadow-[0_-1px_0_var(--pv-ln)]">
          {line.text}
          {line.needsPhone && (
            <>
              {' '}
              <Link to="/ajustes/mas" className="text-pv-ink font-semibold underline underline-offset-2">
                Activar notificaciones
              </Link>
            </>
          )}
        </p>
      )}
    </section>
  );
}
