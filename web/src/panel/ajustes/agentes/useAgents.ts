import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../../lib/api.ts';
import {
  LOG_KEY,
  PERMISSIONS_KEY,
  disconnect,
  fetchPermissions,
  grantArea,
  revokeArea,
  undoRevoke,
  type ConnectionKey,
  type Permissions,
} from './api.ts';
import { revokedKey, type Revoked } from './rules.ts';

// The permissions and what the student does with them. Nothing here is
// optimistic: a row says "Revocado" only after the server answered, because a
// permission shown as taken back while it still works is the worst thing this
// page could say.

/** The id of the key of one area, to give it the focus from elsewhere. */
export const keyId = (area: string) => `permiso-${area}`;

// What to assume when mikampus did not answer: the change may or may not be in.
const STILL_ON = 'mikampus no respondió: cuenta con que sigue encendido.';
const MAYBE_ON = 'mikampus no respondió: cuando vuelva, mira aquí si quedó encendido.';

const nothingToUndo = (error: unknown): error is ApiError => error instanceof ApiError && error.status === 409;

type Failure = { message: string; granted: boolean };
type Done = { data: Permissions | null; say: string; problem?: string };
type Change = { id: string; granted: boolean; failed: string; unanswered: string; action: () => Promise<Done> };

// What this window took back and can still give back: when each permission was
// revoked, and the areas each "Desconectar" covered, for its own "Deshacer".
// The server keeps the grants themselves and refuses an undo that is too late.
type Taken = { revoked: Revoked; cut: Partial<Record<ConnectionKey, string[]>> };
const TAKEN_KEY = ['agentes', 'quitado'] as const;
const NOTHING_TAKEN: Taken = { revoked: new Map(), cut: {} };

