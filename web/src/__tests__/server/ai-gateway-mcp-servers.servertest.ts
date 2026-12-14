import { randomUUID } from "node:crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";

const organizationIds: string[] = [];
const userIds: string[] = [];

const originalEnv = {
  LANGFUSE_AI_GATEWAY_ENABLED: env.LANGFUSE_AI_GATEWAY_ENABLED,
  LANGFUSE_AI_GATEWAY_DEPLOYED: env.LANGFUSE_AI_GATEWAY_DEPLOYED,
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
};

describe("AI Gateway MCP servers tRPC router", () => {
  afterEach(() => {
    Object.assign(env, originalEnv);
  });

  afterAll(async () => {
    if (organizationIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { orgId: { in: organizationIds } },
      });
      await prisma.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
  });

  it("returns 404 for missing or cross-org getById and keeps unfiltered organizationCount and gatewayBaseUrl while searching", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "STAGING",
    });

    const [orgA, orgB] = await Promise.all([
      createOrganization("MCP servers org A"),
      createOrganization("MCP servers org B"),
    ]);
    const [ownerA, memberA] = await Promise.all([
      createUser("MCP Org A Owner"),
      createUser("MCP Org A Member"),
    ]);

    const [docsServer, , foreignServer] = await Promise.all([
      prisma.gatewayMcpServer.create({
        data: {
          organizationId: orgA,
          name: "docs-mcp",
          url: "https://nonexistent-host.invalid/mcp",
          authType: "NONE",
          disabledCapabilities: ["PROMPTS"],
          createdBy: ownerA.id,
        },
      }),
      prisma.gatewayMcpServer.create({
        data: {
          organizationId: orgA,
          name: "github-mcp",
          url: "https://api.githubcopilot.com/mcp/",
          authType: "NONE",
          disabledCapabilities: [],
          createdBy: ownerA.id,
        },
      }),
      prisma.gatewayMcpServer.create({
        data: {
          organizationId: orgB,
          name: "foreign-mcp",
          url: "https://mcp.example.com/mcp",
          authType: "NONE",
          disabledCapabilities: [],
        },
      }),
    ]);

    const memberCaller = createCaller({
      userId: memberA.id,
      organization: { id: orgA, role: Role.MEMBER },
    });

    const expectedBaseUrl = getGatewayBaseUrl(
      getProductBaseUrl(),
      env.LANGFUSE_AI_GATEWAY_PUBLIC_URL,
    );

    const detail = await memberCaller.aiGateway.mcp.getById({
      orgId: orgA,
      id: docsServer.id,
    });
    expect(detail.server).toMatchObject({
      id: docsServer.id,
      name: "docs-mcp",
      url: "https://nonexistent-host.invalid/mcp",
      authType: "NONE",
      disabledCapabilities: ["PROMPTS"],
    });
    expect(detail.gatewayBaseUrl).toBe(expectedBaseUrl);

    for (const missingId of [randomUUID(), foreignServer.id]) {
      const error = await memberCaller.aiGateway.mcp
        .getById({ orgId: orgA, id: missingId })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(TRPCError);
      expect((error as TRPCError).code).toBe("NOT_FOUND");
      expect(getHTTPStatusCodeFromError(error as TRPCError)).toBe(404);
    }

    const filtered = await memberCaller.aiGateway.mcp.list({
      orgId: orgA,
      searchQuery: "docs",
      page: 0,
      limit: 20,
    });
    expect(filtered.servers.map((server) => server.id)).toEqual([
      docsServer.id,
    ]);
    expect(filtered.totalCount).toBe(1);
    expect(filtered.organizationCount).toBe(2);
    expect(filtered.gatewayBaseUrl).toBe(expectedBaseUrl);
  });

  it("encrypts shared and per-user static credentials, redacts secrets on read paths, enforces RBAC, and clears user keys on origin or mode change", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "STAGING",
    });

    const orgId = await createOrganization("MCP static creds org");
    const [owner, member, viewer] = await Promise.all([
      createUser("MCP Owner"),
      createUser("MCP Member"),
      createUser("MCP Viewer"),
    ]);

    const ownerCaller = createCaller({
      userId: owner.id,
      organization: { id: orgId, role: Role.OWNER },
    });
    const memberCaller = createCaller({
      userId: member.id,
      organization: { id: orgId, role: Role.MEMBER },
    });
    const viewerCaller = createCaller({
      userId: viewer.id,
      organization: { id: orgId, role: Role.VIEWER },
    });

    const sharedSecret = "sk-shared-mcp-super-secret-value";
    const memberSecret = "sk-member-personal-mcp-key";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_input, init) => {
        const headers = new Headers(init?.headers);
        const ok =
          headers.get("authorization") === `Bearer ${sharedSecret}` ||
          headers.get("x-api-key") === memberSecret;
        return new Response(
          JSON.stringify(
            ok
              ? { jsonrpc: "2.0", id: 1, result: { tools: [] } }
              : { error: "unauthorized" },
          ),
          {
            status: ok ? 200 : 401,
            headers: { "content-type": "application/json" },
          },
        );
      });

    try {
      await expectTrpcError(
        ownerCaller.aiGateway.mcp.create({
          orgId,
          name: "shared-bad-key",
          url: "https://1.1.1.1/mcp",
          authType: "API_KEY_SHARED",
          authHeaderName: "Authorization",
          authHeaderPrefix: "Bearer",
          authHeaderValue: "sk-wrong-shared-key",
        }),
        400,
        /rejected this API key \(HTTP 401\)/i,
      );

      // Upstream 5xx during verification maps to 503 Service Unavailable with a user-safe message.
      fetchSpy.mockResolvedValueOnce(
        new Response("service unavailable", { status: 503 }),
      );
      await expectTrpcError(
        ownerCaller.aiGateway.mcp.create({
          orgId,
          name: "shared-upstream-503",
          url: "https://1.1.1.1/mcp",
          authType: "API_KEY_SHARED",
          authHeaderName: "Authorization",
          authHeaderPrefix: "Bearer",
          authHeaderValue: sharedSecret,
        }),
        503,
        /returned HTTP 503/i,
      );

      const sharedServer = await ownerCaller.aiGateway.mcp.create({
        orgId,
        name: "shared-srv",
        url: "https://1.1.1.1/mcp",
        authType: "API_KEY_SHARED",
        authHeaderName: "Authorization",
        authHeaderPrefix: "Bearer",
        authHeaderValue: sharedSecret,
      });
      expect(sharedServer.authType).toBe("API_KEY_SHARED");
      expect(sharedServer.hasSharedCredential).toBe(true);
      expect(JSON.stringify(sharedServer)).not.toContain(sharedSecret);

      // Stored encrypted in Postgres (never plaintext).
      const storedShared = await prisma.gatewayMcpServer.findUniqueOrThrow({
        where: { id: sharedServer.id },
        select: { encryptedCredential: true },
      });
      expect(storedShared.encryptedCredential).toBeTruthy();
      expect(storedShared.encryptedCredential).not.toContain(sharedSecret);

      // Negative read-path checks for least-privileged VIEWER role on list & getById.
      const viewerList = await viewerCaller.aiGateway.mcp.list({
        orgId,
        page: 0,
        limit: 20,
      });
      const viewerDetail = await viewerCaller.aiGateway.mcp.getById({
        orgId,
        id: sharedServer.id,
      });
      for (const payload of [viewerList.servers[0], viewerDetail.server]) {
        expect(payload).not.toHaveProperty("encryptedCredential");
        expect(payload).not.toHaveProperty("authHeaderValue");
        expect(JSON.stringify(payload)).not.toContain(sharedSecret);
      }

      // Changing URL origin on API_KEY_SHARED without supplying a new key is rejected.
      await expectTrpcError(
        ownerCaller.aiGateway.mcp.update({
          orgId,
          id: sharedServer.id,
          url: "https://8.8.8.8/mcp",
        }),
        400,
        /new API key is required/i,
      );

      // Per-user mode: MEMBER can set/delete own credential; VIEWER is forbidden (403).
      const userServer = await ownerCaller.aiGateway.mcp.create({
        orgId,
        name: "user-srv",
        url: "https://1.1.1.1/mcp",
        authType: "API_KEY_USER",
        authHeaderName: "X-API-Key",
        authHeaderPrefix: null,
      });

      const viewerSetErr = await viewerCaller.aiGateway.mcp
        .setUserCredential({
          orgId,
          id: userServer.id,
          apiKey: "viewer-cannot-set",
        })
        .catch((caught: unknown) => caught);
      expect(viewerSetErr).toBeInstanceOf(TRPCError);
      expect(getHTTPStatusCodeFromError(viewerSetErr as TRPCError)).toBe(403);

      // Invalid per-user key is rejected on save without storing a credential.
      await expectTrpcError(
        memberCaller.aiGateway.mcp.setUserCredential({
          orgId,
          id: userServer.id,
          apiKey: "sk-wrong-member-key",
        }),
        400,
        /rejected this API key \(HTTP 401\)/i,
      );

      await memberCaller.aiGateway.mcp.setUserCredential({
        orgId,
        id: userServer.id,
        apiKey: memberSecret,
      });

      const memberDetail = await memberCaller.aiGateway.mcp.getById({
        orgId,
        id: userServer.id,
      });
      const ownerDetail = await ownerCaller.aiGateway.mcp.getById({
        orgId,
        id: userServer.id,
      });
      expect(memberDetail.server.hasUserCredential).toBe(true);
      expect(ownerDetail.server.hasUserCredential).toBe(false);
      expect(JSON.stringify(memberDetail.server)).not.toContain(memberSecret);

      // Admin can list (paginated & searchable) and revoke stored user credentials (masked hint only); members are forbidden (403).
      const listedCredentials =
        await ownerCaller.aiGateway.mcp.listUserCredentials({
          orgId,
          id: userServer.id,
          page: 0,
          limit: 10,
        });
      expect(listedCredentials.totalCount).toBe(1);
      expect(listedCredentials.credentials).toHaveLength(1);
      expect(listedCredentials.credentials[0]?.userId).toBe(member.id);
      expect(listedCredentials.credentials[0]?.displaySecretKey).toBe(
        "...-key",
      );
      expect(JSON.stringify(listedCredentials)).not.toContain(memberSecret);

      const emptyPage = await ownerCaller.aiGateway.mcp.listUserCredentials({
        orgId,
        id: userServer.id,
        page: 1,
        limit: 10,
      });
      expect(emptyPage.totalCount).toBe(1);
      expect(emptyPage.credentials).toHaveLength(0);

      const memberListErr = await memberCaller.aiGateway.mcp
        .listUserCredentials({ orgId, id: userServer.id })
        .catch((caught: unknown) => caught);
      expect(memberListErr).toBeInstanceOf(TRPCError);
      expect(getHTTPStatusCodeFromError(memberListErr as TRPCError)).toBe(403);

      const memberRevokeErr = await memberCaller.aiGateway.mcp
        .revokeUserCredentials({
          orgId,
          id: userServer.id,
          userIds: [member.id],
        })
        .catch((caught: unknown) => caught);
      expect(memberRevokeErr).toBeInstanceOf(TRPCError);
      expect(getHTTPStatusCodeFromError(memberRevokeErr as TRPCError)).toBe(
        403,
      );

      await ownerCaller.aiGateway.mcp.revokeUserCredentials({
        orgId,
        id: userServer.id,
        userIds: [member.id],
      });
      const afterAdminRevoke = await memberCaller.aiGateway.mcp.getById({
        orgId,
        id: userServer.id,
      });
      expect(afterAdminRevoke.server.hasUserCredential).toBe(false);

      // Re-add credential so we also verify URL origin change clears stored user credentials.
      await memberCaller.aiGateway.mcp.setUserCredential({
        orgId,
        id: userServer.id,
        apiKey: memberSecret,
      });

      // Changing URL origin on API_KEY_USER deletes stored user credentials.
      await ownerCaller.aiGateway.mcp.update({
        orgId,
        id: userServer.id,
        url: "https://8.8.8.8/mcp",
      });
      const afterOriginChange = await memberCaller.aiGateway.mcp.getById({
        orgId,
        id: userServer.id,
      });
      expect(afterOriginChange.server.hasUserCredential).toBe(false);

      // Concurrent URL origin change during upstream verification aborts save instead of binding the old key to the new origin.
      fetchSpy.mockImplementationOnce(async () => {
        await ownerCaller.aiGateway.mcp.update({
          orgId,
          id: userServer.id,
          url: "https://9.9.9.9/mcp",
        });
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });
      await expectTrpcError(
        memberCaller.aiGateway.mcp.setUserCredential({
          orgId,
          id: userServer.id,
          apiKey: memberSecret,
        }),
        409,
        /changed while verifying your API key/i,
      );
      const afterConcurrentOriginChange =
        await memberCaller.aiGateway.mcp.getById({
          orgId,
          id: userServer.id,
        });
      expect(afterConcurrentOriginChange.server.hasUserCredential).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

async function expectTrpcError(
  promise: Promise<unknown>,
  expectedStatus: number,
  expectedMessage: RegExp,
) {
  const caught = await promise.catch((error: unknown) => error);
  expect(caught).toBeInstanceOf(TRPCError);
  expect(getHTTPStatusCodeFromError(caught as TRPCError)).toBe(expectedStatus);
  expect((caught as TRPCError).message).toMatch(expectedMessage);
}

async function createOrganization(name: string) {
  const organization = await prisma.organization.create({
    data: { id: randomUUID(), name },
  });
  organizationIds.push(organization.id);
  return organization.id;
}

async function createUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `mcp-servers-${randomUUID()}@example.com`,
      name,
    },
  });
  userIds.push(user.id);
  return user;
}

function createCaller(params: {
  userId: string;
  organization: { id: string; role: Role };
}) {
  const session = createSession({
    user: { id: params.userId },
    organizations: [
      {
        id: params.organization.id,
        name: "MCP servers test",
        role: params.organization.role,
      },
    ],
  });
  return appRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
}
