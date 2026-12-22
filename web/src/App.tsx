import { Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Suspense, useEffect } from 'react';
import { Layout } from './components/Layout.tsx';
import { useAuth } from './lib/auth.tsx';
import { fetchOnboarding } from './lib/api.ts';
import { legacyPlanTarget, legacyRouteTarget } from './lib/legacyRoutes.ts';
import { Ahora } from './panel/routes/Ahora.tsx';
import { lazyPage, loadPage, prefetchPages, type Load } from './lib/lazyPage.ts';
import { Skeleton } from './panel/ui/Skeleton.tsx';

// Only the shell and Ahora travel in the first file (lib/lazyPage.ts).
const hoy = () => import('./panel/routes/Hoy.tsx');
const Hoy = lazyPage(hoy, 'Hoy');
const kept = () => import('./panel/routes/Kept.tsx');
const HoyAula = lazyPage(kept, 'HoyAula');
const HoyAulaEscondidas = lazyPage(kept, 'HoyAulaEscondidas');
const HoySemana = lazyPage(kept, 'HoySemana');
const NotasCursoAula = lazyPage(kept, 'NotasCursoAula');
const NotasHistorial = lazyPage(kept, 'NotasHistorial');
const notas = () => import('./panel/routes/Notas.tsx');
const Notas = lazyPage(notas, 'Notas');
const notasCurso = () => import('./panel/routes/NotasCurso.tsx');
const NotasCurso = lazyPage(notasCurso, 'NotasCurso');
const carrera = () => import('./panel/routes/Carrera.tsx');
const Carrera = lazyPage(carrera, 'Carrera');
const dinero = () => import('./panel/routes/Dinero.tsx');
const Dinero = lazyPage(dinero, 'Dinero');
const inscripcion = () => import('./panel/routes/Inscripcion.tsx');
const Inscripcion = lazyPage(inscripcion, 'Inscripcion');
const InscripcionAnterior = lazyPage(inscripcion, 'InscripcionAnterior');
const InscripcionBaja = lazyPage(inscripcion, 'InscripcionBaja');
const InscripcionCiclo = lazyPage(inscripcion, 'InscripcionCiclo');
const InscripcionHoja = lazyPage(inscripcion, 'InscripcionHoja');
const InscripcionMas = lazyPage(inscripcion, 'InscripcionMas');
const InscripcionMaterias = lazyPage(inscripcion, 'InscripcionMaterias');
const InscripcionRevisar = lazyPage(inscripcion, 'InscripcionRevisar');
const InscripcionSeccion = lazyPage(inscripcion, 'InscripcionSeccion');
const tramites = () => import('./panel/routes/Tramites.tsx');
const Tramites = lazyPage(tramites, 'Tramites');
const retencion = () => import('./panel/tramites/RetencionPage.tsx');
const RetencionPage = lazyPage(retencion, 'RetencionPage');
const cambios = () => import('./panel/routes/Cambios.tsx');
const Cambios = lazyPage(cambios, 'Cambios');
const ajustes = () => import('./panel/routes/Ajustes.tsx');
const Ajustes = lazyPage(ajustes, 'Ajustes');
const empezar = () => import('./panel/routes/Empezar.tsx');
const Empezar = lazyPage(empezar, 'Empezar');
const Entrar = lazyPage(empezar, 'Entrar');
// Development only: the build does not carry it.
const Piezas = import.meta.env.DEV ? lazyPage(() => import('./panel/routes/Piezas.tsx'), 'Piezas') : null;

// The file each address opens with, first match wins.
const FIRST: [RegExp, Load][] = [
  [/^\/hoy\/./, kept],
  [/^\/hoy/, hoy],
  [/^\/notas\/(historial|[^/]+\/aula)/, kept],
  [/^\/notas\/./, notasCurso],
  [/^\/notas/, notas],
  [/^\/carrera/, carrera],
  [/^\/dinero/, dinero],
  [/^\/inscripcion/, inscripcion],
  [/^\/tramites\/./, retencion],
  [/^\/tramites/, tramites],
  [/^\/cambios/, cambios],
  [/^\/ajustes/, ajustes],
];

/** Brings the file of the address before the first draw, so nothing flashes. */
export async function loadFirstPage(pathname: string): Promise<void> {
  const load = FIRST.find(([address]) => address.test(pathname))?.[1];
  // Offline or a file of an older build: the screen itself asks again and says so.
  if (load) await loadPage(load).catch(() => undefined);
}

// El mapeo vive en lib/legacyRoutes.ts para poder probarlo sin montar router.
function LegacyPlanRedirect() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  return <Navigate to={legacyPlanTarget(pathname, params)} replace />;
}

// Lo que no es una dirección del Panel: si era una pantalla vieja (/horario,
// /aula/12, /academico...) se manda a su casa nueva con su query; si no, al
// inicio. Un bookmark viejo no puede caer en un 404.
function LegacyOrHome() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  return <Navigate to={legacyRouteTarget(pathname, params) ?? '/'} replace />;
}

