# Permisos de los agentes de IA

What an AI agent may do through the MCP is decided by area, by the student.
This page is for whoever changes the MCP or the permissions: what the rule is,
where it lives, and what must stay true. The student-facing summary is in the
README, "Lo que le permites, área por área".

## The rule

- An **area** is a kind of data an agent reads or a kind of change it makes.
  Reading: `schedule`, `tasks_grades`, `mail_teams`, `curriculum_enrollment`,
  `payments`. Writing: `mail_drafts`, `calendar_reminders`, `panel_cards`,
  `pva_write`, `micampus_write`.
- A **grant** belongs to one connection and one area. `laptop` is the MCP over
  stdio (`src/mcp/stdio.js`); `connector` is the MCP over HTTP
  (`src/mcp/http.js`), whichever of its two tokens the client holds.
- Reading does not expire. Writing expires 7 days after it was granted;
  granting it again renews the 7 days.
- Expired, revoked, missing or unreadable is a no. The gate fails closed: an
  unknown connection, a tool with no area, a sync source with no area, a write
  grant with no expiry or with more than 7 days, a date that is not a number,
  or a table it cannot read.
- The check runs on **every call**, not when the session opens. A revoke wins
  even between a preview and its execution.
- A grant is a condition on top of everything else, never a replacement: the
  write token still decides whether the write tools exist, the preview and the
  single-use `confirmToken` still guard every write, and the action lane still
  asks for the code on the phone.
- A refused tool stays listed. Its call returns a tool error in Spanish that
  names the area and says the student grants it in Ajustes, Agentes de IA, or
  with `mikampus permisos`. When the grants cannot be read because this
  database is not updated yet, it says to open mikampus once instead.
- Tools answer with pieces of several areas. Each piece follows the grant of
  its own area (`src/mcp/scope.js`): what is not granted is left out, and one
  `sin_permiso` note in `unknown` says so.
- The write lane inside the agent (`src/writeLane.js`) judges the call again,
  with the same rule. The MCP names its connection in the
  `x-mikampus-connection` header; a call without a known one is refused. A
  refusal at `/execute` voids its `confirmToken`.

Two limits, known and accepted:

- Whoever holds the agent token can say it is `laptop`. It gets what the
  student granted to `laptop` and nothing else.
- The 7 days use the clock of the machine. Moving it back after a grant
  stretches them.

## Where it lives

| Piece | File |
| --- | --- |
| Areas, connections, tool to area map, the grant rule, the refusal text | `src/shared/permissions.ts` |
| The table `agent_grant` and its seed (migration 22) | `src/migrations.js`, `createAgentGrantTable` |
| The gate, the one place every call is checked | `src/mcp/permissions.js`, `checkToolCall` |
| Where the gate wraps every handler of the three lanes | `src/mcp/server.js`, `gated` |
| Which pieces of an answer go out | `src/mcp/scope.js`, `withinScope` |
| The same check inside the write lane | `src/writeLane.js`, `assertGranted` |
| Listing, granting and revoking (the student's side) | `src/permissions.js` |
| Web API behind the session and CSRF guard | `src/permissionsApi.js`, mounted at `/api/agentes/permisos` |
| CLI | `mikampus permisos` in `src/cli.js` |
| Tests | `scripts/test-permissions.mjs`, `scripts/test-permissions-pieces.mjs`, `scripts/test-permissions-lanes.mjs`, `scripts/test-mcp-write.mjs` |

### Web API

All three go through `auth.localRequestGuard` and `auth.authMiddleware`: the
web session cookie on every call, the CSRF token on PUT and DELETE. A request
that carries the agent token header is refused with 403.

```
GET    /api/agentes/permisos
PUT    /api/agentes/permisos/:connection/:area
DELETE /api/agentes/permisos/:connection/:area
```

Each answers the full list: `connections`, and per area its `key`, `kind`,
`label`, `expires`, `tools`, a `note` when no tool uses it yet, and `grants`
per connection with `granted`, `grantedAt`, `expiresAt` and `state`
(`granted`, `missing`, `expired` or `unreadable`).

### CLI

```
mikampus permisos                      # list
mikampus permisos dar <conexión> <área>
mikampus permisos quitar <conexión> <área>
```

`list`, `grant` and `revoke` work as English aliases.

## The first run after the update

Migration 22 seeds the reading areas that exist today, for both connections,
except `payments`. Every writing area starts off, also for a connection that
holds the write token: the write lane keeps working only after the student
grants its area. A new account (`clearPersonalData`) and "Borrar todos mis
datos" remove every grant.

## What must stay true

- Every registered MCP tool has exactly one area in `TOOL_AREAS`.
  `scripts/test-permissions.mjs` walks the tools of the three lanes and fails
  on one without an area. A new tool is refused until it has its row.
- Every sync source has an area in `SYNC_SOURCE_AREAS`; `sync_now` needs the
  area of each source it refreshes. A new source is refused until it has its row.
- `confirm_action` and `cancel_action` take the area of their ticket's kind
  (`ACTION_KIND_AREAS`): a PVA ticket needs `pva_write`, a MiCampus one
  `micampus_write`.
- `agent_grant` is not in the read allowlist (`src/mcp/allowlist.js`): no tool
  reads or lists the grants, and the MCP process only reads the table through
  its read-only connection.
- No MCP tool and no agent token reaches `/api/agentes/permisos`. The action
  lane, which opens its own short web session, only sends the routes it uses
  (the allowlist of `assertAgentRoute` in `src/mcp/actions.js`).
- A name that comes from an agent (a tool, a source, a ticket kind) is looked
  up with `own()`: `__proto__` or `constructor` is an unknown name.
- No agent enrolls by itself. `micampus_schedule_enroll` is gone from the MCP,
  `micampus_watch` only notifies, and `src/writeLane.js` refuses the scheduled
  enrollment and the `autoEnroll` and `appointmentAt` inputs with 403, also
  when called directly with the agent token.

## Tool to area

The authoritative list is `TOOL_AREAS` in `src/shared/permissions.ts`;
`GET /api/agentes/permisos` and `mikampus permisos` print it per area. Areas
with no tool today: `mail_teams`, `payments`, `mail_drafts`, `panel_cards`.

## The record of what each agent did

`onDecision` in `src/mcp/permissions.js` receives every verdict of the gate,
allowed or refused, with the connection, the tool, the areas and the time. The
record of the Ajustes screen ("Lo que hizo") hangs from there.
