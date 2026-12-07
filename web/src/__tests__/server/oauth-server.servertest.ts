import { createHash, randomBytes, randomUUID } from "crypto";
import { createMocks } from "node-mocks-http";
import { type NextApiRequest, type NextApiResponse } from "next";

import { Role } from "@langfuse/shared";
import {
  createOrgMembership,
  createProjectMembership,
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

/** authenticate runs public-API auth for a Bearer token, targeting a project through the project header. */
async function authenticate(
  accessToken: string,
  { projectId, oauthResource }: { projectId?: string; oauthResource?: string },
) {
  const { req } = createMocks<NextApiRequest, NextApiResponse>({
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(projectId ? { "langfuse-project-id": projectId } : {}),
    },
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

  /** connect registers a client, consents as the user, and exchanges the code, as an MCP client would. */
  async function connect() {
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
        resource: getMcpResourceUrl(),
      },
      decision: { approve: true, orgId, access: "read" },
    });
    const callback = new URL(redirectUrl);
    expect(callback.searchParams.get("state")).toBe("state-1");
    expect(callback.searchParams.get("iss")).toBe(getIssuer());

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
    };
  }

  it("issues organization-wide tokens that only opted-in routes accept, and revokes the grant when a rotated refresh token is replayed", async () => {
    const { clientId, accessToken, refreshToken } = await connect();
    const mcp = getMcpResourceUrl();
    const secondProject = await prisma.project.create({
      data: { name: `second-${randomUUID()}`, orgId },
    });
    const { projectId: otherOrgProjectId } = await createOrgProjectAndApiKey();

    for (const target of [projectId, secondProject.id]) {
      const result = await authenticate(accessToken, {
        projectId: target,
        oauthResource: mcp,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.scope).toMatchObject({ orgId, projectId: target });
        expect(result.ctx.principal).toMatchObject({ kind: "oauth", userId });
      }
    }
    for (const request of [
      { projectId: otherOrgProjectId, oauthResource: mcp },
      { oauthResource: mcp },
      { projectId },
    ]) {
      expect((await authenticate(accessToken, request)).success).toBe(false);
    }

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
    const afterReplay = await authenticate(refreshed.body.access_token, {
      projectId,
      oauthResource: mcp,
    });
    expect(afterReplay.success).toBe(false);
  });

  it("stops accepting a token as soon as the user leaves the organization", async () => {
    const { accessToken } = await connect();

    await deleteOrgMembership(prisma, { orgId, userId });

    const result = await authenticate(accessToken, {
      projectId,
      oauthResource: getMcpResourceUrl(),
    });
    expect(result.success).toBe(false);
  });

  it("limits a member with only project roles to the projects they can read", async () => {
    const projectOnlyUser = await prisma.user.create({
      data: { email: `oauth-${randomUUID()}@example.com`, name: "Viewer" },
    });
    userId = projectOnlyUser.id;
    const orgMembership = await createOrgMembership(prisma, {
      orgId,
      userId,
      role: Role.NONE,
    });
    await createProjectMembership(prisma, {
      orgId,
      orgMembershipId: orgMembership.id,
      projectId,
      userId,
      role: Role.VIEWER,
    });
    const hiddenProject = await prisma.project.create({
      data: { name: `hidden-${randomUUID()}`, orgId },
    });
    const { accessToken } = await connect();

    const visible = await authenticate(accessToken, {
      projectId,
      oauthResource: getMcpResourceUrl(),
    });
    expect(visible.success).toBe(true);
    const hidden = await authenticate(accessToken, {
      projectId: hiddenProject.id,
      oauthResource: getMcpResourceUrl(),
    });
    expect(hidden.success).toBe(false);
  });
});
