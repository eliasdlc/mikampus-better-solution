import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createBackupNow,
  deleteAllMyData,
  exportBackupTo,
  fetchErasePreview,
  fetchStatus,
  type AgentStatus,
  type ErasePreview,
} from '../../lib/api.ts';
import { QuietButton, RedKey, SecondaryKey } from '../ui/Keys.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState } from '../ui/States.tsx';
import { Glyph } from './glyphs.tsx';
import { Command, Field, Group, Outcome, Panel } from './pieces.tsx';
import { sentence } from '../format.ts';
import { bytes, passwordPlace, whenRead } from './status.ts';

// Mis datos: the daily copy, going back to a copy, taking the data to a folder,
// where everything lives with its real size, and "Borrar todo", the only
// destructive thing in Ajustes and the only red one.

type Backup = AgentStatus['backup'];

const quoted = (file: string) => (/\s/.test(file) ? `"${file}"` : file);

export function MisDatos() {
  const now = new Date();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ['agent-status'], queryFn: fetchStatus, retry: false });
  const preview = useQuery({ queryKey: ['erase-preview'], queryFn: fetchErasePreview, retry: false });
  const [sheet, setSheet] = useState<null | 'restore' | 'export' | 'erase'>(null);
  const copy = useMutation({
    mutationFn: createBackupNow,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['agent-status'] });
      void queryClient.invalidateQueries({ queryKey: ['erase-preview'] });
    },
  });

  if (status.isPending) return <Skeleton lines={8} label="Cargando tus datos" />;
  if (status.isError && !status.data) {
    return <OfflineState action={<SecondaryKey onClick={() => void status.refetch()}>Reintentar</SecondaryKey>} />;
  }
  const backup = status.data!.backup;
  const place = passwordPlace(status.data!.credentialStore);
  const last = backup.lastSuccessfulAt
    ? sentence(`La última, ${whenRead(backup.lastSuccessfulAt, now)}`)
    : 'Todavía no hay ninguna.';

  return (
    <div className="grid items-start gap-6 min-[1280px]:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6">
        <Group title="Copias de seguridad" hint="Se guardan en esta laptop. Una copia en el mismo disco no te cubre si se pierde la laptop.">
          <Panel className="[&>*+*]:shadow-[0_-1px_0_var(--pv-ln)]">
            <ActionRow
              title="Una copia cada día"
              meta={`${last} Se guardan ${backup.keep}.`}
              action={
                <SecondaryKey onClick={() => copy.mutate()} disabled={copy.isPending}>
                  {copy.isPending ? 'Copiando' : 'Copiar ahora'}
                </SecondaryKey>
              }
            />
            <ActionRow
              title="Volver a una copia"
              meta="Cambia lo de mikampus, nunca lo de la universidad."
              action={<SecondaryKey onClick={() => setSheet('restore')}>Elegir</SecondaryKey>}
            />
          </Panel>
          {copy.isSuccess && <Outcome ok>Copia hecha y verificada.</Outcome>}
          {copy.isError && <Outcome ok={false}>No pude copiar: {copy.error.message}</Outcome>}
        </Group>

        <Group title="Llevarte tus datos">
          <Panel>
            <ActionRow
              title="Exportar todo"
              meta="Notas, horario, plan e historial, en la carpeta que elijas."
              action={
                <SecondaryKey onClick={() => setSheet('export')}>
                  <Glyph name="exportar" className="-ml-1 size-5" />
                  Exportar
                </SecondaryKey>
              }
            />
          </Panel>
        </Group>
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <Group title="Dónde viven">
          <div className="bg-pv-sf flex flex-col gap-3 rounded-[var(--pv-r-card)] p-4 shadow-[inset_0_0_0_1px_var(--pv-cardln)] lg:p-5">
            <p className="text-pv-body m-0 flex items-start gap-3 text-[15px] leading-[22px]">
              <Glyph name="datos" className="mt-px size-5" />
              <span>
                <strong className="text-pv-ink font-semibold">
                  {preview.data ? `En esta laptop, ${bytes(preview.data.totalBytes)}.` : 'En esta laptop.'}
                </strong>{' '}
                mikampus no tiene servidor propio ni cuenta tuya.
              </span>
            </p>
            <p className="text-pv-body m-0 flex items-start gap-3 text-[15px] leading-[22px]">
              <Glyph name="llave" className="mt-px size-5" />
              <span>
                {place.text} No entran en las copias ni en lo que exportas.
              </span>
            </p>
            {place.command && <Command command={place.command} />}
          </div>
        </Group>

        <Group title="Borrar todo" hint="Lo único aquí que no se deshace. La universidad no se entera: tus notas y tu inscripción siguen en su sitio.">
          <div>
            <SecondaryKey onClick={() => setSheet('erase')}>
              <Glyph name="borrar" className="-ml-1 size-5" />
              Borrar todo de esta laptop
            </SecondaryKey>
          </div>
        </Group>
      </div>

      <RestoreSheet open={sheet === 'restore'} onClose={() => setSheet(null)} backup={backup} now={now} />
      <ExportSheet open={sheet === 'export'} onClose={() => setSheet(null)} />
      <EraseSheet open={sheet === 'erase'} onClose={() => setSheet(null)} preview={preview.data ?? null} />
    </div>
  );
}

