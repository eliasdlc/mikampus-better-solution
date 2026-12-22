import { NotReady } from '../ui/NotReady.tsx';

// Cambios (`/cambios`): what did the university move. The 7-day history that
// opens from "Desde ayer" in Ahora does not exist yet, and the live activity log
// is not that, so this says so. It is a pushed page of Ahora.
export function Cambios() {
  return <NotReady title="Cambios" back={{ to: '/' }} note="El historial de los últimos 7 días llega con la pantalla de Ahora." />;
}
