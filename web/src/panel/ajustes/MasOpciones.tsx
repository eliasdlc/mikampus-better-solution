import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  checkForUpdate,
  exportDiagnosticsTo,
  fetchActions,
  fetchDiagnostics,
  fetchStatus,
  runSync,
  setBackupRetention,
  setSyncInterval,
  setUpdatePolicy,
} from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { resolveTheme, setTheme, type Theme } from '../../lib/theme.ts';
import { QuietButton, SecondaryKey } from '../ui/Keys.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { Switch } from '../ui/Switch.tsx';
import { fetchSync } from './api.ts';
import { AvisosAntiguos } from './AvisosAntiguos.tsx';
import { Field, Group, Outcome, Panel } from './pieces.tsx';
import { bytes, whenRead } from './status.ts';

// Más opciones: what the old settings page did and the round 4 design does not
// draw (DESIGN.md: "sin mock: apariencia, diagnósticos y actualizaciones"),
// rebuilt with the pieces of the Panel so nothing is lost. The notification
// settings stay here too until the Avisos page carries them.

export function MasOpciones() {
  return (
    <div className="grid items-start gap-6 min-[1280px]:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6">
        <Apariencia />
        <Sesion />
        <Lectura />
        <Copias />
        <Actualizaciones />
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <Agente />
        <Diagnosticos />
        <Historial />
        <AvisosAntiguos />
      </div>
    </div>
  );
}

function Apariencia() {
  const [theme, set] = useState<Theme>(resolveTheme());
  const choose = (next: Theme) => {
    setTheme(next);
    set(next);
  };
  return (
    <Group title="Apariencia">
      <div role="group" aria-label="Tema" className="bg-pv-sf2 flex gap-1 rounded-[var(--pv-r-key)] p-1">
        {(['light', 'dark'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={theme === option}
            onClick={() => choose(option)}
            className={`min-h-11 flex-1 rounded-[10px] text-[15px] font-semibold transition-colors duration-100 ${
              theme === option ? 'bg-pv-sf text-pv-ink shadow-[inset_0_0_0_1px_var(--pv-cardln)]' : 'text-pv-body hover:text-pv-ink'
            }`}
          >
            {option === 'light' ? 'Claro' : 'Oscuro'}
          </button>
        ))}
      </div>
    </Group>
  );
}

function Sesion() {
  const { me, logout } = useAuth();
  return (
    <Group title="Tu sesión" hint="Cerrar sesión borra la contraseña guardada en esta laptop; para volver, entras otra vez.">
      <Panel>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
          <p className="m-0 min-w-[12rem] flex-1 text-base leading-[22px]">
            Entraste como <span className="font-semibold">{me?.user?.username ?? 'tu cuenta'}</span>.
          </p>
          <SecondaryKey onClick={() => void logout()}>Cerrar sesión</SecondaryKey>
        </div>
      </Panel>
    </Group>
  );
}

const INTERVALS = [0, 15, 30, 60, 180, 360, 720, 1440].map((min) => min * 60_000);
const intervalLabel = (ms: number) =>
  ms === 0 ? 'Cada fuente a su ritmo' : ms < 3_600_000 ? `Cada ${ms / 60_000} min` : ms === 3_600_000 ? 'Cada hora' : `Cada ${ms / 3_600_000} h`;

function Lectura() {
  const queryClient = useQueryClient();
  const id = useId();
  const sync = useQuery({ queryKey: ['ajustes', 'sync'], queryFn: fetchSync, retry: false });
  const interval = useMutation({
    mutationFn: setSyncInterval,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['ajustes', 'sync'] }),
  });
  const refresh = useMutation({
    mutationFn: () => runSync({ force: true }),
    onSuccess: () => void queryClient.invalidateQueries(),
  });
  const range = sync.data?.interval;
  const options = range ? INTERVALS.filter((ms) => ms === 0 || (ms >= range.minMs && ms <= range.maxMs)) : [];
  const updated = refresh.data?.results.filter((r) => r.status === 'updated').length ?? 0;
  return (
    <Group title="Lectura automática" hint="Cada cuánto vuelvo a leer lo que ya está guardado. Cambiarlo no sale a ninguna plataforma.">
      <Panel>
        <div className="flex flex-wrap items-end gap-3 py-3.5">
          <label htmlFor={id} className="flex min-w-[12rem] flex-1 flex-col gap-1.5 text-[15px] leading-[22px]">
            <span>Leer otra vez</span>
            <select
              id={id}
              disabled={!range || interval.isPending}
              value={range?.ms ?? ''}
              onChange={(e) => interval.mutate(Number(e.target.value))}
              className="bg-pv-bg text-pv-ink min-h-12 rounded-[var(--pv-r-key)] border-0 px-3 text-base shadow-[inset_0_0_0_1.5px_var(--pv-mute)]"
            >
              {range && !options.includes(range.ms) && <option value={range.ms}>{intervalLabel(range.ms)}</option>}
              {options.map((ms) => (
                <option key={ms} value={ms}>
                  {intervalLabel(ms)}
                </option>
              ))}
            </select>
          </label>
          <SecondaryKey onClick={() => refresh.mutate()} disabled={refresh.isPending}>
            {refresh.isPending ? 'Leyendo' : 'Leer todo ahora'}
          </SecondaryKey>
        </div>
      </Panel>
      {refresh.isSuccess && (
        <Outcome ok>{updated ? `Leí otra vez ${updated} ${updated === 1 ? 'fuente' : 'fuentes'}.` : 'Todo seguía al día; no hizo falta salir a ninguna plataforma.'}</Outcome>
      )}
      {refresh.isError && <Outcome ok={false}>No pude leer: {refresh.error.message}</Outcome>}
      {interval.isError && <Outcome ok={false}>No pude cambiarlo: {interval.error.message}</Outcome>}
    </Group>
  );
}

