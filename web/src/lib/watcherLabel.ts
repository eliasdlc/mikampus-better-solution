// The state of the seat watcher in words, once: Inscripción and Ajustes name
// the same state the same way.
const WATCHER_LABEL: Record<string, string> = {
  running: 'vigilando',
  paused: 'en pausa',
  offline: 'sin conexión',
  'credentials-required': 'necesita tu contraseña',
  'backing-off': 'esperando tras fallos',
  stopped: 'detenido',
  'monitoring-gap': 'con intervalo no vigilado',
};

export function watcherLabel(status: string): string {
  return WATCHER_LABEL[status] ?? status;
}
