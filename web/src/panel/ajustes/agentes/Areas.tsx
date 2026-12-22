import type { ReactNode } from 'react';
import { QuietButton, SecondaryKey } from '../../ui/Keys.tsx';
import { ListCard, Section } from '../avisos/parts.tsx';
import { Outcome } from '../pieces.tsx';
import type { ConnectionKey, Permissions } from './api.ts';
import { AgentGlyph } from './glyphs.tsx';
import { areaRows, connectionState, revokedKey, unbroken, type AreaRow } from './rules.ts';
import { keyId, type useAgents } from './useAgents.ts';

// "Puede escribir", "Puede leer" and "No puede" of one connection. "Revocar"
// acts at once and its own key becomes "Deshacer"; "Permitir" has what it
// allows and for how long written beside it, before the click.

const VERB = { granted: 'Revocar', revoked: 'Deshacer', denied: 'Permitir' } as const;

function Row({ row, connection, agents }: { row: AreaRow; connection: ConnectionKey; agents: ReturnType<typeof useAgents> }) {
  const id = revokedKey(connection, row.key);
  const failure = agents.failureOf(id, row.state === 'granted');
  const act = row.state === 'granted' ? agents.revoke : row.state === 'revoked' ? agents.undo : agents.grant;
  // Taking back something that writes is the action of the page; the rest is quiet.
  const filled = row.kind === 'write' && row.state !== 'denied';
  const Key = filled ? SecondaryKey : QuietButton;
  return (
    <li className="py-2.5">
      <div className="grid min-h-10 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3">
        <AgentGlyph
          name={row.state !== 'granted' ? 'nunca' : row.kind === 'write' ? 'editar' : 'leer'}
          className="text-pv-body mt-px self-start"
        />
        <div className="min-w-0">
          <span className={`block text-base leading-[22px] font-semibold ${row.state === 'granted' ? '' : 'text-pv-mute'}`}>{row.label}</span>
          <span id={`${keyId(row.key)}-meta`} className={`block text-sm leading-5 ${row.state === 'granted' ? 'text-pv-body' : 'text-pv-mute'}`}>
            {unbroken(row.meta)}
          </span>
        </div>
        <Key
          id={keyId(row.key)}
          className={filled ? '!px-3.5' : '-mr-3.5 !px-3.5'}
          aria-disabled={agents.isBusy(id) || undefined}
          aria-label={`${VERB[row.state]}: ${row.label}`}
          aria-describedby={`${keyId(row.key)}-meta`}
          onClick={() => void act(connection, row.key, row.label)}
        >
          {VERB[row.state]}
        </Key>
      </div>
      {failure && (
        <div className="pt-1.5 pl-8">
          <Outcome ok={false}>{failure}</Outcome>
        </div>
      )}
    </li>
  );
}

function Block({ id, title, hint, rows, render }: { id: string; title: string; hint?: string; rows: AreaRow[]; render: (row: AreaRow) => ReactNode }) {
  return (
    <Section id={id} title={title} meta={hint}>
      {rows.length > 0 && <ListCard>{rows.map(render)}</ListCard>}
    </Section>
  );
}

export function Areas({ data, connection, agents }: { data: Permissions; connection: ConnectionKey; agents: ReturnType<typeof useAgents> }) {
  const { writes, reads, denied } = areaRows(data, connection, agents.revoked, new Date());
  const render = (row: AreaRow) => <Row key={`${connection}:${row.key}`} row={row} connection={connection} agents={agents} />;
  const holds = (rows: AreaRow[]) => rows.some((row) => row.state === 'granted');
  const readHint = !holds(reads) ? 'Nada por ahora.' : connectionState(data, connection) === 'never' ? 'Desde que lo conectes.' : undefined;
  return (
    <>
      <Block id="puede-escribir" title="Puede escribir" hint={holds(writes) ? 'Por eso vence solo.' : 'Nada por ahora.'} rows={writes} render={render} />
      <Block id="puede-leer" title="Puede leer" hint={readHint} rows={reads} render={render} />
      {denied.length > 0 && <Block id="no-puede" title="No puede" rows={denied} render={render} />}
    </>
  );
}
