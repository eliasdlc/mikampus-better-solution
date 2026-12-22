// The invented laptop of the Ajustes mocks for `npm run panel:shots`: the
// agent's state with seven daily copies, the keychain in use, what "Borrar
// todo" would erase with its sizes, and a Teams session saved a week ago.
// Nothing here is a real person, path or record. The reading switches and the
// agents' grants answer from their real routers on the disposable database.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createReadingRouter } from '../../src/readingPrefs.js';
import { createPermissionsRouter } from '../../src/permissionsApi.js';
import { api as base } from './base.mjs';

// The PVA side of `/api/sync`: base.mjs only carries the MiCampus schedule, and
// its route answers with this same object.
const [schedule] = base['/api/sync'].sources;
base['/api/sync'].sources.push(
  ...[
    ['pvaCourses', 'PVA: materias'],
    ['pvaCalendar', 'PVA: qué vence'],
    ['pvaGrades', 'PVA: notas del aula'],
    ['pvaAssignments', 'PVA: tareas'],
    ['pvaSubmissions', 'PVA: estado de mis entregas'],
  ].map(([key, label]) => ({ ...schedule, key, label, needsPortal: false, needsPva: true }))
);

const HOME = '/home/estudiante/.local/share/mikampus';
const MB = 1_000_000;
// Local 3:30 a. m. in Santo Domingo (UTC-4).
const copyAt = (day) => `2027-01-${String(day).padStart(2, '0')}T07:30:00.000Z`;

export function seed() {
  // The Teams session file: what is known is that it exists and when it was written.
  const file = path.join(process.env.MIKAMPUS_DATA_DIR, 'teams-state.json');
  fs.writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }), { mode: 0o600 });
  const written = new Date('2027-01-12T13:10:00.000Z');
  fs.utimesSync(file, written, written);
}

// Mounted under /api by panel-shots.
export function router() {
  const routes = express.Router();
  routes.use('/reading', createReadingRouter());
  routes.use('/agentes/permisos', createPermissionsRouter());
  return routes;
}

export const api = {
  '/api/status': {
    now: '2027-01-19T17:50:00.000Z',
    agent: { running: true, pid: 4242, port: 4173, startedAt: '2027-01-19T11:02:00.000Z', version: '0.1.0' },
    mode: 'desktop',
    schema: { version: 24, applied: [], migratedFrom: 24, preUpgradeBackup: null },
    watcher: null,
    schedule: null,
    monitoringGap: null,
    credential: { username: 'estudiante.prueba', path: `${HOME}/credenciales.env`, store: 'keychain', keychain: { backend: 'secret-tool', state: 'available' } },
    credentialStore: {
      store: 'keychain',
      path: `${HOME}/credenciales.env`,
      keychain: { mode: 'auto', backend: 'secret-tool', state: 'available', reason: null, checkedAt: '2027-01-19T17:48:00.000Z' },
      pendingDelete: [],
    },
    backup: {
      lastSuccessfulAt: copyAt(19),
      nextRunAt: '2027-01-20T07:30:00.000Z',
      due: false,
      keep: 7,
      directory: `${HOME}/backups`,
      copies: [19, 18, 17, 16, 15, 14, 13].map((day) => ({
        name: `mikampus-2027-01-${day}.sqlite`,
        path: `${HOME}/backups/mikampus-2027-01-${day}.sqlite`,
        bytes: 3.1 * MB,
        at: copyAt(day),
        kind: 'daily',
      })),
      sameDiskWarning: 'Una copia en el mismo disco no cubre robo ni daño físico.',
    },
    update: { policy: 'manual', lastCheck: null, inProgress: null },
    power: { mustStayAwake: false, note: 'En esta laptop, dormirla o apagarla pausa la lectura automática.' },
  },
  '/api/account/erase-preview': {
    targets: [
      { id: 'db', label: 'Base de datos local', path: `${HOME}/mikampus.db`, purpose: 'Notas, horario, avance, planes e historial', exists: true, bytes: 48 * MB, keepable: false, runtimeSafe: false },
      { id: 'credentials', label: 'Archivo de credencial', path: `${HOME}/credenciales.env`, purpose: 'Usuario e índice del llavero', exists: true, bytes: 312, keepable: false, runtimeSafe: false },
      { id: 'pva-files', label: 'Archivos bajados de la PVA', path: `${HOME}/pva-files`, purpose: 'Materiales de la PVA', exists: true, bytes: 140 * MB, keepable: true, runtimeSafe: true },
      { id: 'backups', label: 'Las 7 copias de seguridad', path: `${HOME}/backups`, purpose: 'Copias diarias', exists: true, bytes: 22 * MB, keepable: true, runtimeSafe: true },
      { id: 'diagnostics', label: 'Registros de fallas', path: `${HOME}/diagnostics`, purpose: 'Capturas y textos de fallas', exists: true, bytes: 4 * MB, keepable: false, runtimeSafe: true },
      { id: 'runtime', label: 'Runtime del agente', path: `${HOME}/runtime`, purpose: 'Lock, PID y token', exists: true, bytes: 2_000, keepable: false, runtimeSafe: false },
      { id: 'browsers', label: 'Browser administrado', path: `${HOME}/browsers`, purpose: 'Chromium', exists: false, bytes: 0, keepable: true, runtimeSafe: false },
    ],
    external: [
      { id: 'keychain', label: 'Secretos en el llavero del sistema', purpose: 'Contraseñas y llaves de acceso' },
      { id: 'push', label: 'Suscripciones push', purpose: 'Endpoints de notificación' },
      { id: 'sessions', label: 'Sesiones de mikampus', purpose: 'Cookies de este equipo' },
    ],
    outsideReach: [
      { id: 'service-worker', label: 'Service worker y caché del navegador', purpose: 'se quitan desde el navegador.' },
    ],
    totalBytes: 214 * MB + 2_312,
    note: 'Tu cuenta de MiCampus no se toca.',
  },
  '/api/diagnostics': { files: [], note: 'Los diagnósticos viven en la carpeta de datos de la app.' },
  '/api/actions': { actions: [] },
  '/api/notifications/channels': {
    channels: [],
    adapters: [{ kind: 'ntfy', label: 'ntfy', external: true, dependency: 'el servidor ntfy que elijas' }],
  },
  '/api/class-reminders': { enabled: false, leadMinutes: 20, next: null },
  '/api/push/vapid-key': { publicKey: null },
};
