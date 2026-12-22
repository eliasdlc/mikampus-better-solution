// The public front door of mikampus's MCP server, for Claude Duet.
//
// Duet adds it as a claude.ai custom connector. This Worker is the OAuth server: it
// registers the client (DCR), asks for consent, sends the browser to GitHub, and
// grants a token only to the GitHub login in ALLOWED_GITHUB_LOGIN. With that token,
// POST /mcp is forwarded through a Workers VPC service over a Cloudflare Tunnel with
// no public hostname to `src/mcp/http.js` on the owner's server, which asks for its own
// bearer token (ORIGIN_TOKEN). The same code deploys twice: the read-only connector,
// and with LANE "write" a second Worker whose ORIGIN_TOKEN is the origin's write token,
// so a client that should only read never holds a token that writes
// (deploy/duet/README.md).

import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  PUBLIC_URL: string; // https://mikampus-mcp.<subdomain>.workers.dev
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  MIKAMPUS: { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  ORIGIN_TOKEN: string;
  ALLOWED_GITHUB_ID: string; // the numeric GitHub user id, which survives a login rename
  // "write" for the second deploy (wrangler.write.example.jsonc), whose ORIGIN_TOKEN is
  // the origin's MIKAMPUS_MCP_WRITE_TOKEN. Anything else is the read-only connector.
  LANE?: string;
}

export function isWriteLane(env: Pick<Env, "LANE">): boolean {
  return (env.LANE ?? "").trim() === "write";
}

// Files travel base64 inside a tool call on the write lane, so its cap matches the
// origin's MAX_WRITE_BODY in src/mcp/http.js.
export function maxBody(env: Pick<Env, "LANE">): number {
  return isWriteLane(env) ? MAX_WRITE_BODY : MAX_BODY;
}

export interface Props {
  id: string;
  login: string;
}

export const ORIGIN_URL = "http://127.0.0.1:8793/mcp";
export const MAX_BODY = 1 << 20;
export const MAX_WRITE_BODY = 48 << 20;
const PASS_THROUGH = ["content-type", "accept", "mcp-session-id", "mcp-protocol-version"];

// Tokens go only to Claude's own OAuth callback, so a client registered by someone
// else cannot have a code sent to its server even if the owner clicks its link.
const REDIRECT_HOSTS = new Set(["claude.ai", "claude.com"]);

export function redirectAllowed(uri: unknown): boolean {
  if (typeof uri !== "string") return false;
  try {
    const u = new URL(uri);
    return u.protocol === "https:" && u.port === "" && REDIRECT_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

// Dynamic client registration accepts only clients whose every redirect is Claude's.
export function checkRegistration(opts: { clientMetadata: Record<string, unknown> }) {
  const uris = opts.clientMetadata.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || !uris.every(redirectAllowed)) {
    return { code: "invalid_redirect_uri", description: "only Claude's OAuth callback is accepted", status: 400 };
  }
  return undefined;
}

function allowed(env: Env, id: unknown): boolean {
  const want = (env.ALLOWED_GITHUB_ID ?? "").trim();
  return want !== "" && (typeof id === "string" || typeof id === "number") && String(id) === want;
}

function text(status: number, body: string, headers?: HeadersInit): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });
}

