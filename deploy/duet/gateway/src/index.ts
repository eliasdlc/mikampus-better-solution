// Entry point: the OAuth provider wraps the handlers. It is built on the first
// request because the protected resource's canonical URL comes from PUBLIC_URL.

import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { authHandler, checkRegistration, isWriteLane, mcpHandler, type Env } from "./handlers";

let provider: OAuthProvider<Env> | undefined;

function build(env: Env): OAuthProvider<Env> {
  const base = env.PUBLIC_URL.replace(/\/+$/, "");
  const write = isWriteLane(env);
  return new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: mcpHandler as never,
    defaultHandler: authHandler as never,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/register",
    // The same scope on both deploys: what a token can do is decided by which Worker
    // issued it (its ORIGIN_TOKEN), not by a scope a client could ask for.
    scopesSupported: ["mikampus:read"],
    accessTokenTTL: 3600,
    clientRegistrationCallback: checkRegistration,
    resourceMetadata: {
      resource: `${base}/mcp`,
      resource_name: write ? "mikampus: MiCampus y PVA (lectura y escritura con preview)" : "mikampus: MiCampus y PVA (solo lectura)",
    },
  });
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    provider ??= build(env);
    return provider.fetch(request, env, ctx);
  },
};
