# mikampus in Claude Duet

Claude Duet (and any claude.ai chat) reaches local MCP servers only as a
**custom connector**: a public HTTPS URL with OAuth. mikampus keeps your data on
your own server, so this folder puts a door in front of it without opening a
port:

```
Claude (claude.ai) ──OAuth──> Worker mikampus-mcp (gateway/)
                                   │ only your GitHub account gets a token
                                   ▼
                     Workers VPC service ──> Cloudflare Tunnel, no public hostname
                                                   │
                                                   ▼
                          src/mcp/http.js on 127.0.0.1:8793 (bearer token)
                                                   │
                                                   ▼
                                  mikampus.db, opened read only
```

Two lanes cross it, chosen by the bearer token the origin receives:

| Connector | Worker | Origin token | Tools |
|---|---|---|---|
| mikampus (read) | `mikampus-mcp` (`wrangler.example.jsonc`) | `MIKAMPUS_MCP_TOKEN` | the read tools only: `get_overview`, the schedule, the transcript, the PVA tools |
| mikampus (write) | `mikampus-mcp-write` (`wrangler.write.example.jsonc`, `LANE: "write"`) | `MIKAMPUS_MCP_WRITE_TOKEN` | the read tools plus `sync_now`, `get_pva_discussions` and the write tools |

The write lane is optional: without `MIKAMPUS_MCP_WRITE_TOKEN` the origin is
read only, as before. A client that should only read stays on the read
connector and never holds a token that writes.

Elias runs one connector (his choice, 14 Dec 2026): the `mikampus-mcp` Worker
itself is on the write lane (`LANE: "write"`, `ORIGIN_TOKEN` equal to
`MIKAMPUS_MCP_WRITE_TOKEN`), so there is no `mikampus-mcp-write` Worker. The
second Worker exists only if a read only client is wanted again.

Every write tool runs in two calls. The first (dry run, the default) does not
touch the portal: it returns exactly what will be sent (text, files with name
and sha256, destination, course, draft or final, and for enrollment the section
and its effect) and a `confirmToken` that is single use, expires in 10 minutes
and is bound to that content. The second call needs that token and the same
arguments; if anything changed, the agent rejects it. Between the two, Claude
shows Elias the preview and waits for his explicit yes. After running, the agent
reads the portal again and reports `verified`; the receipt, with the portal's
literal answer, is in `get_activity`.

The origin never writes by itself. `src/mcp/write.js` asks the running agent
(`mikampus.service`) over loopback with the agent token, and the agent owns the
portal session (`src/writeLane.js`): no second portal session is opened, and
the origin's own database connection stays read only. Nothing pays, accepts
terms, signs or certifies: an assignment that requires the authorship statement,
or a PeopleSoft confirmation that shows terms, a checkbox or a payment, stops the
tool. The old propose/confirm action lane is still refused over HTTP. What Claude
reads goes to Anthropic like any chat.

Files for a submission come as `text`, `base64`, or a `path` inside
`~/mikampus-entregas` on the server (`MIKAMPUS_UPLOAD_ROOT` overrides it).

## Pieces