// The protected handler: only reached with a valid access token.
export const mcpHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { props?: Props }): Promise<Response> {
    if (!allowed(env, ctx.props?.id)) {
      return text(403, "forbidden");
    }
    if (request.method !== "POST") {
      return text(405, "only POST", { allow: "POST" });
    }
    const limit = maxBody(env);
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > limit) {
      return text(413, "body too large");
    }
    const body = await request.arrayBuffer();
    if (body.byteLength > limit) {
      return text(413, "body too large");
    }
    const headers = new Headers({ authorization: `Bearer ${env.ORIGIN_TOKEN}` });
    for (const name of PASS_THROUGH) {
      const v = request.headers.get(name);
      if (v !== null) headers.set(name, v);
    }
    let origin: Response;
    try {
      origin = await env.MIKAMPUS.fetch(ORIGIN_URL, { method: "POST", headers, body });
    } catch {
      return text(502, "mikampus is not reachable");
    }
    const out = new Headers();
    for (const name of PASS_THROUGH) {
      const v = origin.headers.get(name);
      if (v !== null) out.set(name, v);
    }
    if (origin.status === 401) {
      // The Worker's own token was refused: a deploy mismatch, not the client's fault.
      return text(502, "mikampus refused the gateway");
    }
    return new Response(origin.body, { status: origin.status, headers: out });
  },
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function consentPage(clientName: string, redirectHost: string, handle: string, write = false): string {
  const asks = write
    ? `pide leer tus datos académicos de mikampus <strong>y escribir en tu nombre</strong>: entregas y foros de la PVA, mensajes a profesores, el carrito, la inscripción y las bajas de MiCampus. Cada escritura muestra antes un preview y solo se ejecuta con tu sí a ese preview.`
    : `pide leer tus datos académicos de mikampus: expediente, horario, notas y el aula de la PVA, solo lectura. No puede cambiar nada en el portal.`;
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>mikampus</title>
<body style="font:16px system-ui;max-width:32rem;margin:3rem auto;padding:0 1rem">
<h1 style="font-size:1.25rem">mikampus${write ? " (escritura)" : ""}</h1>
<p><strong>${escapeHtml(clientName)}</strong> ${asks}</p>
<p>El acceso se entrega a <strong>${escapeHtml(redirectHost)}</strong>. Si no es claude.ai o claude.com, cancela.</p>
<p>Solo la cuenta de GitHub del dueño de este servidor puede aprobarlo.</p>
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<button name="action" value="approve">Continuar con GitHub</button>
<button name="action" value="deny">Cancelar</button>
</form></body></html>`;
}

async function githubUser(env: Env, code: string, redirectUri: string): Promise<{ id: number; login: string }> {
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }),
  });
  const tok = (await tokenRes.json()) as { access_token?: string };
  if (!tok.access_token) throw new Error("github token exchange failed");
  const userRes = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${tok.access_token}`, "user-agent": "mikampus-mcp", accept: "application/vnd.github+json" },
  });
  if (!userRes.ok) throw new Error("github user lookup failed");
  return (await userRes.json()) as { id: number; login: string };
}

// Everything that is not /mcp: consent, the GitHub round trip, and the callback.
export const authHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const oauth = env.OAUTH_PROVIDER;
    try {
      if (url.pathname === "/authorize" && request.method === "GET") {
        const authReq = await oauth.parseAuthRequest(request);
        const client = await oauth.lookupClient(authReq.clientId);
        if (!client) return text(400, "unknown client");
        const described = await oauth.describeConsent(authReq);
        if (!redirectAllowed(described.redirectUri)) return text(400, "redirect not allowed");
        const consent = await oauth.beginConsent(authReq);
        const headers = new Headers(consent.headers);
        headers.set("content-type", "text/html; charset=utf-8");
        return new Response(consentPage(described.clientName, described.redirectHost, consent.handle, isWriteLane(env)), { headers });
      }
      if (url.pathname === "/authorize" && request.method === "POST") {
        const form = await request.clone().formData();
        const handle = String(form.get("handle") ?? "");
        if (form.get("action") !== "approve") {
          const denied = await oauth.denyConsent(request, handle);
          const headers = new Headers(denied.headers);
          headers.set("location", denied.redirectTo);
          return new Response(null, { status: 302, headers });
        }
        const approved = await oauth.approveConsent(request, handle);
        const upstream = await oauth.beginUpstream(approved.request, { headers: new Headers(approved.headers) });
        const gh = new URL("https://github.com/login/oauth/authorize");
        gh.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
        gh.searchParams.set("redirect_uri", new URL("/callback", url).toString());
        gh.searchParams.set("scope", "read:user");
        gh.searchParams.set("state", upstream.state);
        gh.searchParams.set("allow_signup", "false");
        const headers = new Headers(upstream.headers);
        headers.set("location", gh.toString());
        return new Response(null, { status: 302, headers });
      }
      if (url.pathname === "/callback" && request.method === "GET") {
        const code = url.searchParams.get("code");
        if (!code) return text(400, "missing code");
        const resumed = await oauth.finishUpstream(request);
        const user = await githubUser(env, code, new URL("/callback", url).toString());
        if (!allowed(env, user.id)) {
          return text(403, "this GitHub account may not read mikampus");
        }
        const authReq: AuthRequest = resumed.request;
        const { redirectTo } = await oauth.completeAuthorization({
          request: authReq,
          userId: String(user.id),
          metadata: { label: user.login },
          scope: authReq.scope,
          props: { id: String(user.id), login: user.login } satisfies Props,
        });
        const headers = new Headers(resumed.headers);
        headers.set("location", redirectTo);
        return new Response(null, { status: 302, headers });
      }
    } catch (err) {
      return text(400, "authorization failed");
    }
    if (url.pathname === "/") {
      return text(200, "mikampus MCP gateway. Connect a client to /mcp.");
    }
    return text(404, "not found");
  },
};
