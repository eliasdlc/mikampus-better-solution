import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { chooseRuntimeMode, fetchOnboarding, startBrowserInstall, type OnboardingState } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { Field, Outcome } from '../ajustes/pieces.tsx';
import { Card } from '../ui/Card.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MainKey, QuietButton } from '../ui/Keys.tsx';

// Everything before there is a session: the first run and signing in again.
//
// One step is open at a time, in the order the agent needs them: where it runs,
// the browser it reads with, and only then the account. A password asked before
// there is a browser could not be checked, and somebody would have to hold it.

const STEPS = ['Dónde corre', 'El navegador', 'Tu cuenta'] as const;

function Frame({ title, lead, step, children }: { title: string; lead: ReactNode; step: number | null; children: ReactNode }) {
  return (
    <main
      id="contenido"
      className="mx-auto grid min-h-full w-full max-w-[1080px] content-start gap-x-16 gap-y-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_440px] lg:content-center lg:px-8"
    >
      <header className="flex flex-col gap-4">
        <p className="font-display m-0 text-lg leading-6">mikampus</p>
        <h1 className="font-display m-0 text-[32px] leading-[36px] text-balance lg:mt-6 lg:text-[48px] lg:leading-[52px]">{title}</h1>
        <p className="text-pv-body m-0 max-w-[46ch] text-[17px] leading-[26px]">{lead}</p>
        {step !== null && (
          <ol className="m-0 mt-1 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-[15px] leading-5" aria-label="Pasos">
            {STEPS.map((name, i) => (
              <li
                key={name}
                aria-current={i === step ? 'step' : undefined}
                className={`flex items-center gap-1.5 ${i === step ? 'font-semibold' : 'text-pv-mute'}`}
              >
                <Icon name={i < step ? 'ok' : i === step ? 'curso' : 'pend'} label={i < step ? 'Listo:' : undefined} />
                {name}
              </li>
            ))}
          </ol>
        )}
      </header>
      <div className="flex flex-col gap-4">
        {children}
        <p className="text-pv-mute m-0 px-1 text-sm leading-5">
          mikampus no está afiliado a la PUCMM. Lo usas con tu propia cuenta y bajo tu responsabilidad.
        </p>
      </div>
    </main>
  );
}

const WELCOME = 'Tu semestre en un solo lugar';
const WELCOME_LEAD = 'Junta MiCampus y la PVA y te dice qué toca ahora. Corre en tu equipo y no le manda tus datos a nadie más.';

/** The first run: where it runs, and the browser. The account is SignIn. */
export function Empezar() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['onboarding'] });
  const state = useQuery({
    queryKey: ['onboarding'],
    queryFn: fetchOnboarding,
    // The agent downloads, not this tab: closing it stops nothing.
    refetchInterval: (query) => (query.state.data?.browser.install.status === 'running' ? 800 : false),
  });
  const mode = useMutation({ mutationFn: chooseRuntimeMode, onSuccess: refresh });
  const install = useMutation({ mutationFn: startBrowserInstall, onSuccess: refresh });
  const data = state.data;
  if (!data) return null;
  const failure = mode.error ?? install.error;

  return (
    <Frame title={WELCOME} lead={WELCOME_LEAD} step={data.step === 'mode' ? 0 : 1}>
      {data.step === 'mode' ? (
        <Card title="¿Dónde va a correr?">
          <p className="text-pv-body m-0 text-[15px] leading-[22px]">
            Lee tus plataformas mientras el equipo esté encendido y con internet. Si lo apagas, se pone al día cuando vuelvas.
          </p>
          <div className="flex flex-col gap-2">
            <MainKey disabled={mode.isPending} onClick={() => mode.mutate('desktop')}>
              En esta computadora
            </MainKey>
            <QuietButton disabled={mode.isPending} onClick={() => mode.mutate('home-server')}>
              En un equipo que nunca apago
            </QuietButton>
          </div>
        </Card>
      ) : data.step === 'prerequisites' ? (
        <Missing state={data} retry={() => void refresh()} />
      ) : (
        <Browser state={data} pending={install.isPending} start={() => install.mutate()} />
      )}
      {failure && <Outcome ok={false}>No se pudo seguir: {failure.message}</Outcome>}
    </Frame>
  );
}