export function useAgents() {
  const qc = useQueryClient();
  // A grant can expire, or change in the terminal, while the page is open.
  // mikampus is on this machine, so it answers with the network down too.
  const permissions = useQuery({
    queryKey: PERMISSIONS_KEY,
    queryFn: fetchPermissions,
    retry: false,
    networkMode: 'always',
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
  });
  // Kept beside the permissions and not in the component: turning a tablet
  // mounts the section again, and "Deshacer" must still be there.
  const { data: taken } = useQuery({ queryKey: TAKEN_KEY, queryFn: () => NOTHING_TAKEN, enabled: false, initialData: NOTHING_TAKEN, gcTime: Infinity });
  const setTaken = (change: (now: Taken) => Taken) => qc.setQueryData<Taken>(TAKEN_KEY, (now) => change(now ?? NOTHING_TAKEN));
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<ReadonlyMap<string, Failure>>(new Map());
  const [said, setSaid] = useState('');
  const [target, setTarget] = useState<{ area: string; force: boolean } | null>(null);

  // A row that changes section takes its key with it: the focus follows. When
  // the student went somewhere else meanwhile, it stays there.
  useEffect(() => {
    if (!target) return;
    const key = document.getElementById(keyId(target.area));
    if (key && (target.force || document.activeElement === document.body || !document.activeElement)) {
      if (target.force) key.scrollIntoView({ block: 'center' });
      key.focus({ preventScroll: true });
    }
    setTarget(null);
  }, [target]);

  async function run({ id, granted, failed, unanswered, action }: Change) {
    if (busy.has(id)) return;
    setBusy((now) => new Set(now).add(id));
    setFailures((now) => new Map([...now].filter(([key]) => key !== id)));
    const fail = (message: string) => setFailures((now) => new Map(now).set(id, { message, granted }));
    try {
      await qc.cancelQueries({ queryKey: PERMISSIONS_KEY });
      const { data, say, problem } = await action();
      if (data) qc.setQueryData(PERMISSIONS_KEY, data);
      if (problem) fail(problem);
      setSaid(say);
    } catch (error) {
      fail(`${failed} ${error instanceof ApiError ? error.message : unanswered}`);
    } finally {
      setBusy((now) => new Set([...now].filter((key) => key !== id)));
      void qc.invalidateQueries({ queryKey: PERMISSIONS_KEY });
      void qc.invalidateQueries({ queryKey: LOG_KEY });
    }
  }

  const forget = (connection: ConnectionKey, area: string) =>
    setTaken((now) => ({ ...now, revoked: new Map([...now.revoked].filter(([key]) => key !== revokedKey(connection, area))) }));
  const remember = (connection: ConnectionKey, areas: string[]) => {
    const at = new Date().toISOString();
    setTaken((now) => ({ ...now, revoked: new Map([...now.revoked, ...areas.map((area) => [revokedKey(connection, area), at] as const)]) }));
  };

  return {
    permissions,
    revoked: taken.revoked,
    cutAreas: taken.cut,
    said,
    isBusy: (id: string) => busy.has(id),
    /** The failure of one row; with `granted`, only while that has not changed. */
    failureOf: (id: string, granted?: boolean) => {
      const found = failures.get(id);
      return found && (granted === undefined || found.granted === granted) ? found.message : null;
    },
    focusArea: (area: string) => setTarget({ area, force: true }),

    revoke: (connection: ConnectionKey, area: string, label: string) =>
      run({
        id: revokedKey(connection, area),
        granted: true,
        failed: 'No pude revocarlo.',
        unanswered: STILL_ON,
        action: async () => {
          const data = await revokeArea(connection, area);
          remember(connection, [area]);
          return { data, say: `${label}: permiso revocado. Puedes deshacerlo.` };
        },
      }),

    grant: (connection: ConnectionKey, area: string, label: string) =>
      run({
        id: revokedKey(connection, area),
        granted: false,
        failed: 'No pude dar el permiso.',
        unanswered: MAYBE_ON,
        action: async () => {
          const data = await grantArea(connection, area);
          forget(connection, area);
          setTarget({ area, force: false });
          return { data, say: `${label}: permiso dado.` };
        },
      }),

    undo: (connection: ConnectionKey, area: string, label: string) =>
      run({
        id: revokedKey(connection, area),
        granted: false,
        failed: 'No pude deshacerlo.',
        unanswered: MAYBE_ON,
        action: async () => {
          let done: Done;
          try {
            done = { data: await undoRevoke(connection, area), say: `${label}: tiene el mismo permiso de antes.` };
          } catch (error) {
            // Nothing left to give back: the row goes to "No puede" and says why.
            if (!nothingToUndo(error)) throw error;
            done = { data: null, say: '', problem: error.message };
          }
          forget(connection, area);
          setTarget({ area, force: false });
          return done;
        },
      }),

    cut: (connection: ConnectionKey) =>
      run({
        id: connection,
        granted: true,
        failed: 'No pude desconectarlo.',
        unanswered: STILL_ON,
        action: async () => {
          const { revoked: areas, ...data } = await disconnect(connection);
          remember(connection, areas);
          setTaken((now) => ({ ...now, cut: { ...now.cut, [connection]: areas } }));
          return { data, say: 'Desconectado: ya no tiene ningún permiso. Puedes deshacerlo.' };
        },
      }),

    undoCut: (connection: ConnectionKey, areas: string[]) =>
      run({
        id: connection,
        granted: false,
        failed: 'No pude deshacerlo todo.',
        unanswered: MAYBE_ON,
        action: async () => {
          let data: Permissions | null = null;
          let lost = 0;
          for (const area of areas) {
            try {
              data = await undoRevoke(connection, area);
            } catch (error) {
              if (!nothingToUndo(error)) throw error;
              lost += 1;
            }
            forget(connection, area);
          }
          const problem = lost === 0 ? undefined : lost === 1 ? 'Un permiso no volvió: cambió o venció después.' : `${lost} permisos no volvieron: cambiaron o vencieron después.`;
          return { data, say: problem ?? 'Conectado otra vez, con los permisos de antes.', problem };
        },
      }),
  };
}
