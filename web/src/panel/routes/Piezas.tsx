import { useState, type ReactNode } from 'react';
import { Card, CardLink } from '../ui/Card.tsx';
import { Icon } from '../ui/Icon.tsx';
import { ICONS, type IconName } from '../ui/iconData.ts';
import { MainKey, QuietButton, RedKey, SecondaryKey } from '../ui/Keys.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Row, Rows } from '../ui/Row.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Skeleton } from '../ui/Skeleton.tsx';
import { EmptyState, FirstTime, OfflineState, PartialFailure } from '../ui/States.tsx';
import { Switch } from '../ui/Switch.tsx';
import { Tag } from '../ui/Tag.tsx';
import { Visor } from '../ui/Visor.tsx';
import { cycle, longDate, money, relativeThenExact, shortDate, time } from '../format.ts';

// Every piece of the Panel on one page, for looking at it (and for the next
// agents to copy from). It is not in the navigation: open `/piezas`. It uses
// synthetic values only.
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-pv-mute m-0 px-1 text-sm leading-5 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function Piezas() {
  const [on, setOn] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [erased, setErased] = useState(false);
  const now = new Date(2027, 0, 19, 13, 48);
  const icons = Object.keys(ICONS) as IconName[];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Piezas del Panel" back={{ to: '/ajustes' }} hint="Valores inventados. No es una pantalla de la app." />

      <Section title="Teclas">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <MainKey>Abrir el PDF</MainKey>
            <SecondaryKey>Elegir otra</SecondaryKey>
            <QuietButton>Más tarde</QuietButton>
            <MainKey disabled>Sin conexión</MainKey>
          </div>
          <p className="text-pv-mute m-0 text-sm leading-5">Una sola tecla naranja por vista. Baja 2 px al pulsarla.</p>
        </Card>
        <Card title="Lo que no se deshace" meta="tecla roja">
          {erased ? (
            <p className="m-0 text-[15px] leading-[22px]">Hecho. (En la app esto borra; aquí no hace nada.)</p>
          ) : (
            <RedKey word="BORRAR" label="Borrar todo" onConfirm={() => setErased(true)} />
          )}
        </Card>
      </Section>

      <Section title="Visor, cifras y formatos">
        <Card>
          <Visor figure="2 h 10 min" caption="quedan antes de la clase" label="Tiempo que falta" />
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[15px] leading-[22px]">
            <dt className="text-pv-mute">Monto</dt>
            <dd className="m-0 font-mono text-sm [font-stretch:87.5%]">{money(18450)}</dd>
            <dt className="text-pv-mute">Fecha corta</dt>
            <dd className="m-0">{shortDate('2027-01-22')}</dd>
            <dt className="text-pv-mute">Fecha larga</dt>
            <dd className="m-0">{longDate('2027-01-22')}</dd>
            <dt className="text-pv-mute">Relativa</dt>
            <dd className="m-0">{relativeThenExact('2027-01-22', now)}</dd>
            <dt className="text-pv-mute">Hora</dt>
            <dd className="m-0 font-mono text-sm [font-stretch:75%]">{time(now)}</dd>
            <dt className="text-pv-mute">Ciclo</dt>
            <dd className="m-0 font-mono text-sm [font-stretch:87.5%]">{cycle(2027, 1)}</dd>
          </dl>
        </Card>
      </Section>

      <Section title="Tarjeta, tarjeta enlace y filas">
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Esta semana" meta="PVA, 11:05">
            <Rows label="Esta semana">
              <Row icon="hoy" title="Ética profesional" meta="lun 18 ene, 7:00 a. m." trailing={<Tag>Clase</Tag>} />
              <Row icon="pago" title="Cuota 2 de 3" meta={relativeThenExact('2027-01-22', now)} trailing={money(18450)} />
              <Row icon="hecho" title="Cuestionario 1" meta="Entregado" muted />
            </Rows>
          </Card>
          <CardLink to="/dinero" title="Dinero" meta="vence el viernes">
            <span className="font-mono text-[30px] leading-[34px] font-semibold tracking-[-0.02em] [font-stretch:87.5%]">
              {money(18450)}
            </span>
            <span className="text-pv-body text-[15px] leading-[22px]">Toda la tarjeta es el enlace.</span>
          </CardLink>
        </div>
      </Section>

      <Section title="Etiquetas e interruptor">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <Tag>Entregada</Tag>
            <Tag icon="candado">frena tu inscripción</Tag>
            <Tag tone="ink" icon="aviso">
              Choca
            </Tag>
          </div>
          <Switch
            checked={on}
            onChange={setOn}
            label="Dinero"
            description="Mostrar esta tarjeta en Hoy. Se elige aquí, nunca en la tarjeta."
          />
        </Card>
      </Section>

      <Section title="Estados">
        <EmptyState title="No le debes ningún trámite a la universidad" next="Lo próximo con fecha: reinscripción, vie 22 ene." />
        <OfflineState readAt="la 1:48 p. m." />
        <PartialFailure
          source="la PVA"
          readAt="las 11:05 a. m."
          detail="MiCampus, Teams y el correo están al día."
          action={<MainKey>Entrar otra vez a la PVA</MainKey>}
        />
        <FirstTime title="Todavía no leí nada" action={<MainKey>Leer ahora</MainKey>}>
          Conecta tu cuenta y mikampus lee tu horario, tus notas y tus tareas.
        </FirstTime>
        <Card title="Cargando">
          <p className="text-pv-body m-0 text-sm leading-5">
            El esqueleto aparece solo si la carga pasa de 300 ms, con la forma del contenido y sin movimiento.
          </p>
          <Skeleton card={false} lines={3} />
        </Card>
      </Section>

      <Section title="Hoja">
        <Card>
          <div>
            <SecondaryKey onClick={() => setSheet(true)}>Abrir la hoja</SecondaryKey>
          </div>
        </Card>
        <Sheet open={sheet} onClose={() => setSheet(false)} title="Esto cambia en MiCampus">
          <p className="text-pv-body m-0 text-[15px] leading-[22px]">
            Una hoja es un diálogo: toma el foco, lo mantiene adentro y lo devuelve al cerrar. Escape la cierra.
          </p>
          <div className="flex flex-wrap gap-2">
            <MainKey onClick={() => setSheet(false)}>Listo</MainKey>
            <QuietButton onClick={() => setSheet(false)}>Conservar mis datos</QuietButton>
          </div>
        </Sheet>
      </Section>

      <Section title="Íconos (Phosphor, solo los que se usan)">
        <Card>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2 p-0">
            {icons.map((name) => (
              <li key={name} className="text-pv-body flex flex-col items-center gap-1 text-xs leading-4">
                <span className="flex gap-2">
                  <Icon name={name} className="size-6" />
                  <Icon name={name} duotone className="text-pv-ac size-6" />
                </span>
                {name}
              </li>
            ))}
          </ul>
        </Card>
      </Section>
    </div>
  );
}
