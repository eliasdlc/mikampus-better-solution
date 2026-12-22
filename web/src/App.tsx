import { Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Suspense, useEffect } from 'react';
import { Layout } from './components/Layout.tsx';
import { useAuth } from './lib/auth.tsx';
import { fetchOnboarding } from './lib/api.ts';
import { legacyPlanTarget, legacyRouteTarget } from './lib/legacyRoutes.ts';
import { Ahora } from './panel/routes/Ahora.tsx';
import { lazyPage, prefetchPages } from './lib/lazyPage.ts';
import { Skeleton } from './panel/ui/Skeleton.tsx';

// Only the shell and Ahora travel in the first file (lib/lazyPage.ts).
const Hoy = lazyPage(() => import('./panel/routes/Hoy.tsx'), 'Hoy');
const kept = () => import('./panel/routes/Kept.tsx');
const HoyAula = lazyPage(kept, 'HoyAula');
const HoyAulaEscondidas = lazyPage(kept, 'HoyAulaEscondidas');
const HoySemana = lazyPage(kept, 'HoySemana');
const NotasCursoAula = lazyPage(kept, 'NotasCursoAula');
const NotasHistorial = lazyPage(kept, 'NotasHistorial');
const Notas = lazyPage(() => import('./panel/routes/Notas.tsx'), 'Notas');
const NotasCurso = lazyPage(() => import('./panel/routes/NotasCurso.tsx'), 'NotasCurso');
const Carrera = lazyPage(() => import('./panel/routes/Carrera.tsx'), 'Carrera');
const Dinero = lazyPage(() => import('./panel/routes/Dinero.tsx'), 'Dinero');
const inscripcion = () => import('./panel/routes/Inscripcion.tsx');
const Inscripcion = lazyPage(inscripcion, 'Inscripcion');
const InscripcionAnterior = lazyPage(inscripcion, 'InscripcionAnterior');
const InscripcionCiclo = lazyPage(inscripcion, 'InscripcionCiclo');
const InscripcionHoja = lazyPage(inscripcion, 'InscripcionHoja');
const InscripcionMas = lazyPage(inscripcion, 'InscripcionMas');
const InscripcionMaterias = lazyPage(inscripcion, 'InscripcionMaterias');
const InscripcionRevisar = lazyPage(inscripcion, 'InscripcionRevisar');
const InscripcionSeccion = lazyPage(inscripcion, 'InscripcionSeccion');
const Tramites = lazyPage(() => import('./panel/routes/Tramites.tsx'), 'Tramites');
const RetencionPage = lazyPage(() => import('./panel/tramites/RetencionPage.tsx'), 'RetencionPage');
const Cambios = lazyPage(() => import('./panel/routes/Cambios.tsx'), 'Cambios');
const Ajustes = lazyPage(() => import('./panel/routes/Ajustes.tsx'), 'Ajustes');
const Landing = lazyPage(() => import('./routes/Landing.tsx'), 'Landing');
const Login = lazyPage(() => import('./routes/Login.tsx'), 'Login');
const Docs = lazyPage(() => import('./routes/Docs.tsx'), 'Docs');
const Onboarding = lazyPage(() => import('./routes/Onboarding.tsx'), 'Onboarding');
// Development only: the build does not carry it.
const Piezas = import.meta.env.DEV ? lazyPage(() => import('./panel/routes/Piezas.tsx'), 'Piezas') : null;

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
  // El onboarding es lo primero que se resuelve, incluso antes del landing: sin
  // modo elegido ni browser instalado no hay nada que mikampus pueda hacer, y
  // mandarlo a una terminal sería fallar el objetivo de la fase.
  const onboarding = useQuery({ queryKey: ['onboarding'], queryFn: fetchOnboarding, enabled: !authenticated });
  const needsSetup =
    !authenticated && onboarding.data != null && ['mode', 'prerequisites', 'browser'].includes(onboarding.data.step);

  if (loading || (!authenticated && onboarding.isLoading)) {
    return <main className="text-pv-mute flex min-h-full items-center justify-center text-sm">Abriendo mikampus…</main>;
  }

  if (needsSetup) {
    return (
      <Routes>
        <Route path="/docs" element={<Docs />} />
        <Route path="*" element={<Onboarding />} />
      </Routes>
    );
  }

  if (!authenticated) {
    return (
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/entrar" element={<Login />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  // /docs es pública y vive fuera del shell de la app: con sesión también se
  // lee a pantalla completa, sin el sidebar de navegación.
  return (
    <Routes>
      <Route path="/docs" element={<Docs />} />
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
