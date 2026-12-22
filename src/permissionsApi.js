import express from 'express';
import { listAgentLog } from './agentLog.js';
import { grantPermission, listPermissions, revokePermission } from './permissions.js';

// The student's door to the agent permissions:
//
//   GET    /api/agentes/permisos                       every area, per connection
//   PUT    /api/agentes/permisos/:connection/:area     grant (renews a writing area)
//   DELETE /api/agentes/permisos/:connection/:area     revoke, immediate
//
// and to the record of what each agent did, which nobody can edit:
//
//   GET    /api/agentes/registro?connection=&refused=1&limit=&before=
//
// src/server.js mounts both after `auth.localRequestGuard` and
// `auth.authMiddleware`, so every call carries the web session cookie, and PUT
// and DELETE the CSRF token. An agent reaches neither: the MCP process holds
// the agent token, which these routers refuse outright, and the write lane
// (`/api/agente`, singular) is a different mount with no route here.

export const AGENT_TOKEN_HEADER = 'x-mikampus-agent-token';

function refuseAgents(req, res, next) {
  if (req.headers[AGENT_TOKEN_HEADER] !== undefined) {
    return res.status(403).json({ error: 'Los permisos y el registro de los agentes son solo del estudiante, nunca de un agente.' });
  }
  next();
}

function reply(res, run) {
  try {
    res.json(run());
  } catch (error) {
    res.status(error.status ?? 500).json({ error: error.message });
  }
}

export function createPermissionsRouter() {
  const router = express.Router();
  router.use(refuseAgents);
  router.get('/', (req, res) => reply(res, () => listPermissions(req.userId)));
  router.put('/:connection/:area', (req, res) =>
    reply(res, () => grantPermission(req.userId, req.params.connection, req.params.area))
  );
  router.delete('/:connection/:area', (req, res) =>
    reply(res, () => revokePermission(req.userId, req.params.connection, req.params.area))
  );
  return router;
}

const REFUSED = { 1: true, true: true, 0: false, false: false };

export function createAgentLogRouter() {
  const router = express.Router();
  router.use(refuseAgents);
  router.get('/', (req, res) =>
    reply(res, () => {
      const { connection, refused = '0', limit, before } = req.query;
      if (typeof refused !== 'string' || !Object.hasOwn(REFUSED, refused)) {
        throw Object.assign(new Error('refused es 1 o 0.'), { status: 400 });
      }
      return listAgentLog(req.userId, {
        connection: connection === undefined ? null : String(connection),
        refused: REFUSED[refused],
        limit: limit === undefined ? undefined : Number(limit),
        before: before === undefined ? null : String(before),
      });
    })
  );
  return router;
}