export function App() {
  useEffect(() => prefetchPages(), []);
  return (
    <Suspense fallback={<main className="text-pv-mute flex min-h-full items-center justify-center text-sm">Abriendo mikampus…</main>}>
      <Pages />
    </Suspense>
  );
}

function Pages() {
  const { loading, authenticated } = useAuth();
  // El primer uso se resuelve antes que la cuenta: sin modo elegido ni navegador
  // no hay nada que mikampus pueda hacer con una contraseña.
  const onboarding = useQuery({ queryKey: ['onboarding'], queryFn: fetchOnboarding, enabled: !authenticated });
  const needsSetup =
    !authenticated && onboarding.data != null && ['mode', 'prerequisites', 'browser'].includes(onboarding.data.step);

  if (loading || (!authenticated && onboarding.isLoading)) {
    return <main className="text-pv-mute flex min-h-full items-center justify-center text-sm">Abriendo mikampus…</main>;
  }

  if (needsSetup) return <Empezar />;
  // La dirección no cambia al entrar: un enlace a /notas abre Notas después.
  if (!authenticated) return <Entrar />;

  return (
    <Routes>
      <Route
        path="*"
        element={
          <Layout>
            <Suspense fallback={<Skeleton lines={6} label="Abriendo la pantalla" />}>
              <Routes>
                {/* El mapa del Panel (DESIGN.md): cuatro destinos y páginas
                    empujadas. Cada ruta es un archivo en panel/routes/ que por
                    ahora pinta la pantalla vieja que la cubre, o dice que no
                    está lista. */}
                <Route path="/" element={<Ahora />} />
                <Route path="/hoy" element={<Hoy />} />
                {/* Lo que el diseño nuevo no pinta y no se puede perder vive como
                    página empujada de su destino (routes/Kept.tsx). */}
                <Route path="/hoy/semana" element={<HoySemana />} />
                <Route path="/hoy/aula" element={<HoyAula />} />
                <Route path="/hoy/aula/escondidas" element={<HoyAulaEscondidas />} />
                <Route path="/notas" element={<Notas />} />
                <Route path="/notas/historial" element={<NotasHistorial />} />
                <Route path="/notas/:courseId" element={<NotasCurso />} />
                <Route path="/notas/:courseId/aula" element={<NotasCursoAula />} />
                <Route path="/carrera" element={<Carrera />} />
                <Route path="/dinero" element={<Dinero />} />
                <Route path="/inscripcion" element={<Inscripcion />} />
                <Route path="/inscripcion/ciclo" element={<InscripcionCiclo />} />
                <Route path="/inscripcion/materias" element={<InscripcionMaterias />} />
                <Route path="/inscripcion/seccion/:courseId" element={<InscripcionSeccion />} />
                <Route path="/inscripcion/baja/:classNbr" element={<InscripcionBaja />} />
                <Route path="/inscripcion/revisar" element={<InscripcionRevisar />} />
                <Route path="/inscripcion/hoja" element={<InscripcionHoja />} />
                <Route path="/inscripcion/mas" element={<InscripcionMas />} />
                <Route path="/inscripcion/anterior" element={<InscripcionAnterior />} />
                <Route path="/tramites" element={<Tramites />} />
                <Route path="/tramites/retencion/:id" element={<RetencionPage />} />
                <Route path="/cambios" element={<Cambios />} />
                <Route path="/ajustes/*" element={<Ajustes />} />
                {/* Every Panel piece on one page, to look at them while building.
                    Development only: the build does not carry it. */}
                {Piezas && <Route path="/piezas" element={<Piezas />} />}

                {/* Planear se fusionó dentro del workspace de Inscripción (P2).
                    Los redirects conservan el plan abierto y mandan a la etapa
                    equivalente: un bookmark viejo no puede caer en un 404. */}
                <Route path="/planear" element={<LegacyPlanRedirect />} />
                <Route path="/planner" element={<LegacyPlanRedirect />} />
                <Route path="/builder" element={<LegacyPlanRedirect />} />
                {/* La mesa se absorbió en la etapa "grupos" del recorrido. Era el
                    mismo trabajo en otro destino, y encima abría siempre en el
                    ciclo siguiente sin selector: el día que cerraba tu
                    modificación, "Armar el ciclo" te llevaba a un ciclo con cinco
                    materias publicadas. */}
                <Route path="/mesa" element={<LegacyPlanRedirect />} />
                {/* /horario, /aula, /academico, /trayectoria, /ciclo y /holds
                    tienen casa nueva (lib/legacyRoutes.ts); el resto, al inicio. */}
                <Route path="*" element={<LegacyOrHome />} />
              </Routes>
            </Suspense>
          </Layout>
        }
      />
    </Routes>
  );
}
