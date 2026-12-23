/** @vitest-environment node */
import { request as httpRequest } from "node:http";

import { Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";

import {
  answerDocumentWith,
  approve,
  authenticateFor,
  authorizationUrl,
  authorizeStatus,
  decide,
  documentClient,
  gatewayClient,
  newMember,
  openConsent,
  postJson,
  resolveAtGateway,
  serveDocument,
  signIn,
  toServer,
  tokenClient,
  tokenRow,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { REAL_CLIENT_DOCUMENTS } from "@/src/__tests__/server/oauth/clientDocuments";
import { GATEWAY_SCOPE } from "@/src/features/oauth/scopes";
import {
  getGatewayResource,
  getIssuer,
  getMcpResource,
} from "@/src/features/oauth/server/config";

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

describe("attacks on the authorization server", () => {
  describe("replay and races", () => {
    it("redeems an authorization code once, even when the client races itself, and ends the grant on reuse", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const consent = await openConsent(client, {
        scope: "traces:read",
        resource: getMcpResource(),
      });
      const { exchange, tokens } = await approve(client, consent, {
        organizationId: orgId,
        access: "read",
      });

      // The first exchange already happened in approve().
      const raced = await Promise.all(
        Array.from({ length: 5 }, () => exchange()),
      );
      expect(raced.map((r) => r.status)).toEqual([400, 400, 400, 400, 400]);
      for (const response of raced) {
        expect((await response.json()).error).toBe("invalid_grant");
      }
      expect(
        await authenticateFor(tokens.access_token, getMcpResource()),
      ).toMatchObject({ success: false });
    });

    it("ends what a refresh issued when the client retries it, so only one token chain lives", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const tokens = await signIn(
        client,
        { scope: "traces:read", resource: getMcpResource() },
        { organizationId: orgId, access: "read" },
      );
      const { refresh } = tokenClient(client);

      // The client lost the first answer and retries within the grace window.
      const lost = await (await refresh(tokens.refresh_token)).json();
      const retried = await (await refresh(tokens.refresh_token)).json();
      expect(retried.refresh_token).toBeDefined();

      expect(
        await authenticateFor(lost.access_token, getMcpResource()),
      ).toMatchObject({ success: false });
      expect(
        await authenticateFor(retried.access_token, getMcpResource()),
      ).toMatchObject({ success: true });

      // Whoever holds the lost refresh token got it some other way: using it
      // ends the grant, the retried chain included.
      expect((await refresh(lost.refresh_token)).status).toBe(400);
      expect(
        await authenticateFor(retried.access_token, getMcpResource()),
      ).toMatchObject({ success: false });
    });

    it("treats a retry after the first answer was already used as replay, and ends the grant", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const tokens = await signIn(
        client,
        { scope: "traces:read", resource: getMcpResource() },
        { organizationId: orgId, access: "read" },
      );
      const { refresh } = tokenClient(client);
      const { grantId } = await tokenRow(tokens.refresh_token);

      // The first answer arrived: its refresh token was used in turn.
      const first = await (await refresh(tokens.refresh_token)).json();
      expect((await refresh(first.refresh_token)).status).toBe(200);

      const again = await refresh(tokens.refresh_token);
      expect((await again.json()).error).toBe("invalid_grant");
      expect(await prisma.oAuthGrant.count({ where: { id: grantId } })).toBe(0);
    });

    it("never forks a refresh token: concurrent refreshes get at most one answer and its retry, then the grant ends", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const tokens = await signIn(
        client,
        { scope: "traces:read", resource: getMcpResource() },
        { organizationId: orgId, access: "read" },
      );
      const { refresh } = tokenClient(client);
      const { grantId } = await tokenRow(tokens.refresh_token);

      const responses = await Promise.all(
        Array.from({ length: 6 }, () => refresh(tokens.refresh_token)),
      );
      const issued = (await Promise.all(responses.map((r) => r.json()))).filter(
        (body) => body.access_token,
      );
      // At most one answer and its retry; under load the replay can end the
      // grant before even the first answer is saved, which is safe too.
      expect(issued.length).toBeLessThanOrEqual(2);

      // More than one retry is replay, which ends the grant and its tokens.
      expect(await prisma.oAuthGrant.count({ where: { id: grantId } })).toBe(0);
      expect(await prisma.oAuthToken.count({ where: { grantId } })).toBe(0);
      for (const body of issued) {
        expect((await refresh(body.refresh_token)).status).toBe(400);
        expect(
          await authenticateFor(body.access_token, getMcpResource()),
        ).toMatchObject({ success: false });
      }
    });

    it("answers a refresh whose grant ends mid-rotation with invalid_grant, not a server error", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const tokens = await signIn(
        client,
        { scope: "traces:read", resource: getMcpResource() },
        { organizationId: orgId, access: "read" },
      );
      const { grantId } = await tokenRow(tokens.refresh_token);

      // The user disconnects the app after the server read the refresh token
      // but before it saved the rotated one.
      const upsert = prisma.oAuthToken.upsert.bind(prisma.oAuthToken);
      vi.spyOn(prisma.oAuthToken, "upsert").mockImplementationOnce((async (
        args: Parameters<typeof upsert>[0],
      ) => {
        await prisma.oAuthGrant.delete({ where: { id: grantId } });
        return upsert(args);
      }) as unknown as typeof upsert);

      const response = await tokenClient(client).refresh(tokens.refresh_token);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_grant");
    });
  });

  describe("consent", () => {
    it("grants no more than the client asked for, whatever the decision body adds", async () => {
      const { orgId } = await newMember(Role.OWNER);
      const client = documentClient();
      const consent = await openConsent(client, {
        scope: "prompts:read",
        resource: getMcpResource(),
      });
      const { redirectTo } = await (
        await decide(consent, {
          approve: true,
          organizationId: orgId,
          // An MCP scope and the gateway scope the client never asked for.
          scopes: ["prompts:read", "llm_connections:write", GATEWAY_SCOPE],
        })
      ).json();
      const callback = new URL(
        (await consent.go(redirectTo)).headers.get("location")!,
      );
      const tokens = await (
        await tokenClient(client).token({
          grant_type: "authorization_code",
          code: callback.searchParams.get("code")!,
          redirect_uri: client.redirectUri,
          code_verifier: consent.verifier,
        })
      ).json();
      expect(tokens.scope).toBe("prompts:read");
      await expect(resolveAtGateway(tokens.access_token)).rejects.toMatchObject(
        { status: 401 },
      );

      // Only scopes that were not asked for: nothing to grant.
      const nothing = await openConsent(client, {
        scope: "prompts:read",
        resource: getMcpResource(),
      });
      expect(
        (
          await decide(nothing, {
            approve: true,
            organizationId: orgId,
            scopes: ["llm_connections:write"],
          })
        ).status,
      ).toBe(403);
    });

    it("lets only members who may call the gateway grant it", async () => {
      const { orgId } = await newMember(Role.VIEWER);
      const consent = await openConsent(gatewayClient, {
        scope: GATEWAY_SCOPE,
      });
      expect(
        (
          await decide(consent, {
            approve: true,
            organizationId: orgId,
            scopes: [GATEWAY_SCOPE],
          })
        ).status,
      ).toBe(403);
    });

    it("refuses consent answers another site could send: cross-origin, without an origin, or as a form", async () => {
      const { orgId } = await newMember();
      const consent = await openConsent(documentClient(), {
        scope: "traces:read",
        resource: getMcpResource(),
      });
      const body = {
        approve: true,
        organizationId: orgId,
        scopes: ["traces:read"],
      };
      const json = JSON.stringify(body);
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
            origin: new URL(getIssuer()).origin,
          },
          body: new URLSearchParams({ approve: "true" }).toString(),
        },
        {
          method: "POST",
          headers: {
            "content-type": "text/plain",
            origin: new URL(getIssuer()).origin,
          },
          body: json,
        },
      ];
      for (const init of forged) {
        expect((await decide(consent, body, init)).status).toBe(403);
      }
      // The same answer from the consent page itself still works.
      expect((await decide(consent, body, postJson(body))).status).toBe(200);
    });

    it("builds its URLs from the configured issuer, whatever Host and X-Forwarded headers say", async () => {
      await newMember();
      const forged = {
        host: "attacker.example",
        "x-forwarded-host": "attacker.example",
        "x-forwarded-proto": "https",
      };
      /** get sends a request with headers fetch would not let a test set. */
      const get = (path: string) =>
        new Promise<{
          status: number;
          headers: Record<string, unknown>;
          body: string;
        }>((resolve, reject) => {
          const target = toServer(path);
          httpRequest(target, { headers: forged }, (res) => {
            let body = "";
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () =>
              resolve({ status: res.statusCode!, headers: res.headers, body }),
            );
          })
            .on("error", reject)
            .end();
        });

      const metadata = JSON.parse(
        (await get("/api/oauth/.well-known/openid-configuration")).body,
      );
      expect(metadata.issuer).toBe(getIssuer());
      expect(metadata.token_endpoint).toBe(`${getIssuer()}/api/oauth/token`);

      const { url } = authorizationUrl(documentClient(), {
        scope: "traces:read",
        resource: getMcpResource(),
      });
      const authorize = await get(`${url.pathname}${url.search}`);
      expect(String(authorize.headers.location)).toMatch(
        /^\/api\/oauth\/interaction\//,
      );
      for (const cookie of (authorize.headers["set-cookie"] as string[]) ??
        []) {
        expect(cookie.toLowerCase()).not.toContain("attacker.example");
      }
    });
  });

  describe("client metadata documents", () => {
    it("never shows a client as verified because its document looks like a well-known one", async () => {
      await newMember();
      const claude = REAL_CLIENT_DOCUMENTS.claudeConnectors;
      const callback = claude.redirect_uris[0];
      for (const clientId of [
        "https://claude.ai.attacker.example/oauth/mcp-oauth-client-metadata",
        "https://attacker.example/https://claude.ai/oauth/mcp-oauth-client-metadata",
        "https://attacker.example/oauth/mcp-oauth-client-metadata?https://claude.ai",
        `${claude.client_id}/`,
        `${claude.client_id}?v=2`,
      ]) {
        serveDocument({ ...claude, client_id: clientId });
        const consent = await openConsent(
          { clientId, redirectUri: callback },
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
        return new Response(JSON.stringify(["http://127.0.0.1/callback"]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });
      const client = documentClient({ sector_identifier_uri: sectorUrl });
      // Each step looks the client up again.
      const consent = await openConsent(client, {
        scope: "traces:read",
        resource: getMcpResource(),
      });
      await consent.go(`/api/oauth/interaction/${consent.uid}/details`);
      expect(sectorFetches).toBe(0);
    });

    it("refuses a document on Langfuse's own origin, which could pass for a client of it", async () => {
      const clientId = serveDocument({
        ...REAL_CLIENT_DOCUMENTS.claudeCode,
        client_id: `${getIssuer()}/api/public/client.json`,
      });
      expect(
        (await authorizeStatus(clientId, "http://127.0.0.1/callback")).status,
      ).toBe(400);
    });

    it("does not fetch documents from internal addresses", async () => {
      for (const clientId of [
        "https://10.0.0.1/client.json",
        "https://169.254.169.254/latest/meta-data/client.json",
        "https://[::1]/client.json",
        "https://[::ffff:127.0.0.1]/client.json",
        "https://0.0.0.0/client.json",
      ]) {
        const { status, location } = await authorizeStatus(
          clientId,
          "http://127.0.0.1/callback",
        );
        expect({ clientId, status, location }).toEqual({
          clientId,
          status: 400,
          location: null,
        });
      }
    });

    it("refuses a document that redirects, is too large, is not JSON or is not served", async () => {
      const ok = (body: string, headers: Record<string, string> = {}) =>
        new Response(body, {
          status: 200,
          headers: { "content-type": "application/json", ...headers },
        });
      const misbehaving: Record<
        string,
        (clientId: string, init?: RequestInit) => Promise<Response>
      > = {
        redirects: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/" },
          }),
        "is larger than 5 KB": async (clientId) =>
          ok(
            JSON.stringify({ client_id: clientId, padding: "x".repeat(6000) }),
          ),
        "is not JSON": async () => ok("<html>not a document</html>"),
        "is not found": async () => new Response("missing", { status: 404 }),
      };
      for (const [behaviour, respond] of Object.entries(misbehaving)) {
        const clientId = `https://client.example/${encodeURIComponent(behaviour)}/client.json`;
        answerDocumentWith(clientId, (init) => respond(clientId, init));
        const { status, body } = await authorizeStatus(
          clientId,
          "http://127.0.0.1/callback",
        );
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
      const { status } = await authorizeStatus(
        clientId,
        "http://127.0.0.1/callback",
      );
      expect(status).toBe(400);
      expect(waits.length).toBeGreaterThan(0);
      for (const wait of waits) {
        expect(wait).toBeGreaterThanOrEqual(2400);
        expect(wait).toBeLessThan(3500);
      }
    });
  });

  describe("audiences", () => {
    it("keeps a token to the API it was issued for, on refresh too", async () => {
      const { orgId } = await newMember();
      const client = documentClient();
      const tokens = await signIn(
        client,
        { scope: "traces:read", resource: getMcpResource() },
        { organizationId: orgId, access: "read" },
      );

      // A refresh cannot move the grant to the gateway.
      const moved = await tokenClient(client).token({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        resource: getGatewayResource(),
      });
      expect(moved.status).toBe(400);
      expect((await moved.json()).error).toBe("invalid_target");

      // Nor can a request name a resource that is not one of Langfuse's APIs.
      const { url } = authorizationUrl(client, {
        scope: "traces:read",
        resource: `${getIssuer()}/api/public/traces`,
      });
      const location = (
        await fetch(toServer(url), { redirect: "manual" })
      ).headers.get("location")!;
      expect(new URL(location).searchParams.get("error")).toBe(
        "invalid_target",
      );
    });
  });
});
