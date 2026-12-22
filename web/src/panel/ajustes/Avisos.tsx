import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../ui/PageHeader.tsx';
import { SecondaryKey } from '../ui/Keys.tsx';
import { Switch } from '../ui/Switch.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { OfflineState } from '../ui/States.tsx';
import { longDate, time as clock } from '../format.ts';
import { fetchAvisos, saveAvisos, type AvisoSettings, type AvisosResponse } from './avisos/api.ts';
import { HourSheet } from './avisos/HourSheet.tsx';
import { BeforeClass, OutsideChannels } from './avisos/Quiet.tsx';
import { ListCard, Section, SettingRow } from './avisos/parts.tsx';

// Avisos (DESIGN.md, Ajustes round 4; mock `ajustes-avisos`): one digest a day
// at the hour the student picks, and apart from it only three things that
// cannot be undone. Below, quiet, what the student turns on by hand. The index
// around this page is the Ajustes shell's; this is the content of the section.
export function Avisos() {
  const qc = useQueryClient();
  const avisos = useQuery({ queryKey: ['avisos'], queryFn: fetchAvisos });
  const [hourOpen, setHourOpen] = useState(false);
  const save = useMutation({
    mutationFn: saveAvisos,
    onSuccess: (fresh) => {
      qc.setQueryData(['avisos'], fresh);
      setHourOpen(false);
    },
  });
  const change = (next: Partial<AvisoSettings>) => save.mutate(next);
  const data = avisos.data;

  return (
    <>
      <PageHeader title="Avisos" back={{ to: '/ajustes' }} />
      {avisos.isPending ? (
        <div className="flex flex-col gap-5">
          <Skeleton lines={3} />
          <Skeleton lines={4} />
        </div>
      ) : !data ? (
        <OfflineState action={<SecondaryKey onClick={() => avisos.refetch()}>Probar otra vez</SecondaryKey>} />
      ) : (
        <div className="flex flex-col gap-8">
          <div className="grid grid-cols-1 items-start gap-6 min-[1240px]:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-5">
              <Digest settings={data.settings} onHour={() => setHourOpen(true)} onChange={change} pending={save.isPending} />
              <Apart data={data} onChange={change} pending={save.isPending} />
            </div>
            <Preview digest={data.digest} enabled={data.settings.digestEnabled} today={data.generatedAt.slice(0, 10)} />
          </div>
          {save.error && !hourOpen && (
            <p role="alert" className="m-0 px-1 text-sm leading-5">
              No pude guardar el cambio: {(save.error as Error).message}
            </p>
          )}
          <div className="grid grid-cols-1 items-start gap-6 min-[1240px]:grid-cols-2">
            <BeforeClass />
            <OutsideChannels />
          </div>
        </div>
      )}
      {data && (
        <HourSheet
          open={hourOpen}
          value={data.settings.time}
          onClose={() => setHourOpen(false)}
          onSave={(time) => change({ time })}
          pending={save.isPending}
          error={save.error ? (save.error as Error).message : null}
        />
      )}
    </>
  );
}

function Digest({
  settings,
  onHour,
  onChange,
  pending,
}: {
  settings: AvisoSettings;
  onHour: () => void;
  onChange: (next: Partial<AvisoSettings>) => void;
  pending: boolean;
}) {
  const hour = clock(settings.time);
  return (
    <Section id="dl-t" title="Un resumen al día" meta="Todo lo de hoy y lo que cambió, en un solo aviso.">
      <ListCard>
        <SettingRow
          title="Hora"
          meta="también los fines de semana"
          trailing={
            <SecondaryKey onClick={onHour} aria-label={`Cambiar la hora del resumen, ${hour}`} className="px-3.5">
              {hour}
            </SecondaryKey>
          }
        />
        <li>
          <Switch
            checked={settings.digestEnabled}
            disabled={pending}
            onChange={(digestEnabled) => onChange({ digestEnabled })}
            label="Recibir el resumen"
            description="si lo apagas, todo sigue en Ahora y Hoy"
          />
        </li>
      </ListCard>
    </Section>
  );
}

function Apart({
  data,
  onChange,
  pending,
}: {
  data: AvisosResponse;
  onChange: (next: Partial<AvisoSettings>) => void;
  pending: boolean;
}) {
  const { apart } = data;
  // What the data does not say is said: a date mikampus does not have gives no
  // notice, and the row says it cannot warn yet.
  const payment = apart.payment.known ? `24 h antes de que venza; el próximo, ${longDate(apart.payment.dueAt)}` : '24 h antes de que venza. Aún no sé cuándo vence tu próximo pago, así que no puedo avisarte todavía.';
  const appointment = apart.appointment.known
    ? `24 h antes y cuando abra; la tuya, ${longDate(apart.appointment.startsAt)}`
    : '24 h antes y cuando abra. Aún no sé la fecha de tu cita.';
  return (
    <Section id="ap-t" title="Avisos aparte" meta="Solo por lo que no se deshace.">
      <ListCard>
        <li>
          <Switch
            checked={data.settings.apartEnabled}
            disabled={pending}
            onChange={(apartEnabled) => onChange({ apartEnabled })}
            label="Avisar aparte por estas 3 cosas"
          />
        </li>
        <SettingRow
          // The mock's checklist glyph is not in iconData yet; the hourglass says "before it closes".
          icon="espera"
          title="Un cuestionario de un solo intento"
          meta={
            apart.quiz.known
              ? '24 h antes de que cierre'
              : '24 h antes de que cierre. Aún no puedo: la PVA no me dice cuántos intentos tiene.'
          }
        />
        <SettingRow icon="pago" title="Un pago" meta={payment} />
        <SettingRow icon="hoy" title="Tu cita de inscripción" meta={appointment} />
      </ListCard>
    </Section>
  );
}

function Preview({ digest, enabled, today }: { digest: AvisosResponse['digest']; enabled: boolean; today: string }) {
  // The agent's day (Santo Domingo), not the browser's.
  const title =
    digest.state === 'preview' ? 'Así llegaría hoy' : digest.day === today ? 'Así llegó hoy' : `Así llegó el ${longDate(digest.day)}`;
  const meta =
    digest.state === 'preview'
      ? enabled
        ? 'Todavía no ha salido ninguno: esto es lo que diría ahora.'
        : 'Está apagado: esto es lo que diría ahora.'
      : digest.sentAt
        ? `Salió a las ${clock(digest.sentAt)}` // the time already ends in "m."
        : undefined;
  return (
    <Section id="dg-t" title={title} meta={meta}>
      <div className="bg-pv-sf flex flex-col gap-1 rounded-[20px] px-5 py-4 text-[15px] leading-[22px] shadow-[inset_0_0_0_1px_var(--pv-cardln)]">
        <b className="font-[650]">{digest.title}</b>
        {digest.lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </div>
    </Section>
  );
}
