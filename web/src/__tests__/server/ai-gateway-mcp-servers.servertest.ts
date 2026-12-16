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

const MISSING_ORG_MEMBERSHIP_ERROR = {
  code: "UNAUTHORIZED",
  message: "User is not a member of this organization",
};

const MISSING_SCOPE_ERROR = {
  code: "FORBIDDEN",
  message: "Forbidden, user does not have access to this resource or action",
};

const MCP_SERVER_NOT_FOUND_ERROR = {
  code: "NOT_FOUND",
  message: "MCP server not found",
};

// A public IP literal passes save-time URL validation without a DNS lookup.
const PUBLIC_MCP_URL = "https://93.184.215.14/mcp";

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
        if (!ok) {
          return Response.json({ error: "unauthorized" }, { status: 401 });
        }
        const body =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as { id?: unknown; method?: string })
            : {};
        if (body.method === "server/discover") {
          return Response.json({
            jsonrpc: "2.0",
            id: body.id ?? 0,
            result: {
              supportedVersions: ["2026-07-28"],
              capabilities: { tools: {} },
              serverInfo: { name: "test-mcp", version: "1.0.0" },
              ttlMs: 0,
              cacheScope: "private",
            },
          });
        }
        return Response.json({
          jsonrpc: "2.0",
          id: body.id ?? 1,
          result: {
            resultType: "complete",
            ttlMs: 0,
            cacheScope: "private",
            tools: [],
          },
        });
      });

    try {
      await expectTrpcError(
        ownerCaller.aiGateway.mcp.create({
          orgId,
          name: "shared-bad-key",
          url: "https://1.1.1.1/mcp",
          auth: {
            type: "API_KEY_SHARED",
            headerName: "Authorization",
            headerPrefix: "Bearer",
            value: "sk-wrong-shared-key",
          },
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
          auth: {
            type: "API_KEY_SHARED",
            headerName: "Authorization",
            headerPrefix: "Bearer",
            value: sharedSecret,
          },
        }),
        503,
        /returned HTTP 503/i,
      );

      const sharedServer = await ownerCaller.aiGateway.mcp.create({
        orgId,
        name: "shared-srv",
        url: "https://1.1.1.1/mcp",
        auth: {
          type: "API_KEY_SHARED",
          headerName: "Authorization",
          headerPrefix: "Bearer",
          value: sharedSecret,
        },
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

      // Changing authType on an existing server is rejected (name, url, and authType are immutable).
      await expectTrpcError(
        ownerCaller.aiGateway.mcp.update({
          orgId,
          id: sharedServer.id,
          auth: { type: "NONE" },
        }),
        400,
        /cannot be changed after creation/i,
      );

      // Per-user mode: MEMBER can set/delete own credential; VIEWER is forbidden (403).
      const userServer = await ownerCaller.aiGateway.mcp.create({
        orgId,
        name: "user-srv",
        url: "https://1.1.1.1/mcp",
        auth: {
          type: "API_KEY_USER",
          headerName: "X-API-Key",
          headerPrefix: null,
        },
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

      // Re-add credential and verify updating header settings keeps user credentials intact.
      await memberCaller.aiGateway.mcp.setUserCredential({
        orgId,
        id: userServer.id,
        apiKey: memberSecret,
      });

      await ownerCaller.aiGateway.mcp.update({
        orgId,
        id: userServer.id,
        disabledCapabilities: ["PROMPTS"],
      });
      const afterCapabilityUpdate = await memberCaller.aiGateway.mcp.getById({
        orgId,
        id: userServer.id,
      });
      expect(afterCapabilityUpdate.server.hasUserCredential).toBe(true);
      expect(afterCapabilityUpdate.server.disabledCapabilities).toEqual([
        "PROMPTS",
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("rejects cross-organization access, missing gateway scopes, and foreign MCP server IDs", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "STAGING",
    });

    const [orgA, orgB] = await Promise.all([
      createOrganization("MCP access org A"),
      createOrganization("MCP access org B"),
    ]);
    const [orgAAdmin, orgAMember, orgANone, orgBOwner] = await Promise.all([
      createUser("MCP Org A Admin"),
      createUser("MCP Org A Member"),
      createUser("MCP Org A None"),
      createUser("MCP Org B Owner"),
    ]);

    const [orgAServer] = await Promise.all([
      prisma.gatewayMcpServer.create({
        data: {
          organizationId: orgA,
          name: "org-a-mcp",
          url: "https://nonexistent-host.invalid/mcp",
          authType: "NONE",
          disabledCapabilities: [],
        },
      }),
      prisma.gatewayMcpServer.create({
        data: {
          organizationId: orgB,
          name: "org-b-mcp",
          url: "https://nonexistent-host.invalid/mcp",
          authType: "NONE",
          disabledCapabilities: [],
        },
      }),
    ]);

    const orgAAdminCaller = createCaller({
      userId: orgAAdmin.id,
      organization: { id: orgA, role: Role.ADMIN },
    });
    const orgAMemberCaller = createCaller({
      userId: orgAMember.id,
      organization: { id: orgA, role: Role.MEMBER },
    });
    const orgANoneCaller = createCaller({
      userId: orgANone.id,
      organization: { id: orgA, role: Role.NONE },
    });
    const orgBOwnerCaller = createCaller({
      userId: orgBOwner.id,
      organization: { id: orgB, role: Role.OWNER },
    });

    const readMcpServers = () =>
      prisma.gatewayMcpServer.findMany({
        where: { organizationId: { in: [orgA, orgB] } },
        orderBy: { id: "asc" },
      });
    const countMcpServerAuditLogs = () =>
      prisma.auditLog.count({
        where: {
          orgId: { in: [orgA, orgB] },
          resourceType: "gatewayMcpServer",
        },
      });

    const serversBefore = await readMcpServers();
    const auditCountBefore = await countMcpServerAuditLogs();

    type Caller = typeof orgAAdminCaller;
    const readRequests = (caller: Caller, orgId: string, serverId: string) => [
      () => caller.aiGateway.mcp.list({ orgId }),
      () => caller.aiGateway.mcp.getById({ orgId, id: serverId }),
      () => caller.aiGateway.mcp.listMatching({ orgId }),
      () => caller.aiGateway.mcp.listTools({ orgId, id: serverId }),
      () =>
        caller.aiGateway.mcp.getCallsTimeSeries({
          orgId,
          fromTimestamp: new Date("2026-12-01T00:00:00.000Z"),
          toTimestamp: new Date("2026-12-08T00:00:00.000Z"),
          granularity: "day",
          selection: { type: "ids", ids: [serverId] },
        }),
    ];
    const mutationRequests = (
      caller: Caller,
      orgId: string,
      serverId: string,
    ) => [
      () =>
        caller.aiGateway.mcp.create({
          orgId,
          name: "unauthorized-mcp",
          url: PUBLIC_MCP_URL,
        }),
      () =>
        caller.aiGateway.mcp.update({
          orgId,
          id: serverId,
          disabledCapabilities: ["PROMPTS"],
        }),
      () => caller.aiGateway.mcp.delete({ orgId, id: serverId }),
      () => caller.aiGateway.mcp.refreshTools({ orgId, id: serverId }),
    ];

    // Foreign organization caller targeting orgA is rejected on all procedures.
    await expectAllRejected(
      [
        ...readRequests(orgBOwnerCaller, orgA, orgAServer.id),
        ...mutationRequests(orgBOwnerCaller, orgA, orgAServer.id),
      ],
      MISSING_ORG_MEMBERSHIP_ERROR,
    );

    // Organization NONE role lacks gateway:read and gateway:manage.
    await expectAllRejected(
      [
        ...readRequests(orgANoneCaller, orgA, orgAServer.id),
        ...mutationRequests(orgANoneCaller, orgA, orgAServer.id),
      ],
      MISSING_SCOPE_ERROR,
    );

    // Organization MEMBER role has gateway:read but not gateway:manage.
    const listed = await orgAMemberCaller.aiGateway.mcp.list({ orgId: orgA });
    expect(listed.servers.map((server) => server.id)).toEqual([orgAServer.id]);
    await expect(
      orgAMemberCaller.aiGateway.mcp.listMatching({ orgId: orgA }),
    ).resolves.toEqual([{ id: orgAServer.id, name: orgAServer.name }]);

    await expectAllRejected(
      mutationRequests(orgAMemberCaller, orgA, orgAServer.id),
      MISSING_SCOPE_ERROR,
    );

    // A foreign server ID under the caller's own organization cannot be read,
    // mutated, or used to trigger tool discovery.
    await expectAllRejected(
      [
        () =>
          orgBOwnerCaller.aiGateway.mcp.getById({
            orgId: orgB,
            id: orgAServer.id,
          }),
        () =>
          orgBOwnerCaller.aiGateway.mcp.update({
            orgId: orgB,
            id: orgAServer.id,
            disabledCapabilities: ["PROMPTS"],
          }),
        () =>
          orgBOwnerCaller.aiGateway.mcp.delete({
            orgId: orgB,
            id: orgAServer.id,
          }),
        () =>
          orgBOwnerCaller.aiGateway.mcp.listTools({
            orgId: orgB,
            id: orgAServer.id,
          }),
        () =>
          orgBOwnerCaller.aiGateway.mcp.refreshTools({
            orgId: orgB,
            id: orgAServer.id,
          }),
      ],
      MCP_SERVER_NOT_FOUND_ERROR,
    );

    const foreignSearch = await orgBOwnerCaller.aiGateway.mcp.list({
      orgId: orgB,
      searchQuery: orgAServer.name,
    });
    expect(foreignSearch.servers).toEqual([]);
    expect(foreignSearch.totalCount).toBe(0);
    await expect(
      orgBOwnerCaller.aiGateway.mcp.listMatching({
        orgId: orgB,
        searchQuery: orgAServer.name,
      }),
    ).resolves.toEqual([]);

    // None of the rejected calls mutated persisted rows or wrote audit logs.
    expect(await readMcpServers()).toEqual(serversBefore);
    expect(await countMcpServerAuditLogs()).toBe(auditCountBefore);

    // Positive control: organization ADMIN role can create, update, and delete within its own org.
    const adminCreated = await orgAAdminCaller.aiGateway.mcp.create({
      orgId: orgA,
      name: "org-a-admin-mcp",
      url: PUBLIC_MCP_URL,
    });
    const adminUpdated = await orgAAdminCaller.aiGateway.mcp.update({
      orgId: orgA,
      id: adminCreated.id,
      disabledCapabilities: ["PROMPTS"],
    });
    expect(adminUpdated.disabledCapabilities).toEqual(["PROMPTS"]);
    await expect(
      orgAAdminCaller.aiGateway.mcp.delete({
        orgId: orgA,
        id: adminCreated.id,
      }),
    ).resolves.toEqual({ id: adminCreated.id });
  });

  it("manages OAUTH_USER static and automatic configs without leaking clientSecret to VIEWER reads", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "STAGING",
    });

    const orgId = await createOrganization("OAuth MCP Org");
    const owner = await createUser("OAuth Owner");
    const viewer = await createUser("OAuth Viewer");
    const ownerCaller = createCaller({
      userId: owner.id,
      organization: { id: orgId, role: Role.OWNER },
    });
    const viewerCaller = createCaller({
      userId: viewer.id,
      organization: { id: orgId, role: Role.VIEWER },
    });

    const clientSecret = "super-secret-oauth-client-secret";
    const staticOAuthServer = await ownerCaller.aiGateway.mcp.create({
      orgId,
      name: "slack-oauth",
      url: "https://1.1.1.1/mcp",
      auth: {
        type: "OAUTH_USER",
        registrationMode: "static",
        clientId: "slack-cid-1",
        clientSecret,
        scopes: "channels:read",
      },
    });

    expect(staticOAuthServer.authType).toBe("OAUTH_USER");
    expect(staticOAuthServer.hasSharedCredential).toBe(false);
    expect(staticOAuthServer.oauthConfig).toMatchObject({
      registrationMode: "static",
      clientId: "slack-cid-1",
      hasClientSecret: true,
      scopes: "channels:read",
    });
    expect(JSON.stringify(staticOAuthServer)).not.toContain(clientSecret);

    const autoOAuthServer = await ownerCaller.aiGateway.mcp.create({
      orgId,
      name: "linear-oauth",
      url: "https://1.1.1.1/mcp",
      auth: {
        type: "OAUTH_USER",
        registrationMode: "automatic",
      },
    });
    expect(autoOAuthServer.authType).toBe("OAUTH_USER");
    expect(autoOAuthServer.oauthConfig?.registrationMode).toBe("automatic");

    const m2mSecret = "super-secret-m2m-client-secret";
    const m2mServer = await ownerCaller.aiGateway.mcp.create({
      orgId,
      name: "m2m-oauth",
      url: "https://1.1.1.1/tenant-a/mcp",
      auth: {
        type: "OAUTH_CLIENT_CREDENTIALS",
        clientId: "m2m-cid-1",
        clientSecret: m2mSecret,
        tokenUrl: "https://1.1.1.1/oauth/token",
        scopes: "mcp:read",
      },
    });
    expect(m2mServer.authType).toBe("OAUTH_CLIENT_CREDENTIALS");
    expect(JSON.stringify(m2mServer)).not.toContain(m2mSecret);

    // VIEWER read-path secret redaction negative test: neither list nor getById exposes secrets.
    const viewerList = await viewerCaller.aiGateway.mcp.list({ orgId });
    expect(JSON.stringify(viewerList)).not.toContain(clientSecret);
    expect(JSON.stringify(viewerList)).not.toContain(m2mSecret);
    expect(JSON.stringify(viewerList)).not.toContain("encryptedCredential");

    const viewerDetail = await viewerCaller.aiGateway.mcp.getById({
      orgId,
      id: staticOAuthServer.id,
    });
    expect(JSON.stringify(viewerDetail)).not.toContain(clientSecret);
    expect(JSON.stringify(viewerDetail)).not.toContain("encryptedCredential");

    const viewerM2mDetail = await viewerCaller.aiGateway.mcp.getById({
      orgId,
      id: m2mServer.id,
    });
    expect(JSON.stringify(viewerM2mDetail)).not.toContain(m2mSecret);
    expect(JSON.stringify(viewerM2mDetail)).not.toContain(
      "encryptedCredential",
    );

    // Changing tokenUrl on M2M is rejected (immutable), and changing clientId without a new secret is rejected.
    await expectTrpcError(
      ownerCaller.aiGateway.mcp.update({
        orgId,
        id: m2mServer.id,
        auth: {
          type: "OAUTH_CLIENT_CREDENTIALS",
          tokenUrl: "https://evil.example/token",
        },
      }),
      400,
      /Token URL cannot be changed/i,
    );
    await expectTrpcError(
      ownerCaller.aiGateway.mcp.update({
        orgId,
        id: m2mServer.id,
        auth: {
          type: "OAUTH_CLIENT_CREDENTIALS",
          clientId: "m2m-cid-2",
        },
      }),
      400,
      /new OAuth client secret is required/i,
    );

    // Non-auth Settings update must not rewrite encryptedCredential.
    const rawBefore = await prisma.gatewayMcpServer.findUniqueOrThrow({
      where: { id: staticOAuthServer.id },
      select: { encryptedCredential: true },
    });
    const updatedNonAuth = await ownerCaller.aiGateway.mcp.update({
      orgId,
      id: staticOAuthServer.id,
      disabledCapabilities: ["RESOURCES"],
    });
    expect(updatedNonAuth.disabledCapabilities).toEqual(["RESOURCES"]);
    const rawAfter = await prisma.gatewayMcpServer.findUniqueOrThrow({
      where: { id: staticOAuthServer.id },
      select: { encryptedCredential: true },
    });
    expect(rawAfter.encryptedCredential).toBe(rawBefore.encryptedCredential);

    // Changing authType on an OAUTH_USER server is rejected without touching stored credentials.
    await expectTrpcError(
      ownerCaller.aiGateway.mcp.update({
        orgId,
        id: staticOAuthServer.id,
        auth: { type: "API_KEY_USER", headerName: "Authorization" },
      }),
      400,
      /cannot be changed after creation/i,
    );
    const rawAfterRejected = await prisma.gatewayMcpServer.findUniqueOrThrow({
      where: { id: staticOAuthServer.id },
      select: { encryptedCredential: true },
    });
    expect(rawAfterRejected.encryptedCredential).toBe(
      rawBefore.encryptedCredential,
    );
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

async function expectAllRejected(
  requests: Array<() => Promise<unknown>>,
  error: { code: string; message: string },
) {
  for (const request of requests) {
    await expect(request()).rejects.toMatchObject(error);
  }
}
