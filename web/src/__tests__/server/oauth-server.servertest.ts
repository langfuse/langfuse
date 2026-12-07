import { createHash, randomBytes, randomUUID } from "crypto";
import { createMocks } from "node-mocks-http";
import { type NextApiRequest, type NextApiResponse } from "next";

import { Role } from "@langfuse/shared";
import {
  createOrgMembership,
  deleteOrgMembership,
} from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import {
  getIssuer,
  getMcpResourceUrl,
} from "@/src/features/oauth/server/config";
import {
  __dangerouslySkipAuthz,
  enforceAuth,
} from "@/src/features/public-api/server/enforceAuth";
import registerRoute from "@/src/pages/api/oauth/register";
import tokenRoute from "@/src/pages/api/oauth/token";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

vi.mock("@/src/env.mjs", async (importOriginal) => {
  const actual = await importOriginal<{ env: typeof env }>();
  return { ...actual, env: { ...actual.env } };
});

type Route = (req: NextApiRequest, res: NextApiResponse) => Promise<unknown>;

async function post(route: Route, body: Record<string, unknown>) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  await route(req, res);
  return { status: res.statusCode, body: res._getJSONData() };
}

async function authenticate(accessToken: string, oauthResource?: string) {
  const { req } = createMocks<NextApiRequest, NextApiResponse>({
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}` },
  });
  return enforceAuth({ req, action: __dangerouslySkipAuthz, oauthResource });
}

function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

describe("OAuth authorization server", () => {
  let orgId: string;
  let projectId: string;
  let userId: string;

  beforeAll(() => {
    (env as Record<string, unknown>).LANGFUSE_OAUTH_SERVER_ENABLED = "true";
  });

  beforeEach(async () => {
    ({ orgId, projectId } = await createOrgProjectAndApiKey());
    const user = await prisma.user.create({
      data: { email: `oauth-${randomUUID()}@example.com`, name: "OAuth User" },
    });
    userId = user.id;
    await createOrgMembership(prisma, { orgId, userId, role: Role.MEMBER });
  });

  /** consent registers a client and approves its authorize request as the user, returning the client's callback. */
  async function consent(
    options: { scope?: string; access?: "read" | "write" } = {},
  ) {
    const registration = await post(registerRoute, {
      client_name: "Test MCP client",
      redirect_uris: ["http://127.0.0.1/callback"],
    });
    expect(registration.status).toBe(201);
    const clientId: string = registration.body.client_id;

    const { verifier, challenge } = pkcePair();
    const redirectUri = "http://127.0.0.1:53682/callback";
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({
        session: createSession({ user: { id: userId } }),
        headers: {},
      }),
      prisma,
    });
    const { redirectUrl } = await caller.oauth.decide({
      request: {
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "state-1",
        scope: options.scope,
        resource: getMcpResourceUrl(),
      },
      decision: { approve: true, projectId, access: options.access ?? "read" },
    });
    const callback = new URL(redirectUrl);
    expect(callback.searchParams.get("state")).toBe("state-1");
    expect(callback.searchParams.get("iss")).toBe(getIssuer());
    return { clientId, verifier, redirectUri, callback };
  }

  /** connect consents and exchanges the code, as an MCP client would. */
  async function connect(
    options: { scope?: string; access?: "read" | "write" } = {},
  ) {
    const { clientId, verifier, redirectUri, callback } =
      await consent(options);
    const tokens = await post(tokenRoute, {
      grant_type: "authorization_code",
      code: callback.searchParams.get("code"),
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource: getMcpResourceUrl(),
    });
    expect(tokens.status).toBe(200);
    return {
      clientId,
      accessToken: tokens.body.access_token as string,
      refreshToken: tokens.body.refresh_token as string,
      scope: tokens.body.scope as string,
    };
  }

  it("issues a token for the requested scope and never above it", async () => {
    const readOnly = await connect({ scope: "mcp:read" });
    expect(readOnly.scope).toBe("mcp:read");
    const readGrant = await prisma.oAuthGrant.findFirstOrThrow({
      where: { userId, revokedAt: null },
    });
    expect(readGrant.role).toBe(Role.VIEWER);

    const write = await connect({ scope: "mcp:write", access: "write" });
    expect(write.scope).toBe("mcp:write");

    const escalated = await consent({ scope: "mcp:read", access: "write" });
    expect(escalated.callback.searchParams.get("error")).toBe("invalid_scope");
    expect(escalated.callback.searchParams.get("code")).toBeNull();

    const unknown = await consent({ scope: "mcp:admin" });
    expect(unknown.callback.searchParams.get("error")).toBe("invalid_scope");
  });

  it("issues project-bound tokens that only opted-in routes accept, and revokes the grant when a rotated refresh token is replayed", async () => {
    const { clientId, accessToken, refreshToken } = await connect();

    const mcpAuth = await authenticate(accessToken, getMcpResourceUrl());
    expect(mcpAuth.success).toBe(true);
    if (mcpAuth.success) {
      expect(mcpAuth.scope.projectId).toBe(projectId);
      expect(mcpAuth.ctx.principal).toMatchObject({ kind: "oauth", userId });
    }
    const otherRoute = await authenticate(accessToken);
    expect(otherRoute.success).toBe(false);

    const refreshed = await post(tokenRoute, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.refresh_token).not.toBe(refreshToken);

    await prisma.oAuthRefreshToken.updateMany({
      where: { usedAt: { not: null }, grant: { userId } },
      data: { usedAt: new Date(Date.now() - 5 * 60 * 1000) },
    });
    const replay = await post(tokenRoute, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
    });
    expect(replay).toMatchObject({
      status: 400,
      body: { error: "invalid_grant" },
    });
    const afterReplay = await authenticate(
      refreshed.body.access_token,
      getMcpResourceUrl(),
    );
    expect(afterReplay.success).toBe(false);
  });

  it("lets only members who manage the project disconnect another member's app", async () => {
    const { accessToken } = await connect();
    const grant = await prisma.oAuthGrant.findFirstOrThrow({
      where: { userId, revokedAt: null },
      select: { id: true },
    });
    const callerWithRole = (role: Role) =>
      appRouter.createCaller({
        ...createInnerTRPCContext({
          session: createSession({
            user: { id: randomUUID() },
            organizations: [{ id: orgId, role, projects: [{ id: projectId }] }],
          }),
          headers: {},
        }),
        prisma,
      });

    await expect(
      callerWithRole(Role.MEMBER).oauth.disconnectApp({ grantId: grant.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await authenticate(accessToken, getMcpResourceUrl())).success).toBe(
      true,
    );

    await callerWithRole(Role.OWNER).oauth.disconnectApp({
      grantId: grant.id,
    });
    expect((await authenticate(accessToken, getMcpResourceUrl())).success).toBe(
      false,
    );
  });

  it("stops accepting a token as soon as the user leaves the organization", async () => {
    const { accessToken } = await connect();

    await deleteOrgMembership(prisma, { orgId, userId });

    const result = await authenticate(accessToken, getMcpResourceUrl());
    expect(result.success).toBe(false);
  });
});