function Copias() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['agent-status'], queryFn: fetchStatus, retry: false });
  const [keep, setKeep] = useState('');
  const save = useMutation({
    mutationFn: (n: number) => setBackupRetention(n),
    onSuccess: () => {
      setKeep('');
      void queryClient.invalidateQueries({ queryKey: ['agent-status'] });
    },
  });
  const current = status.data?.backup.keep;
  const value = Number(keep);
  return (
    <Group title="Copias que se guardan" hint={status.data ? `En ${status.data.backup.directory}.` : undefined}>
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3 py-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (Number.isInteger(value) && value >= 1) save.mutate(value);
          }}
        >
          <div className="min-w-[10rem] flex-1">
            <Field label={current ? `Ahora se guardan ${current}` : 'Cuántas guardar'} type="number" value={keep} onChange={setKeep} placeholder={current ? String(current) : '7'} />
          </div>
          <SecondaryKey type="submit" disabled={!Number.isInteger(value) || value < 1 || save.isPending}>
            Guardar
          </SecondaryKey>
        </form>
      </Panel>
      {save.isError && <Outcome ok={false}>No pude cambiarlo: {save.error.message}</Outcome>}
    </Group>
  );
}

function Actualizaciones() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['agent-status'], queryFn: fetchStatus, retry: false });
  const check = useMutation({ mutationFn: checkForUpdate, onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['agent-status'] }) });
  const policy = useMutation({
    mutationFn: setUpdatePolicy,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['agent-status'] }),
  });
  const update = status.data?.update;
  const allowed = update?.policy !== 'off';
  return (
    <Group title="Actualizaciones" hint="No busco versiones por mi cuenta: pregunto a GitHub una vez cuando pulsas Buscar.">
      <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
        <Switch
          label="Buscar cuando lo pida"
          description={allowed ? 'Encendido: el botón de abajo pregunta una vez.' : 'Apagado: no sale ni una consulta.'}
          checked={allowed}
          disabled={!update || policy.isPending}
          onChange={(on) => policy.mutate(on ? 'manual' : 'off')}
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
          <p className="text-pv-body m-0 min-w-[12rem] flex-1 text-sm leading-5">
            {status.data ? `Tienes la versión ${status.data.agent.version}.` : null}
          </p>
          <SecondaryKey onClick={() => check.mutate()} disabled={!allowed || check.isPending}>
            {check.isPending ? 'Buscando' : 'Buscar'}
          </SecondaryKey>
        </div>
      </Panel>
      {check.data && (
        <Outcome ok={check.data.status !== 'error'}>
          {check.data.status === 'update-available'
            ? `Hay una versión ${check.data.latest}; tienes la ${check.data.current}. Se instala con mikampus update.`
            : check.data.status === 'error'
              ? `No pude preguntar: ${check.data.error}`
              : `Estás en la última versión, la ${check.data.current}.`}
        </Outcome>
      )}
    </Group>
  );
}