function ActionRow({ title, meta, action }: { title: string; meta: string; action: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
      <div className="min-w-[12rem] flex-1">
        <p className="m-0 text-base leading-[22px] font-semibold">{title}</p>
        <p className="text-pv-body m-0 text-sm leading-5">{meta}</p>
      </div>
      {action}
    </div>
  );
}

// Going back to a copy replaces the open database, so the web never does it:
// it lists the copies and gives the exact command, run with the agent stopped.
function RestoreSheet({ open, onClose, backup, now }: { open: boolean; onClose: () => void; backup: Backup; now: Date }) {
  const copies = [...backup.copies].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <Sheet open={open} onClose={onClose} title="Volver a una copia">
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">
        Volver a una copia reemplaza lo que mikampus tiene ahora, así que no lo hago desde aquí con el agente abierto. Primero detén el agente:
      </p>
      <Command command="mikampus stop" />
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">Después corre el comando de la copia que quieres. Verifico la copia antes de usarla.</p>
      {copies.length === 0 ? (
        <Outcome ok>Todavía no hay copias guardadas.</Outcome>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {copies.map((item) => (
            <li key={item.path} className="flex flex-col gap-1.5">
              <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-[15px] leading-[22px]">
                <span className="font-semibold">{whenRead(item.at, now)}</span>
                <span className="text-pv-mute font-mono text-[13px]">{bytes(item.bytes)}</span>
                {item.kind !== 'daily' && <span className="text-pv-mute text-sm">{item.kind === 'pre-upgrade' ? 'antes de actualizar' : item.kind}</span>}
              </p>
              <Command command={`mikampus restore ${quoted(item.path)}`} />
            </li>
          ))}
        </ul>
      )}
      <p className="text-pv-mute m-0 text-sm leading-5">Luego abre mikampus otra vez con <code className="font-mono text-[13px]">mikampus start</code>.</p>
    </Sheet>
  );
}

function ExportForm({ onDone }: { onDone?: () => void }) {
  const [directory, setDirectory] = useState('');
  const exportTo = useMutation({ mutationFn: exportBackupTo, onSuccess: () => onDone?.() });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (directory.trim()) exportTo.mutate(directory.trim());
      }}
    >
      <Field label="Carpeta o disco" value={directory} onChange={setDirectory} placeholder="/media/usb/mikampus" mono />
      <div>
        <SecondaryKey type="submit" disabled={!directory.trim() || exportTo.isPending}>
          <Glyph name="exportar" className="-ml-1 size-5" />
          {exportTo.isPending ? 'Exportando' : 'Exportar'}
        </SecondaryKey>
      </div>
      {exportTo.data && (
        <Outcome ok>
          Copia verificada en <code className="font-mono text-[13px] break-all">{exportTo.data.file}</code>, {bytes(exportTo.data.bytes)}.
          {exportTo.data.sameDisk ? ' Está en el mismo disco que tus datos: no te cubre si se pierde la laptop.' : ''}
        </Outcome>
      )}
      {exportTo.isError && <Outcome ok={false}>No pude exportar: {exportTo.error.message}</Outcome>}
    </form>
  );
}

function ExportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Exportar todo">
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">
        Hago una copia verificada de todo lo de mikampus en la carpeta que escribas. Tus contraseñas no van en ella.
      </p>
      <ExportForm />
    </Sheet>
  );
}

