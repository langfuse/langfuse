/** @vitest-environment node */
import { request as httpRequest } from "node:http";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { inspect } from "node:util";

import { Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import {
  advanceClock,
  answerDocumentWith,
  approve,
  authorizationUrl,
  authorizeStatus,
  connect,
  decide,
  documentClient,
  gatewayClient,
  mcpAccepts,
  newMember,
  openConsent,
  postJson,
  redeem,
  resolveAtGateway,
  serveDocument,
  toServer,
  tokenClient,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { REAL_CLIENT_DOCUMENTS } from "@/src/__tests__/server/oauth/clientDocuments";
import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
} from "@/src/features/oauth/server/utils";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

/*
 * Each test is an attack on one control, written the way an attacker would
 * try it, with the control named in the test.
 */

const TRACES = { scope: "traces:read", resource: getMcpResource() };

/**
 * overlapConsumes holds the first two calls that mark a credential used until
 * both have arrived, so two racing requests have both passed the provider's
 * own replay check, which a quicker request would otherwise fail by chance.
 */
function overlapConsumes(table: {
  updateMany(args: never): Promise<unknown>;
}): void {
  const updateMany = table.updateMany.bind(table);
  let arrived = 0;
  let release = () => {};
  const bothArrived = new Promise<void>((resolve) => (release = resolve));
  const spy = vi.spyOn(table, "updateMany").mockImplementation(async (args) => {
    if (++arrived === 2) release();
    await bothArrived;
    return updateMany(args);
  });
  onTestFinished(() => spy.mockRestore());
}

/** captureLogs records everything logged through Langfuse's logger or the console until the test ends. */
function captureLogs(): string[] {
  const lines: string[] = [];
  const spies = [
    ...(["error", "warn", "info", "debug"] as const).map((level) =>
      vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => {
        lines.push(inspect(args, { depth: null }));
        return logger;
      }),
    ),
    ...(["error", "warn", "info", "log", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(inspect(args, { depth: null }));
      }),
    ),
  ];
  onTestFinished(() => spies.forEach((spy) => spy.mockRestore()));
  return lines;
}