function Agente() {
  const status = useQuery({ queryKey: ['agent-status'], queryFn: fetchStatus, retry: false });
  const now = new Date();
  if (status.isPending) return <Skeleton lines={4} label="Cargando el estado del agente" />;
  const data = status.data;
  if (!data) return null;
  const facts: [string, string][] = [
    ['Agente', data.agent.running ? `Abierto${data.agent.startedAt ? ` desde ${whenRead(data.agent.startedAt, now)}` : ''}` : 'Cerrado'],
    ['Modo', data.mode === 'home-server' ? 'Servidor en casa' : 'En esta laptop'],
    ['Versión', `${data.agent.version}, esquema ${data.schema.version}`],
  ];
  if (data.watcher) facts.push(['Vigilancia de cupos', data.watcher.pauseReason ? `En pausa: ${data.watcher.pauseReason}` : data.watcher.status]);
  if (data.schedule) facts.push(['Inscripción programada', data.schedule.state]);
  return (
    <Group title="Estado del agente" hint={data.power.note}>
      <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
        {facts.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
            <span className="text-pv-body text-sm leading-5">{label}</span>
            <span className="text-right text-[15px] leading-[22px] font-semibold">{value}</span>
          </div>
        ))}
      </Panel>
      {data.power.mustStayAwake && <Outcome ok={false}>Hay trabajo pendiente: no cierres la laptop ni la suspendas.</Outcome>}
      {data.monitoringGap && (
        <p className="text-pv-body m-0 px-1 text-sm leading-5">
          No vigilé entre {whenRead(data.monitoringGap.from, now)} y {whenRead(data.monitoringGap.to, now)}. Si un cupo abrió y cerró en ese tiempo, no lo puedo saber.
        </p>
      )}
    </Group>
  );
}

function Diagnosticos() {
  const diagnostics = useQuery({ queryKey: ['diagnostics'], queryFn: fetchDiagnostics, retry: false });
  const [directory, setDirectory] = useState('');
  const exportTo = useMutation({ mutationFn: exportDiagnosticsTo });
  const files = diagnostics.data?.files ?? [];
  return (
    <Group title="Diagnósticos" hint="Viven en la carpeta de mikampus. Las capturas pueden mostrar datos de MiCampus: revísalas antes de compartirlas.">
      <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
        {files.length === 0 ? (
          <p className="text-pv-body m-0 py-3.5 text-sm leading-5">{diagnostics.isPending ? 'Leyendo' : 'No hay diagnósticos guardados.'}</p>
        ) : (
          files.slice(0, 8).map((file) => (
            <div key={file.name} className="flex items-baseline justify-between gap-4 py-2.5">
              <span className="min-w-0 truncate font-mono text-[13px]">{file.name}</span>
              <span className="text-pv-mute shrink-0 text-sm">
                {bytes(file.bytes)}
                {file.pii ? ', captura' : ''}
              </span>
            </div>
          ))
        )}
        <form
          className="flex flex-wrap items-end gap-3 py-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (directory.trim()) exportTo.mutate(directory.trim());
          }}
        >
          <div className="min-w-[12rem] flex-1">
            <Field label="Exportar a la carpeta" value={directory} onChange={setDirectory} placeholder="/home/tu-usuario/diagnosticos" mono />
          </div>
          <SecondaryKey type="submit" disabled={!directory.trim() || exportTo.isPending}>
            Exportar
          </SecondaryKey>
        </form>
      </Panel>
      {exportTo.isSuccess && <Outcome ok>Exportados.</Outcome>}
      {exportTo.isError && <Outcome ok={false}>No pude exportarlos: {exportTo.error.message}</Outcome>}
    </Group>
  );
}

// What mikampus did in MiCampus for the student, with the portal's own answer.
function Historial() {
  const actions = useQuery({ queryKey: ['actions'], queryFn: fetchActions, retry: false });
  const [all, setAll] = useState(false);
  const now = new Date();
  const list = actions.data ?? [];
  const shown = all ? list : list.slice(0, 5);
  return (
    <Group title="Lo que hice en MiCampus" hint="Cada acción sobre tu matrícula y lo que MiCampus contestó.">
      <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
        {list.length === 0 ? (
          <p className="text-pv-body m-0 py-3.5 text-sm leading-5">{actions.isPending ? 'Leyendo' : 'Todavía no hay acciones.'}</p>
        ) : (
          shown.map((action) => (
            <div key={action.id} className="flex flex-col gap-0.5 py-2.5">
              <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-3 text-[15px] leading-[22px]">
                <span className="font-semibold">{action.detail ?? action.action}</span>
                <time dateTime={action.createdAt} className="text-pv-mute text-sm">
                  {whenRead(action.createdAt, now)}
                </time>
              </p>
              <p className={`m-0 text-sm leading-5 ${action.ok === false ? 'text-pv-ink font-semibold' : 'text-pv-body'}`}>
                {action.ok === false ? 'No salió: ' : ''}
                {action.portalResponse ?? 'MiCampus no confirmó el resultado.'}
              </p>
            </div>
          ))
        )}
      </Panel>
      {list.length > 5 && (
        <div>
          <QuietButton onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver las ${list.length}`}</QuietButton>
        </div>
      )}
    </Group>
  );
}
