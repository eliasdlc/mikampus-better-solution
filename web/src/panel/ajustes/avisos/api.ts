import { getJSON, send } from '../../../lib/api.ts';

// What `/api/avisos` answers (src/digestApi.js), plus the class reminder and
// the external channels this page shows below, moved here from the old
// settings page so Avisos does not import it.

export type AvisoSettings = { time: string; digestEnabled: boolean; apartEnabled: boolean };

export type AvisosResponse = {
  generatedAt: string;
  settings: AvisoSettings;
  digest: {
    // sent: the last one that really went out. preview: none has gone out yet,
    // this is what it would say now.
    state: 'sent' | 'preview';
    day: string;
    sentAt: string | null;
    title: string;
    lines: string[];
  };
  apart: {
    quiz: { known: boolean };
    payment: { known: false } | { known: true; dueAt: string };
    appointment: { known: false } | { known: true; startsAt: string };
  };
};

export async function fetchAvisos(): Promise<AvisosResponse> {
  return (await getJSON('/api/avisos')) as AvisosResponse;
}

export async function saveAvisos(change: Partial<AvisoSettings>): Promise<AvisosResponse> {
  return (await send('/api/avisos', 'PUT', change)) as AvisosResponse;
}

// ── Before class (src/classReminders.js) ───────────────────────────────────

export type ClassReminders = {
  enabled: boolean;
  leadMinutes: number;
  next: { title: string; room: string | null; start: string; minutesAway: number; willNotify: boolean } | null;
};

export async function fetchClassReminders(): Promise<ClassReminders> {
  return (await getJSON('/api/class-reminders')) as ClassReminders;
}

export async function setClassReminders(input: { enabled?: boolean; leadMinutes?: number }): Promise<ClassReminders> {
  return (await send('/api/class-reminders', 'PATCH', input)) as ClassReminders;
}

// ── External channels (src/channels.js) ────────────────────────────────────

export type Channel = {
  id: number;
  kind: string;
  label: string;
  destination: string;
  enabled: boolean;
  external: boolean;
  dependency: string | null;
  lastTestAt: string | null;
  lastError: string | null;
};

export async function fetchChannels(): Promise<{ channels: Channel[] }> {
  return (await getJSON('/api/notifications/channels')) as { channels: Channel[] };
}

export async function toggleChannel(id: number, enabled: boolean) {
  return send(`/api/notifications/channels/${id}`, 'PATCH', { enabled });
}

export async function testChannel(id: number): Promise<{ ok: boolean; error?: string }> {
  return (await send(`/api/notifications/channels/${id}/test`, 'POST')) as { ok: boolean; error?: string };
}
