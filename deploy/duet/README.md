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

What crosses it is the **read lane only**: `get_overview`, the schedule, the
transcript, and the PVA tools. `src/mcp/http.js` refuses to start with
`--allow-actions` or `MIKAMPUS_MCP_ACTIONS=on`, so nothing reached from Claude
can drop a class or touch the portal. What Claude reads goes to Anthropic like
any chat.

## Pieces

| Piece | Where | Secret |
|---|---|---|
| `mikampus-mcp-http.service` | your server, user unit | `~/.config/secrets/mikampus-mcp-http.env`: `MIKAMPUS_MCP_TOKEN` |
| `mikampus-mcp-tunnel.service` | your server, user unit | `~/.config/secrets/mikampus-mcp-tunnel.env`: `TUNNEL_TOKEN` |
| `gateway/` Worker | Cloudflare | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ORIGIN_TOKEN` (equals `MIKAMPUS_MCP_TOKEN`) |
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

## When it fails

| Claude says | Cause |
|---|---|
| `mikampus is not reachable` (502) | the tunnel or `mikampus-mcp-http` is down on the server |
| `mikampus refused the gateway` (502) | `ORIGIN_TOKEN` and `MIKAMPUS_MCP_TOKEN` differ |
| `this GitHub account may not read mikampus` | the account is not `ALLOWED_GITHUB_ID` |
| answers with `stale: true` | the agent (`mikampus.service`) has not synced lately; the HTTP lane only reads |

## Test

```bash
node scripts/test-mcp-http.mjs            # the origin: token, routes, read lane only
cd deploy/duet/gateway && npm test && npm run typecheck
```