describe("attacks on the authorization server", () => {
  it("keeps tokens, codes and the PKCE verifier out of the logs, also when requests fail", async () => {
    const logs = captureLogs();
    const { orgId } = await newMember();
    const consent = await openConsent(documentClient(), TRACES);
    const callback = await approve(consent, { organizationId: orgId });
    const tokens = await (await redeem(consent, callback)).json();
    const { refresh, revoke } = tokenClient(consent.client);
    const rotated = await (await refresh(tokens.refresh_token)).json();

    advanceClock(60 * 1000);
    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    expect(await mcpAccepts(rotated.access_token)).toBe(false);
    expect((await redeem(consent, callback)).status).toBe(400);
    await revoke(rotated.refresh_token);

    expect(logs.join("\n")).toContain("OAuth grant refused");
    for (const secret of [
      callback.searchParams.get("code")!,
      consent.verifier,
      tokens.access_token,
      tokens.refresh_token,
      rotated.access_token,
      rotated.refresh_token,
    ]) {
      expect(logs.join("\n")).not.toContain(secret);
    }
  });

  describe("replay and races", () => {
    it("redeems an authorization code once, even when the client races itself, and ends the grant on reuse", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(documentClient(), TRACES);
      const callback = await approve(consent, { organizationId: orgId });
      overlapConsumes(prisma.oAuthFlowState);

      const raced = await Promise.all([
        redeem(consent, callback),
        redeem(consent, callback),
      ]);

      const bodies = await Promise.all(raced.map((r) => r.json()));
      const issued = bodies.filter((body) => body.access_token);
      expect(issued.length).toBeLessThanOrEqual(1);
      expect(bodies.filter((body) => body.error)).not.toHaveLength(0);
      for (const body of bodies.filter((body) => body.error)) {
        expect(body.error).toBe("invalid_grant");
      }
      for (const body of issued) {
        expect(await mcpAccepts(body.access_token)).toBe(false);
      }
    });

    it("ends the grant when a redeemed authorization code comes back", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(documentClient(), TRACES);
      const callback = await approve(consent, { organizationId: orgId });
      const tokens = await (await redeem(consent, callback)).json();
      expect(await mcpAccepts(tokens.access_token)).toBe(true);

      const replay = await redeem(consent, callback);

      expect((await replay.json()).error).toBe("invalid_grant");
      expect(await mcpAccepts(tokens.access_token)).toBe(false);
      const refresh = await tokenClient(consent.client).refresh(
        tokens.refresh_token,
      );
      expect(refresh.status).toBe(400);
    });

    it("never forks a refresh token: concurrent refreshes get at most one answer, and the others end the grant", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const tokens = await connect(client, TRACES, { organizationId: orgId });
      const { refresh } = tokenClient(client);
      overlapConsumes(prisma.oAuthToken);

      const responses = await Promise.all([
        refresh(tokens.refresh_token),
        refresh(tokens.refresh_token),
      ]);

      const issued = (await Promise.all(responses.map((r) => r.json()))).filter(
        (body) => body.access_token,
      );
      expect(issued.length).toBeLessThanOrEqual(1);
      // The other use is replay, which ends the grant and all its tokens.
      for (const body of [tokens, ...issued]) {
        expect(await mcpAccepts(body.access_token)).toBe(false);
        expect((await refresh(body.refresh_token)).status).toBe(400);
      }
    });

    it("answers a refresh whose grant ends mid-rotation with invalid_grant, not a server error", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const tokens = await connect(client, TRACES, { organizationId: orgId });
      // The user disconnects the app after the server read the refresh token
      // but before it saved the rotated one.
      const create = prisma.oAuthToken.create.bind(prisma.oAuthToken);
      vi.spyOn(prisma.oAuthToken, "create").mockImplementationOnce((async (
        args: Parameters<typeof create>[0],
      ) => {
        await prisma.oAuthGrant.delete({ where: { id: args.data.grantId } });
        return create(args);
      }) as unknown as typeof create);

      const response = await tokenClient(client).refresh(tokens.refresh_token);

      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_grant");
    });
  });

  describe("consent", () => {
    it("grants no more than the client asked for, whatever the decision body adds", async () => {
      const { orgId } = await newMember(Role.OWNER);
      const consent = await openConsent(documentClient(), {
        scope: "prompts:read",
        resource: getMcpResource(),
      });

      const callback = await approve(consent, {
        organizationId: orgId,
        // An MCP scope and the gateway scope the client never asked for.
        scopes: ["prompts:read", "llm_connections:write", GATEWAY_SCOPE],
      });

      const tokens = await (await redeem(consent, callback)).json();
      expect(tokens.scope).toBe("prompts:read");
      await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject(
        { status: 401 },
      );
    });

    it("does not let a refresh ask for a permission the user declined", async () => {
      const { orgId } = await newMember(Role.OWNER);
      const consent = await openConsent(documentClient(), {
        scope: "prompts:read prompts:write",
        resource: getMcpResource(),
      });
      const callback = await approve(consent, {
        organizationId: orgId,
        scopes: ["prompts:read"],
      });
      const tokens = await (await redeem(consent, callback)).json();
      const { token, refresh } = tokenClient(consent.client);

      const wider = await token({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        scope: "prompts:read prompts:write",
      });

      expect(wider.status).toBe(400);
      expect((await wider.json()).error).toBe("invalid_scope");
      const refreshed = await (await refresh(tokens.refresh_token)).json();
      expect(refreshed.scope).toBe("prompts:read");
    });

    it("refuses a decision that keeps none of the requested scopes", async () => {
      const { orgId } = await newMember(Role.OWNER);
      const consent = await openConsent(documentClient(), {
        scope: "prompts:read",
        resource: getMcpResource(),
      });

      const answer = await decide(consent, {
        approve: true,
        organizationId: orgId,
        scopes: ["llm_connections:write"],
      });

      expect(answer.status).toBe(403);
    });

    it("lets only members who may call the gateway grant it", async () => {
      const { orgId } = await newMember(Role.VIEWER);
      const consent = await openConsent(gatewayClient, {
        scope: GATEWAY_SCOPE,
      });

      const answer = await decide(consent, {
        approve: true,
        organizationId: orgId,
        scopes: [GATEWAY_SCOPE],
      });

      expect(answer.status).toBe(403);
    });

    it("refuses consent answers another site could send: cross-origin, without an origin, or as a form", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(documentClient(), TRACES);
      const body = {
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      };
      const json = JSON.stringify(body);
      const sameOrigin = new URL(getIssuer()).origin;
      const forged: RequestInit[] = [
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://attacker.example",
          },
          body: json,
        },
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: json,
        },
        {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: sameOrigin,
          },
          body: new URLSearchParams({ approve: "true" }).toString(),
        },
        {
          method: "POST",
          headers: { "content-type": "text/plain", origin: sameOrigin },
          body: json,
        },
      ];

      for (const init of forged) {
        expect((await decide(consent, body, init)).status).toBe(403);
      }
      // The same answer from the consent page itself still works.
      expect((await decide(consent, body, postJson(body))).status).toBe(200);
    });

    it("refuses an authorization request too long to store", async () => {
      const { url } = authorizationUrl(documentClient(), {
        ...TRACES,
        state: "x".repeat(5000),
      });

      const response = await fetch(toServer(url), { redirect: "manual" });

      expect(response.status).toBe(414);
    });

    it("builds its URLs and cookies from the configured issuer, whatever Host and X-Forwarded headers say", async () => {
      await newMember();
      const forged = {
        host: "attacker.example",
        "x-forwarded-host": "attacker.example",
        "x-forwarded-proto": "https",
      };
      /** get sends a request with headers fetch would not let a test set. */
      const get = (path: string) =>
        new Promise<{ headers: Record<string, unknown>; body: string }>(
          (resolve, reject) => {
            httpRequest(toServer(path), { headers: forged }, (res) => {
              let body = "";
              res.on("data", (chunk) => (body += chunk));
              res.on("end", () => resolve({ headers: res.headers, body }));
            })
              .on("error", reject)
              .end();
          },
        );

      const metadata = JSON.parse(
        (await get("/api/oauth/.well-known/openid-configuration")).body,
      );
      expect(metadata.issuer).toBe(getIssuer());
      expect(metadata.token_endpoint).toBe(`${getIssuer()}/api/oauth/token`);

      const { url } = authorizationUrl(documentClient(), TRACES);
      const authorize = await get(`${url.pathname}${url.search}`);
      expect(String(authorize.headers.location)).toMatch(
        /^\/api\/oauth\/interaction\//,
      );
      for (const cookie of (authorize.headers["set-cookie"] as string[]) ??
        []) {
        expect(cookie.toLowerCase()).not.toContain("attacker.example");
      }
    });

    it("sends the browser back to the issuer after consent, whatever host the authorization request named", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(documentClient(), {
        ...TRACES,
        headers: { "x-forwarded-host": "attacker.example" },
      });

      const answer = await decide(consent, {
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      });

      expect((await answer.json()).redirectTo).toMatch(
        new RegExp(`^${getIssuer()}/`),
      );
    });
  });

  describe("client metadata documents", () => {
    it("never shows a client as verified because its document looks like a well-known one", async () => {
      await newMember();
      const claude = REAL_CLIENT_DOCUMENTS.claudeConnectors;
      for (const clientId of [
        "https://claude.ai.attacker.example/oauth/mcp-oauth-client-metadata",
        "https://attacker.example/https://claude.ai/oauth/mcp-oauth-client-metadata",
        "https://attacker.example/oauth/mcp-oauth-client-metadata?https://claude.ai",
        `${claude.client_id}/`,
        `${claude.client_id}?v=2`,
      ]) {
        serveDocument({ ...claude, client_id: clientId });

        const consent = await openConsent(
          { clientId, redirectUri: claude.redirect_uris[0] },
          { scope: "prompts:read", resource: getMcpResource() },
        );

        expect(consent.view).toMatchObject({
          clientName: "Claude",
          trust: "unverified",
        });
      }
    });

    it("never fetches other URLs a document names, such as its sector_identifier_uri", async () => {
      await newMember();
      const sectorUrl = "https://client.example/sector/redirects.json";
      let sectorFetches = 0;
      answerDocumentWith(sectorUrl, async () => {
        sectorFetches++;
        return Response.json(["http://127.0.0.1/callback"]);
      });
      const client = documentClient({ sector_identifier_uri: sectorUrl });

      // Each step looks the client up again.
      const consent = await openConsent(client, TRACES);
      await consent.go(`/api/oauth/interaction/${consent.uid}/details`);

      expect(sectorFetches).toBe(0);
    });

    it("refuses a document on Langfuse's own origin, which could pass for a client of it", async () => {
      const clientId = serveDocument({
        ...REAL_CLIENT_DOCUMENTS.claudeCode,
        client_id: `${getIssuer()}/api/public/client.json`,
      });

      expect((await authorizeStatus(clientId)).status).toBe(400);
    });

    it("never connects to internal addresses to fetch a document", async () => {
      let connections = 0;
      const listener = createNetServer((socket) => {
        connections++;
        socket.destroy();
      });
      await new Promise<void>((resolve) =>
        listener.listen(0, "127.0.0.1", resolve),
      );
      const { port } = listener.address() as AddressInfo;

      for (const clientId of [
        `https://127.0.0.1:${port}/client.json`,
        `https://localhost:${port}/client.json`,
        "https://10.0.0.1/client.json",
        "https://169.254.169.254/latest/meta-data/client.json",
        "https://[::1]/client.json",
        "https://[::ffff:127.0.0.1]/client.json",
        "https://0.0.0.0/client.json",
      ]) {
        const { status, location } = await authorizeStatus(clientId);
        // Refused with an error page: a client that failed to load is never redirected to.
        expect({ clientId, status, location }).toEqual({
          clientId,
          status: 400,
          location: null,
        });
      }
      await new Promise((resolve) => listener.close(resolve));
      expect(connections).toBe(0);
    });

    it("refuses documents with callbacks that are neither https nor loopback", async () => {
      for (const redirectUri of [
        "http://attacker.example/callback",
        "com.example.app:/callback",
      ]) {
        const { clientId } = documentClient({ redirect_uris: [redirectUri] });

        const { status, location } = await authorizeStatus(
          clientId,
          redirectUri,
        );

        expect({ redirectUri, status, location }).toEqual({
          redirectUri,
          status: 400,
          location: null,
        });
      }
    });

    it("refuses documents whose client_id is another URL or that carry a secret", async () => {
      const mismatched = documentClient({
        client_id: "https://client.example/other/client.json",
      });
      expect((await authorizeStatus(mismatched.clientId)).body).toContain(
        "client_id does not match",
      );

      const withSecret = documentClient({ client_secret: "shared" });
      expect((await authorizeStatus(withSecret.clientId)).body).toContain(
        "must not contain client_secret",
      );
    });

    it("refuses a document that redirects, is too large, is not JSON or is not served", async () => {
      const misbehaving: Record<string, (clientId: string) => Response> = {
        redirects: () =>
          new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/" },
          }),
        "is larger than 5 KB": (clientId) =>
          Response.json({ client_id: clientId, padding: "x".repeat(6000) }),
        "is not JSON": () =>
          new Response("<html>not a document</html>", {
            headers: { "content-type": "application/json" },
          }),
        "is not found": () => new Response("missing", { status: 404 }),
      };

      for (const [behaviour, respond] of Object.entries(misbehaving)) {
        const clientId = `https://client.example/${encodeURIComponent(behaviour)}/client.json`;
        answerDocumentWith(clientId, async () => respond(clientId));

        const { status, body } = await authorizeStatus(clientId);

        expect({ behaviour, status }).toEqual({ behaviour, status: 400 });
        expect(body).toContain("client_id metadata document");
      }
    });

    it("gives up on a document that does not answer within 2.5 s", async () => {
      const clientId = "https://client.example/slow/client.json";
      const waits: number[] = [];
      answerDocumentWith(
        clientId,
        (init) =>
          new Promise((_, reject) => {
            const started = Date.now();
            init?.signal?.addEventListener("abort", () => {
              waits.push(Date.now() - started);
              reject(init.signal!.reason);
            });
          }),
      );

      const { status } = await authorizeStatus(clientId);

      expect(status).toBe(400);
      // The provider fetches the document again to render the error.
      expect(waits.length).toBeGreaterThan(0);
      for (const wait of waits) {
        expect(wait).toBeGreaterThanOrEqual(2400);
        expect(wait).toBeLessThan(3500);
      }
    });
  });

  it("keeps a token to the API it was issued for: a refresh cannot move it to the gateway", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const tokens = await connect(client, TRACES, { organizationId: orgId });

    const moved = await tokenClient(client).token({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      resource: getGatewayResource(),
    });

    expect(moved.status).toBe(400);
    expect((await moved.json()).error).toBe("invalid_target");
  });
});
