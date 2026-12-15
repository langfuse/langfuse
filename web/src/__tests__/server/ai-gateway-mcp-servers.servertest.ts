import { randomUUID } from "node:crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { afterAll, afterEach, describe, expect, it } from "vitest";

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
          name: "unauthorized-edit",
          url: PUBLIC_MCP_URL,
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
            name: "cross-org-update",
            url: PUBLIC_MCP_URL,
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
      name: "org-a-admin-mcp-v2",
    });
    expect(adminUpdated.name).toBe("org-a-admin-mcp-v2");
    await expect(
      orgAAdminCaller.aiGateway.mcp.delete({
        orgId: orgA,
        id: adminCreated.id,
      }),
    ).resolves.toEqual({ id: adminCreated.id });
  });
});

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