| Piece | Where | Secret |
|---|---|---|
| `mikampus-mcp-http.service` | your server, user unit | `~/.config/secrets/mikampus-mcp-http.env`: `MIKAMPUS_MCP_TOKEN` |
| `mikampus-mcp-tunnel.service` | your server, user unit | `~/.config/secrets/mikampus-mcp-tunnel.env`: `TUNNEL_TOKEN` |
| `gateway/` Worker | Cloudflare | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ORIGIN_TOKEN` (equals `MIKAMPUS_MCP_TOKEN`, or `MIKAMPUS_MCP_WRITE_TOKEN` on the write lane) |
| GitHub OAuth app | github.com/settings/developers | its client id and secret |

## Deploy

On the server:

1. Write `~/.config/secrets/mikampus-mcp-http.env` (mode 600) with
   `MIKAMPUS_MCP_TOKEN=<openssl rand -base64 36>`.
2. Copy both units to `~/.config/systemd/user/`, then
   `systemctl --user enable --now mikampus-mcp-http`.
3. Check it: `curl -s -o /dev/null -w '%{http_code}' -X POST 127.0.0.1:8793/mcp`
   answers `401`.

From `gateway/`, logged in with `npx wrangler login`:

4. `npx wrangler tunnel create mikampus-mcp`, put its token in the server's
   `mikampus-mcp-tunnel.env` as `TUNNEL_TOKEN=...`, and
   `systemctl --user enable --now mikampus-mcp-tunnel`.
5. `npx wrangler vpc service create mikampus-mcp --type http --tunnel-id <tunnel id> --hostname 127.0.0.1 --http-port 8793`.
6. `npx wrangler kv namespace create OAUTH_KV`.
7. `cp wrangler.example.jsonc wrangler.jsonc` and fill the ids from steps 5 and
   6, your GitHub id (`gh api user -q .id`) and the Worker URL.
8. A GitHub OAuth app with callback
   `https://mikampus-mcp.<your subdomain>.workers.dev/callback`.
9. `npx wrangler secret put GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and
   `ORIGIN_TOKEN`, then `npx wrangler deploy`.

In claude.ai: Settings, Connectors, Add custom connector, URL
`https://mikampus-mcp.<your subdomain>.workers.dev/mcp`. Connect, approve with
GitHub, and turn it on in Duet.

### Writing (optional)

10. On the server, add `MIKAMPUS_MCP_WRITE_TOKEN=<openssl rand -base64 36>` to
    `mikampus-mcp-http.env` (different from `MIKAMPUS_MCP_TOKEN`) and
    `systemctl --user restart mikampus-mcp-http`. The journal says
    `lectura, y escritura con su token`.

One connector that reads and writes (Elias's setup): add `"LANE": "write"` to
the `vars` of `wrangler.jsonc`, `npx wrangler deploy`, then
`npx wrangler secret put ORIGIN_TOKEN` with the value of
`MIKAMPUS_MCP_WRITE_TOKEN`. The existing connector keeps its OAuth grant; in
claude.ai, disconnect and connect it again so Claude lists the new tools.

A second connector, keeping the first read only:

11. From `gateway/`: `npx wrangler kv namespace create OAUTH_KV_WRITE`,
    `cp wrangler.write.example.jsonc wrangler.write.jsonc` and fill it (same VPC
    service id, the new KV id).
12. A second GitHub OAuth app with callback
    `https://mikampus-mcp-write.<your subdomain>.workers.dev/callback`.
13. `npx wrangler secret put GITHUB_CLIENT_ID -c wrangler.write.jsonc`, the same
    for `GITHUB_CLIENT_SECRET`, and `ORIGIN_TOKEN` with the value of
    `MIKAMPUS_MCP_WRITE_TOKEN`. Then `npx wrangler deploy -c wrangler.write.jsonc`.
14. In claude.ai, add a second custom connector with
    `https://mikampus-mcp-write.<your subdomain>.workers.dev/mcp`.

## When it fails

| Claude says | Cause |
|---|---|
| `mikampus is not reachable` (502) | the tunnel or `mikampus-mcp-http` is down on the server |
| `mikampus refused the gateway` (502) | `ORIGIN_TOKEN` and `MIKAMPUS_MCP_TOKEN` differ |
| `this GitHub account may not read mikampus` | the account is not `ALLOWED_GITHUB_ID` |
| answers with `stale: true` | the agent (`mikampus.service`) has not synced lately; run `sync_now` on the write connector |
| `El agente de mikampus no está corriendo` | a write tool needs `mikampus.service` up; the read tools do not |
| `El contenido cambió desde el preview` | the arguments, a file, or the portal's cart changed after the dry run: ask for a new preview |

## Test

```bash
node scripts/test-mcp-http.mjs            # the origin: token, routes, read lane only
node scripts/test-mcp-write.mjs           # the write lane: preview, confirmToken, verification, read token stays read
cd deploy/duet/gateway && npm test && npm run typecheck
```
