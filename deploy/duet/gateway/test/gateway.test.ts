import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authHandler,
  checkRegistration,
  maxBody,
  mcpHandler,
  MAX_BODY,
  MAX_WRITE_BODY,
  ORIGIN_URL,
  redirectAllowed,
  type Env,
} from "../src/handlers";

const ORIGIN_TOKEN = "origin-token-0123456789-0123456789-abcdef";
const ELIAS = "4242";

function makeEnv(
  origin?: (input: string | Request, init?: RequestInit) => Promise<Response>,
  redirectUri = "https://claude.ai/api/mcp/auth_callback",
) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const completed: unknown[] = [];
  const authReq = { clientId: "c1", scope: ["mikampus:read"], redirectUri };
  const env = {
    ALLOWED_GITHUB_ID: ELIAS,
    ORIGIN_TOKEN,
    GITHUB_CLIENT_ID: "gh-id",
    GITHUB_CLIENT_SECRET: "gh-secret",
    MIKAMPUS: {
      fetch: async (input: string | Request, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return origin ? origin(input, init) : new Response('{"jsonrpc":"2.0","id":1,"result":{}}', {
          headers: { "content-type": "application/json", "mcp-session-id": "s1" },
        });
      },
    },
    OAUTH_PROVIDER: {
      parseAuthRequest: async () => authReq,
      lookupClient: async () => ({ clientId: "c1", clientName: "Claude" }),
      describeConsent: async () => ({
        clientId: "c1",
        clientName: "Claude",
        redirectUri,
        redirectHost: new URL(redirectUri).hostname,
        redirectIsLoopback: false,
        scope: [],
      }),
      beginConsent: async () => ({ handle: "h1", headers: new Headers() }),
      finishUpstream: async () => ({ request: authReq, data: undefined, headers: new Headers() }),
      completeAuthorization: async (opts: unknown) => {
        completed.push(opts);
        return { redirectTo: "https://claude.ai/api/mcp/auth_callback?code=x" };
      },
    },
  } as unknown as Env;
  return { env, calls, completed };
}

const ctx = (id?: string) => ({ props: id === undefined ? undefined : { id, login: "x" } }) as never;

