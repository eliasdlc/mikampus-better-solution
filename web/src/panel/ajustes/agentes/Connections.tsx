import type { ReactNode } from 'react';
import { sentence } from '../../format.ts';
import { Icon } from '../../ui/Icon.tsx';
import { QuietButton, SecondaryKey } from '../../ui/Keys.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { ListCard } from '../avisos/parts.tsx';
import { Command, Outcome } from '../pieces.tsx';
import type { ConnectionKey, Permissions } from './api.ts';
import { CONNECTION_PLACES, CONNECTION_TITLES, connectionState, moment, revokedKey, unbroken } from './rules.ts';
import type { useAgents } from './useAgents.ts';

// The connections: this laptop and the claude.ai connector. Nothing records
// since when one exists, so the row says when it last called. Disconnecting
// takes back every permission here; what is left outside mikampus is said below.

const REPO = 'https://github.com/eliasdlc/mikampus-better-solution/blob/main';

export function DocLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a href={`${REPO}/${to}`} target="_blank" rel="noopener noreferrer" className="text-pv-ink font-semibold underline underline-offset-2">
      {children}
    </a>
  );
}

function Outside({ connection }: { connection: ConnectionKey }) {
  return connection === 'laptop' ? (
    <div className="flex flex-col gap-2">
      <p className="text-pv-body m-0 text-sm leading-5">
        Sin permisos no puede leer ni escribir nada. El programa todavía conoce la conexión: para borrarla de Claude Code, corre esto en la
        terminal. En otro programa, quita mikampus de su configuración.
      </p>
      <Command command="claude mcp remove -s user mikampus" />
    </div>
  ) : (
    <p className="text-pv-body m-0 text-sm leading-5">
      Sin permisos no puede leer ni escribir nada. Para borrar la conexión, quítala en claude.ai: Ajustes, Conectores.
    </p>
  );
}

export function Connections({
  data,
  agents,
  onConnect,
}: {
  data: Permissions;
  agents: ReturnType<typeof useAgents>;
  onConnect: (connection: ConnectionKey) => void;
}) {
  const now = new Date();
  // With none connected, FirstConnection already gives the steps of the laptop.
  const none = data.connections.every((c) => !c.lastCallAt);
  return (
    <ListCard label="Conexiones de agentes">
      {data.connections.filter((c) => !(none && c.key === 'laptop')).map(({ key, lastCallAt }) => {
        const state = connectionState(data, key);
        const back = (agents.cutAreas[key] ?? []).filter(
          (area) => agents.revoked.has(revokedKey(key, area)) && !data.areas.find((a) => a.key === area)?.grants[key].granted
        );
        const canUndo = state === 'cut' && back.length > 0;
        const failure = agents.failureOf(key);
        const busy = agents.isBusy(key);
        return (
          <li key={key} className="py-2.5">
            <div className="grid min-h-10 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3">
              <Icon name="agente" className="text-pv-body mt-px size-5 self-start" />
              <div className="min-w-0">
                <span className={`block text-base leading-[22px] font-semibold ${state === 'connected' ? '' : 'text-pv-mute'}`}>{CONNECTION_TITLES[key]}</span>
                <span className={`block text-sm leading-5 ${state === 'connected' ? 'text-pv-body' : 'text-pv-mute'}`}>
                  {state === 'never' ? 'Sin conectar todavía' : unbroken(sentence(`${state === 'cut' ? 'Desconectado, sin permisos. ' : ''}Última llamada ${moment(lastCallAt!, now)}`))}
                </span>
              </div>
              {state === 'never' ? (
                <QuietButton className="-mr-3.5 !px-3.5" onClick={() => onConnect(key)} aria-label={`Conectar ${CONNECTION_PLACES[key]}`}>
                  Conectar
                </QuietButton>
              ) : state === 'connected' || canUndo ? (
                <QuietButton
                  className="-mr-3.5 !px-3.5"
                  aria-disabled={busy || undefined}
                  aria-label={`${canUndo ? 'Deshacer, volver a conectar' : 'Desconectar'} ${CONNECTION_TITLES[key]}`}
                  onClick={() => void (canUndo ? agents.undoCut(key, back) : agents.cut(key))}
                >
                  {canUndo ? 'Deshacer' : 'Desconectar'}
                </QuietButton>
              ) : (
                <span />
              )}
            </div>
            {(state === 'cut' || failure) && (
              <div className="flex flex-col gap-2 pt-1.5 pl-8">
                {failure && <Outcome ok={false}>{failure}</Outcome>}
                {state === 'cut' && <Outside connection={key} />}
              </div>
            )}
          </li>
        );
      })}
    </ListCard>
  );
}

function LaptopSteps({ command }: { command: string | null }) {
  return (
    <>
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">Con Claude Code, corre esto en la terminal de esta laptop:</p>
      {command && <Command command={command} />}
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">
        Entra solo con lo que esta página le permite. Con otro programa, sigue{' '}
        <DocLink to="docs/mcp.md">la guía para conectar tu agente</DocLink>.
      </p>
    </>
  );
}

/** With no connection at all, the way to make the first one opens the page. */
export function FirstConnection({ command }: { command: string | null }) {
  return (
    <section aria-labelledby="primera-conexion" className="bg-pv-sf flex flex-col gap-3 rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5">
      <h2 id="primera-conexion" className="m-0 text-lg leading-6 font-semibold">
        Conecta tu primer agente
      </h2>
      <LaptopSteps command={command} />
    </section>
  );
}

export function ConnectSheet({
  connection,
  command,
  onClose,
  onSeePermissions,
}: {
  connection: ConnectionKey | null;
  command: string | null;
  onClose: () => void;
  onSeePermissions: (connection: ConnectionKey) => void;
}) {
  return (
    <Sheet open={connection !== null} onClose={onClose} title={connection === 'connector' ? 'Conectar claude.ai' : 'Conectar un agente'}>
      {connection === 'laptop' && <LaptopSteps command={command} />}
      {connection === 'connector' && (
        <p className="text-pv-body m-0 text-[15px] leading-[22px]">
          claude.ai no alcanza tu laptop por sí solo: necesita una puerta tuya en internet, que se monta una vez con{' '}
          <DocLink to="deploy/duet/README.md">la guía del conector</DocLink>. Después se agrega en claude.ai: Ajustes, Conectores. Entra solo
          con lo que esta página le permite.
        </p>
      )}
      {connection && (
        <div>
          <SecondaryKey onClick={() => onSeePermissions(connection)}>Ver lo que podría hacer</SecondaryKey>
        </div>
      )}
    </Sheet>
  );
}

/** Whose permissions the page shows, when there is more than one to choose. */
export function ConnectionPicker({ data, value, onChange }: { data: Permissions; value: ConnectionKey; onChange: (key: ConnectionKey) => void }) {
  return (
    <div role="group" aria-label="De quién son los permisos" className="bg-pv-sf2 flex gap-1 self-start rounded-[16px] p-1 max-sm:self-stretch">
      {data.connections.map(({ key }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={`min-h-11 flex-1 rounded-[var(--pv-r-key)] px-4 text-[15px] leading-5 whitespace-nowrap transition-colors duration-100 ${
            key === value ? 'bg-pv-sf text-pv-ink font-semibold' : 'text-pv-body hover:text-pv-ink'
          }`}
        >
          {key === 'laptop' ? 'En esta laptop' : 'Por el conector'}
        </button>
      ))}
    </div>
  );
}