function Missing({ state, retry }: { state: OnboardingState; retry: () => void }) {
  return (
    <Card title="A tu equipo le falta algo">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {state.prerequisites
          .filter((check) => !check.ok)
          .map((check) => (
            <li key={check.id} className="flex items-start gap-2.5 text-[15px] leading-[22px]">
              <Icon name="falla" className="mt-px size-5" />
              <span className="min-w-0">
                <span className="font-semibold">{check.label}</span>
                <span className="text-pv-body block break-words">{check.detail}</span>
              </span>
            </li>
          ))}
      </ul>
      <MainKey onClick={retry}>Revisar otra vez</MainKey>
    </Card>
  );
}

function Browser({ state, pending, start }: { state: OnboardingState; pending: boolean; start: () => void }) {
  const { install } = state.browser;
  return (
    <Card title="Un navegador solo para mikampus">
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">
        No encontré Chrome ni Chromium. Descargo uno aparte, en la carpeta de mikampus: no se instala en tu sistema ni toca el tuyo.
      </p>
      {install.status === 'running' ? (
        <div className="flex flex-col gap-2">
          <div
            className="bg-pv-d3 h-[18px] overflow-hidden rounded-[4px]"
            role="progressbar"
            aria-label="Descarga del navegador"
            aria-valuenow={install.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="bg-pv-d1 h-full transition-[width] duration-300" style={{ width: `${install.percent}%` }} />
          </div>
          <p className="m-0 text-[15px] leading-[22px]">
            <span className="font-mono font-semibold">{install.percent} %</span>. Puedes cerrar esta pestaña, la descarga sigue.
          </p>
        </div>
      ) : (
        <>
          {install.status === 'error' && <Outcome ok={false}>No se pudo descargar: {install.error}</Outcome>}
          <MainKey disabled={pending} onClick={start}>
            {install.status === 'error' ? 'Descargar otra vez' : 'Descargar el navegador'}
          </MainKey>
        </>
      )}
    </Card>
  );
}

/** Signing in: the last step of the first run, and the door every time after. */
export function Entrar() {
  const { login, sessionLost } = useAuth();
  const onboarding = useQuery({ queryKey: ['onboarding'], queryFn: fetchOnboarding });
  const first = onboarding.data?.account === false;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const signIn = useMutation({ mutationFn: () => login({ username: username.trim(), password }) });
  const ready = username.trim() !== '' && password !== '' && !signIn.isPending;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready) signIn.mutate();
  }

  return (
    <Frame title={first ? WELCOME : 'Entra otra vez'} lead={first ? WELCOME_LEAD : 'Lo que ya leí sigue guardado en este equipo.'} step={first ? 2 : null}>
      <Card title="Tu cuenta de la PUCMM">
        {sessionLost && <Outcome ok={false}>MiCampus cerró tu sesión. Entra para seguir leyendo.</Outcome>}
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <Field label="Usuario de MiCampus" value={username} onChange={setUsername} autoComplete="username" />
          <Field label="Contraseña" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
          {signIn.error && <Outcome ok={false}>{signIn.error.message}</Outcome>}
          <MainKey type="submit" disabled={!ready}>
            {signIn.isPending ? 'Entrando a MiCampus…' : 'Entrar'}
          </MainKey>
        </form>
        <p className="text-pv-body m-0 flex items-start gap-2.5 text-sm leading-5">
          <Icon name="llave" className="size-5" />
          <span>
            {signIn.isPending
              ? 'MiCampus tarda hasta un minuto en contestar.'
              : 'Tu contraseña va al llavero de tu sistema. Si no tienes uno, a un archivo que solo tu usuario puede leer.'}
          </span>
        </p>
      </Card>
    </Frame>
  );
}