function mcpPost(body: string, headers: Record<string, string> = {}) {
  return new Request("https://gw.example/mcp", {
    method: "POST",
    headers: { authorization: "Bearer client-token", "content-type": "application/json", cookie: "a=b", ...headers },
    body,
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("/mcp", () => {
  it("forwards with the origin token, never the client's token or cookies", async () => {
    const { env, calls } = makeEnv();
    const res = await mcpHandler.fetch(mcpPost('{"jsonrpc":"2.0","id":1,"method":"ping"}', { "mcp-protocol-version": "2025-06-18" }), env, ctx(ELIAS));
    expect(res.status).toBe(200);
    expect(res.headers.get("mcp-session-id")).toBe("s1");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(ORIGIN_URL);
    const h = new Headers(calls[0].init?.headers);
    expect(h.get("authorization")).toBe(`Bearer ${ORIGIN_TOKEN}`);
    expect(h.get("cookie")).toBeNull();
    expect(h.get("mcp-protocol-version")).toBe("2025-06-18");
  });

  it("refuses GET with 405", async () => {
    const { env, calls } = makeEnv();
    const res = await mcpHandler.fetch(new Request("https://gw.example/mcp"), env, ctx(ELIAS));
    expect(res.status).toBe(405);
    expect(calls).toHaveLength(0);
  });

  it("refuses a body over 1 MiB with 413", async () => {
    const { env, calls } = makeEnv();
    const res = await mcpHandler.fetch(mcpPost("x".repeat(MAX_BODY + 1)), env, ctx(ELIAS));
    expect(res.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it("refuses a grant for another GitHub user with 403", async () => {
    const { env, calls } = makeEnv();
    for (const id of ["99", "", undefined]) {
      const res = await mcpHandler.fetch(mcpPost("{}"), env, ctx(id));
      expect(res.status).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it("answers 502 when the origin is down or refuses the gateway", async () => {
    const down = makeEnv(async () => {
      throw new Error("tunnel down");
    });
    expect((await mcpHandler.fetch(mcpPost("{}"), down.env, ctx(ELIAS))).status).toBe(502);
    const refused = makeEnv(async () => new Response("unauthorized", { status: 401 }));
    expect((await mcpHandler.fetch(mcpPost("{}"), refused.env, ctx(ELIAS))).status).toBe(502);
  });

  it("caps the read lane at 1 MiB and lets the write deploy carry files up to its own cap", async () => {
    expect(maxBody({})).toBe(MAX_BODY);
    expect(maxBody({ LANE: "read" })).toBe(MAX_BODY);
    expect(maxBody({ LANE: "write" })).toBe(MAX_WRITE_BODY);
    const { env, calls } = makeEnv();
    const writeEnv = { ...env, LANE: "write" } as Env;
    const res = await mcpHandler.fetch(mcpPost("x".repeat(MAX_BODY + 1)), writeEnv, ctx(ELIAS));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect((await mcpHandler.fetch(mcpPost("x".repeat(MAX_WRITE_BODY + 1)), writeEnv, ctx(ELIAS))).status).toBe(413);
  });
});

function stubGitHub(id: number, login: string) {
  vi.stubGlobal("fetch", async (input: string | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://github.com/login/oauth/access_token")) {
      return Response.json({ access_token: "gh-token" });
    }
    if (url === "https://api.github.com/user") {
      return Response.json({ id, login });
    }
    return new Response("unexpected", { status: 500 });
  });
}

describe("/callback", () => {
  it("grants a token to the allowed GitHub user", async () => {
    stubGitHub(4242, "eliasdlc");
    const { env, completed } = makeEnv();
    const res = await authHandler.fetch(new Request("https://gw.example/callback?code=abc&state=s"), env);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("claude.ai");
    expect(completed).toHaveLength(1);
    expect((completed[0] as { props: { id: string } }).props.id).toBe(ELIAS);
  });

  it("refuses another GitHub user with 403 and no grant, even one named like the owner", async () => {
    stubGitHub(7, "eliasdlc");
    const { env, completed } = makeEnv();
    const res = await authHandler.fetch(new Request("https://gw.example/callback?code=abc&state=s"), env);
    expect(res.status).toBe(403);
    expect(completed).toHaveLength(0);
  });
});

describe("redirects", () => {
  it("accepts only Claude's https callback hosts", () => {
    expect(redirectAllowed("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed("https://claude.com/api/mcp/auth_callback")).toBe(true);
    for (const bad of ["https://evil.example/cb", "http://claude.ai/cb", "https://claude.ai.evil.example/cb", "https://claude.ai:8443/cb", "", 3]) {
      expect(redirectAllowed(bad)).toBe(false);
    }
  });

  it("refuses to register a client that redirects anywhere else", () => {
    expect(checkRegistration({ clientMetadata: { redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] } })).toBeUndefined();
    expect(checkRegistration({ clientMetadata: { redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "https://evil.example/cb"] } })?.status).toBe(400);
    expect(checkRegistration({ clientMetadata: {} })?.status).toBe(400);
  });

  it("shows the redirect host on the consent page and refuses a foreign one", async () => {
    const ok = makeEnv();
    const page = await authHandler.fetch(new Request("https://gw.example/authorize?client_id=c1"), ok.env);
    expect(page.status).toBe(200);
    const readText = await page.text();
    expect(readText).toContain("<strong>claude.ai</strong>");
    expect(readText).toContain("solo lectura");
    const writePage = await authHandler.fetch(new Request("https://gw.example/authorize?client_id=c1"), { ...ok.env, LANE: "write" } as Env);
    expect(await writePage.text()).toContain("escribir en tu nombre");
    const evil = makeEnv(undefined, "https://evil.example/cb");
    expect((await authHandler.fetch(new Request("https://gw.example/authorize?client_id=c1"), evil.env)).status).toBe(400);
  });
});