// "Borrar todo": the real list and sizes of erase-preview, what the web cannot
// erase while the agent runs, "Exportar antes", the typed word, and "Conservar
// mis datos" as the way out. If a secret could not be erased the API says so,
// and so does this sheet: never "listo".
function EraseSheet({ open, onClose, preview }: { open: boolean; onClose: () => void; preview: ErasePreview | null }) {
  const [exporting, setExporting] = useState(false);
  const erase = useMutation({
    mutationFn: () => deleteAllMyData(),
    onSuccess: () => window.location.assign('/'),
  });
  const now = preview ? preview.targets.filter((t) => t.exists && t.runtimeSafe) : [];
  const later = preview ? preview.targets.filter((t) => t.exists && !t.runtimeSafe) : [];
  const db = preview?.targets.find((t) => t.id === 'db');
  const keychain = preview?.external.find((item) => item.id === 'keychain');

  return (
    <Sheet open={open} onClose={onClose} title="Borrar todo de esta laptop">
      {!preview ? (
        <Skeleton lines={5} card={false} label="Leyendo lo que se borraría" />
      ) : (
        <>
          <p className="text-pv-body m-0 text-[15px] leading-[22px]">
            Hay {bytes(preview.totalBytes)} de mikampus en esta laptop y <strong className="text-pv-ink font-semibold">no hay forma de recuperarlos</strong>, tampoco desde las copias.
          </p>
          <ul aria-label="Lo que se borra ahora" className="m-0 flex list-none flex-col p-0 [&>li+li]:shadow-[0_-1px_0_var(--pv-ln)]">
            {db?.exists && <SizeRow label={`Tus datos: ${db.purpose.toLowerCase()}`} size={bytes(db.bytes)} />}
            {now.map((t) => (
              <SizeRow key={t.id} label={t.label} size={bytes(t.bytes)} />
            ))}
            {keychain && <SizeRow label="Contraseñas y llaves de acceso, del archivo y del llavero" size="" />}
          </ul>
          {later.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-pv-body m-0 text-[15px] leading-[22px]">
                Con el agente abierto no puedo quitar estos archivos ({later.map((t) => `${t.label.toLowerCase()}, ${bytes(t.bytes)}`).join('; ')}). Lo hace este comando, que detiene el agente primero:
              </p>
              <Command command="mikampus erase-data --yes" />
            </div>
          )}
          {preview.outsideReach.length > 0 && (
            <p className="text-pv-mute m-0 text-sm leading-5">
              Fuera de mi alcance: {preview.outsideReach.map((item) => `${item.label.toLowerCase()} (${item.purpose.replace(/\.$/, '')})`).join('; ')}.
            </p>
          )}
          <div className="bg-pv-bg flex flex-col gap-3 rounded-[var(--pv-r-key)] p-3.5">
            <p className="m-0 text-[15px] leading-[22px]">
              <strong className="font-semibold">No toca</strong> MiCampus, la PVA ni tu correo.
            </p>
            {exporting ? (
              <ExportForm />
            ) : (
              <div>
                <SecondaryKey onClick={() => setExporting(true)}>
                  <Glyph name="exportar" className="-ml-1 size-5" />
                  Exportar antes
                </SecondaryKey>
              </div>
            )}
          </div>
          <RedKey word="BORRAR" label={erase.isPending ? 'Borrando' : 'Borrar todo'} prompt="Escribe BORRAR para confirmar" onConfirm={() => erase.mutate()} pending={erase.isPending} />
          {erase.isError && (
            <Outcome ok={false}>
              No terminé de borrar. {sentence(erase.error.message)} Para ver qué quedó en el llavero, corre <code className="font-mono text-[13px]">mikampus llavero estado</code>.
            </Outcome>
          )}
          <QuietButton onClick={onClose}>Conservar mis datos</QuietButton>
        </>
      )}
    </Sheet>
  );
}

function SizeRow({ label, size }: { label: string; size: string }) {
  return (
    <li className="flex items-baseline justify-between gap-4 py-2">
      <span className="text-[15px] leading-[22px]">{label}</span>
      <span className="shrink-0 font-mono text-[13px]">{size}</span>
    </li>
  );
}
