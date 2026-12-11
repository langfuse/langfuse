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

  it("returns 404 for missing or cross-org getById, keeps unfiltered organizationCount while searching, and allows partial status updates without re-validating url", async () => {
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

    const [docsServer, otherServer, foreignServer] = await Promise.all([
      prisma.gatewayMcpServer.create({
        data: {
          organizationId: orgA,
          name: "docs-mcp",
          url: "https://nonexistent-host.invalid/mcp",
          status: "ENABLED",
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
          status: "ENABLED",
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
          status: "ENABLED",
          authType: "NONE",
          disabledCapabilities: [],
        },
      }),
    ]);

    const ownerCaller = createCaller({
      userId: ownerA.id,
      organization: { id: orgA, role: Role.OWNER },
    });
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
      status: "ENABLED",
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
    expect(otherServer.id).not.toBe(docsServer.id);

    // Omitting `url` allows disabling a server whose host no longer resolves.
    const disabled = await ownerCaller.aiGateway.mcp.update({
      orgId: orgA,
      id: docsServer.id,
      status: "DISABLED",
      disabledCapabilities: ["PROMPTS", "ELICITATION"],
    });
    expect(disabled.status).toBe("DISABLED");
    expect(disabled.disabledCapabilities).toEqual(["PROMPTS", "ELICITATION"]);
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
