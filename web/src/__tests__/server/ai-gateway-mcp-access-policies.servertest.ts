import { generateKeyPairSync, randomUUID } from "node:crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { GatewayGuardrailService } from "@/src/features/ai-gateway/server/guardrails/gatewayGuardrailService";
import { resolveCachedGuardrails } from "@/src/features/ai-gateway/server/guardrails/resolveCachedGuardrails";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { GatewayMcpResolveService } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveService";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const organizationIds: string[] = [];
const userIds: string[] = [];

const originalEnv = {
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  LANGFUSE_AI_GATEWAY_ENABLED: env.LANGFUSE_AI_GATEWAY_ENABLED,
  LANGFUSE_AI_GATEWAY_DEPLOYED: env.LANGFUSE_AI_GATEWAY_DEPLOYED,
  LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: env.LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY,
  LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: env.LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY,
  LANGFUSE_AI_GATEWAY_JWT_KEY_ID: env.LANGFUSE_AI_GATEWAY_JWT_KEY_ID,
  LANGFUSE_AI_GATEWAY_JWT_ISSUER: env.LANGFUSE_AI_GATEWAY_JWT_ISSUER,
  LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: env.LANGFUSE_AI_GATEWAY_JWT_AUDIENCE,
};

const signingKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const gatewayPrivateKey = signingKeys.privateKey
  .export({ format: "pem", type: "pkcs8" })
  .toString();
const gatewayPublicKey = signingKeys.publicKey
  .export({ format: "pem", type: "spki" })
  .toString();

const createUser = async (name: string) => {
  const user = await prisma.user.create({
    data: {
      email: `mcp-access-${randomUUID()}@example.com`,
      name,
    },
  });
  userIds.push(user.id);
  return user;
};

const createGatewayKey = async (orgId: string, userId: string | null) => {
  const created = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope: userId ? UserId(userId) : OrganizationId(orgId),
    role: SystemRoleId("AI_GATEWAY_INFERENCE"),
    createdBy: "system",
  });
  await prisma.gatewayApiKeyAssociation.create({
    data: { apiKeyId: created.id },
  });
  const stored = await prisma.apiKey.findUniqueOrThrow({
    where: { id: created.id },
    select: { id: true, fastHashedSecretKey: true },
  });
  return {
    id: stored.id,
    fastHashedSecretKey: stored.fastHashedSecretKey!,
  };
};

const createCaller = (params: { orgId: string; userId: string; role: Role }) =>
  appRouter.createCaller(
    createInnerTRPCContext({
      session: createSession({
        user: { id: params.userId },
        organizations: [
          {
            id: params.orgId,
            name: "MCP access policy test",
            role: params.role,
            plan: "cloud:enterprise",
          },
        ],
      }),
      headers: {},
    }),
  );

const setupOrgWithServers = async (serverNames: readonly string[]) => {
  const org = await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: "MCP access policy test",
      cloudConfig: { plan: "Enterprise" },
    },
  });
  organizationIds.push(org.id);
  const project = await prisma.project.create({
    data: {
      id: randomUUID(),
      name: "MCP access policy test project",
      orgId: org.id,
    },
  });
  await prisma.gatewayConfig.create({
    data: {
      organizationId: org.id,
      defaultIngestionProjectId: project.id,
      ingestionMode: "USAGE",
    },
  });

  const admin = await createUser("Admin");
  const adminCaller = createCaller({
    orgId: org.id,
    userId: admin.id,
    role: Role.OWNER,
  });

  for (const name of serverNames) {
    await adminCaller.aiGateway.mcp.create({
      orgId: org.id,
      name,
      url: `https://1.1.1.1/${name}`,
    });
  }

  return { orgId: org.id, admin, adminCaller };
};

const expectAllRejected = async (
  requests: Array<() => Promise<unknown>>,
  error: { code: string; message?: string },
) => {
  for (const request of requests) {
    await expect(request()).rejects.toMatchObject(error);
  }
};

describe("AI Gateway MCP access policies", () => {
  beforeEach(() => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "STAGING",
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: gatewayPrivateKey,
      LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: gatewayPublicKey,
      LANGFUSE_AI_GATEWAY_JWT_KEY_ID: "current",
      LANGFUSE_AI_GATEWAY_JWT_ISSUER: "test-issuer",
      LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: "test-audience",
    });
  });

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

  it("seeds a Default Everyone policy on first MCP server creation and enforces single-default uniqueness", async () => {
    const { orgId, adminCaller } = await setupOrgWithServers([
      "github",
      "linear",
    ]);

    const listed = await adminCaller.aiGateway.mcpAccessPolicies.list({
      orgId,
    });
    expect(listed.policies).toHaveLength(1);
    expect(listed.policies[0]).toMatchObject({
      name: "Default",
      patterns: ["*"],
    });
    expect(listed.defaultPolicyId).toBe(listed.policies[0]!.id);

    // Attempting to assign a second policy to Everyone (default) is rejected.
    await expect(
      adminCaller.aiGateway.mcpAccessPolicies.create({
        orgId,
        name: "Second default",
        patterns: ["github:*"],
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow(/Everyone \(default\)/);
  });

  it("replaces Everyone with specific assignments, unions matching policies, and enforces /mcp/resolve", async () => {
    const { orgId, admin, adminCaller } = await setupOrgWithServers([
      "github",
      "linear",
    ]);
    const member = await createUser("Member");
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const memberMembership = await createOrgMembership(prisma, {
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });

    const group = await prisma.group.create({
      data: {
        orgId,
        displayName: "Support",
        source: "MANUAL",
        members: { create: { orgMembershipId: memberMembership.id } },
      },
    });

    const [memberKey, adminKey] = await Promise.all([
      createGatewayKey(orgId, member.id),
      createGatewayKey(orgId, admin.id),
    ]);
    const memberCaller = createCaller({
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });

    // Members cannot list or create MCP access policies.
    await expect(
      memberCaller.aiGateway.mcpAccessPolicies.list({ orgId }),
    ).rejects.toThrow();
    await expect(
      memberCaller.aiGateway.mcpAccessPolicies.create({
        orgId,
        name: "Member attempt",
        patterns: ["*"],
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow();

    // Support group gets linear:* minus deletes (plus an unrelated server pattern
    // that /mcp/resolve must strip when resolving linear).
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Support agents",
      patterns: ["linear:*", "slack:list_*", "-slack:delete_*", "-*:delete_*"],
      assignments: [{ scope: "GROUP", groupId: group.id }],
    });
    // Key-specific policy unions with Support group for linear:create_issue.
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Support writer key",
      patterns: ["linear:create_issue"],
      assignments: [{ scope: "API_KEY", apiKeyId: memberKey.id }],
    });

    const resolveService = new GatewayMcpResolveService(prisma);
    const resolveServer = (fastHashedSecretKey: string, serverName: string) =>
      resolveService.resolve({
        fastHashedSecretKey,
        serverName,
        requestBytes: 64,
      });

    // Admin (no specific policy) falls back to Default (*) -> can resolve github.
    const adminGithub = await resolveServer(
      adminKey.fastHashedSecretKey,
      "github",
    );
    expect(adminGithub.tool_policies).toEqual([
      { includes: ["*"], excludes: [] },
    ]);

    // Member in Support group has Default replaced -> disallowed existing AND nonexistent servers
    // both fail closed with 403 mcp_server_not_allowed (preventing name enumeration).
    await expect(
      resolveServer(memberKey.fastHashedSecretKey, "github"),
    ).rejects.toMatchObject({
      status: 403,
      code: "mcp_server_not_allowed",
    });
    await expect(
      resolveServer(memberKey.fastHashedSecretKey, "does-not-exist"),
    ).rejects.toMatchObject({
      status: 403,
      code: "mcp_server_not_allowed",
    });

    // Member resolving linear gets the union of both matching policies.
    const memberLinear = await resolveServer(
      memberKey.fastHashedSecretKey,
      "linear",
    );
    expect(memberLinear.tool_policies).toEqual([
      { includes: ["linear:*"], excludes: ["*:delete_*"] },
      { includes: ["linear:create_issue"], excludes: [] },
    ]);

    // Deleting the Default policy denies callers without a specific policy.
    const { defaultPolicyId } =
      await adminCaller.aiGateway.mcpAccessPolicies.list({ orgId });
    await adminCaller.aiGateway.mcpAccessPolicies.delete({
      orgId,
      target: { type: "ids", ids: [defaultPolicyId!] },
    });
    await expect(
      resolveServer(adminKey.fastHashedSecretKey, "github"),
    ).rejects.toMatchObject({
      status: 403,
      code: "mcp_server_not_allowed",
    });
  });

  it("creates, updates, resolves, and enforces access policies on virtual MCP servers", async () => {
    const { orgId, admin, adminCaller } = await setupOrgWithServers([]);
    const member = await createUser("Virtual Member");
    const memberCaller = createCaller({
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });
    const otherOrg = await prisma.organization.create({
      data: { id: randomUUID(), name: "Other org for virtual MCP test" },
    });
    organizationIds.push(otherOrg.id);
    const foreignServer = await prisma.gatewayMcpServer.create({
      data: {
        organizationId: otherOrg.id,
        name: "foreign",
        url: "https://1.1.1.1/foreign",
        authType: "NONE",
      },
    });

    const linear = await adminCaller.aiGateway.mcp.create({
      orgId,
      name: "linear",
      url: "https://1.1.1.1/linear",
      auth: {
        type: "API_KEY_USER",
        headerName: "Authorization",
        headerPrefix: "Bearer",
      },
    });
    const sentry = await adminCaller.aiGateway.mcp.create({
      orgId,
      name: "sentry",
      url: "https://1.1.1.1/sentry",
      auth: { type: "NONE" },
    });

    // Rejects duplicate name (ignoring case) with an existing remote server, cross-org source, and member writes.
    await expect(
      adminCaller.aiGateway.mcp.createVirtual({
        orgId,
        name: "Linear",
        sources: [{ serverId: sentry.id, tools: ["search_issues"] }],
      }),
    ).rejects.toThrow(/already exists/i);
    await expect(
      adminCaller.aiGateway.mcp.createVirtual({
        orgId,
        name: "bad-cross-org",
        sources: [{ serverId: foreignServer.id, tools: ["ping"] }],
      }),
    ).rejects.toThrow(/remote MCP server in this organization/i);
    await expect(
      memberCaller.aiGateway.mcp.createVirtual({
        orgId,
        name: "member-virtual",
        sources: [{ serverId: sentry.id, tools: ["search_issues"] }],
      }),
    ).rejects.toThrow();

    const created = await adminCaller.aiGateway.mcp.createVirtual({
      orgId,
      name: "support-tools",
      instructions: "Use these read-only tools to triage tickets.",
      sources: [
        { serverId: linear.id, tools: ["list_issues", "get_issue"] },
        { serverId: sentry.id, tools: ["search_issues"] },
      ],
    });
    expect(created.type).toBe("VIRTUAL");
    expect(created.url).toBeNull();
    expect(created.instructions).toBe(
      "Use these read-only tools to triage tickets.",
    );
    expect(created.virtualSources.map((s) => s.serverName)).toEqual([
      "linear",
      "sentry",
    ]);

    // Rejects nesting a virtual server inside another virtual server.
    await expect(
      adminCaller.aiGateway.mcp.createVirtual({
        orgId,
        name: "nested-virtual",
        sources: [{ serverId: created.id, tools: ["linear__list_issues"] }],
      }),
    ).rejects.toThrow(/remote MCP server in this organization/i);

    // Servers created before the name rules may still end in `_` or differ only by case.
    const [docs, docsTrailing, docsUpper] = await Promise.all(
      ["docs", "docs_", "Docs"].map((name) =>
        prisma.gatewayMcpServer.create({
          data: { organizationId: orgId, name, url: "https://1.1.1.1/docs" },
        }),
      ),
    );
    const source = (
      server: { id: string } | undefined,
      ...tools: string[]
    ) => ({
      serverId: server!.id,
      tools,
    });
    const overlapError = /cannot be added to the same virtual server/;

    // Rejects names that differ only by case or a trailing `_`, since their tools can be ambiguous.
    for (const other of [docsUpper, docsTrailing]) {
      await expect(
        adminCaller.aiGateway.mcp.createVirtual({
          orgId,
          name: "overlapping-virtual",
          sources: [source(docs, "read"), source(other, "search")],
        }),
      ).rejects.toThrow(overlapError);
    }

    // A virtual server that already has such a pair stays editable, but cannot gain another one.
    const legacyVirtual = await prisma.gatewayMcpServer.create({
      data: {
        organizationId: orgId,
        type: "VIRTUAL",
        name: "legacy-virtual",
        virtualSources: [source(docs, "read"), source(docsTrailing, "search")],
      },
    });
    const updateLegacy = (sources: ReturnType<typeof source>[]) =>
      adminCaller.aiGateway.mcp.updateVirtual({
        orgId,
        id: legacyVirtual.id,
        sources,
      });
    // Case variants within one server are not ambiguous about which server runs.
    await updateLegacy([
      source(docs, "read", "Read"),
      source(docsTrailing, "search"),
      source(sentry, "search_issues"),
    ]);
    await expect(
      updateLegacy([
        source(docs, "read"),
        source(docsTrailing, "search"),
        source(docsUpper, "list"),
      ]),
    ).rejects.toThrow(overlapError);

    // Rejects tools of different servers whose `<source>__<tool>` names differ only by case.
    await expect(
      updateLegacy([source(docs, "_Read"), source(docsTrailing, "read")]),
    ).rejects.toThrow(
      'Tool "_Read" from "docs" and tool "read" from "docs_" produce the same virtual tool name',
    );
    await prisma.gatewayMcpServer.deleteMany({
      where: {
        organizationId: orgId,
        name: { in: ["docs", "docs_", "Docs", "legacy-virtual"] },
      },
    });

    // List filters cleanly by REMOTE vs VIRTUAL while organizationCount covers both.
    const [remoteList, virtualList] = await Promise.all([
      adminCaller.aiGateway.mcp.list({ orgId, type: "REMOTE" }),
      adminCaller.aiGateway.mcp.list({ orgId, type: "VIRTUAL" }),
    ]);
    expect(remoteList.typeCount).toBe(2);
    expect(virtualList.typeCount).toBe(1);
    expect(virtualList.organizationCount).toBe(3);

    // Access policy catalog immediately exposes virtual server tools under the names policies match.
    const catalog = await adminCaller.aiGateway.mcpAccessPolicies.listCatalog({
      orgId,
    });
    const virtualEntry = catalog.servers.find(
      (s) => s.name === "support-tools",
    );
    expect(virtualEntry).toMatchObject({
      toolsLoaded: true,
      tools: ["list_issues", "get_issue", "search_issues"],
      virtualSources: [
        { serverName: "linear", tools: ["list_issues", "get_issue"] },
        { serverName: "sentry", tools: ["search_issues"] },
      ],
    });

    // Resolve returns tagged virtual payload and maps user setup_url to virtual server Connect tab.
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const adminKey = await createGatewayKey(orgId, admin.id);
    const resolveService = new GatewayMcpResolveService(prisma);

    // Source-server excludes are passed on, so the gateway can apply them to virtual server tools.
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "No Linear get",
      patterns: ["*", "-linear:*get*"],
      assignments: [{ scope: "API_KEY", apiKeyId: adminKey.id }],
    });

    const resolved = await resolveService.resolve({
      fastHashedSecretKey: adminKey.fastHashedSecretKey,
      serverName: "support-tools",
      requestBytes: 64,
    });
    expect(resolved.tool_policies).toEqual([
      { includes: ["*"], excludes: ["linear:*get*"] },
    ]);
    expect(resolved.server.type).toBe("virtual");
    if (resolved.server.type === "virtual") {
      expect(resolved.server.instructions).toBe(
        "Use these read-only tools to triage tickets.",
      );
      expect(resolved.server.sources).toHaveLength(2);
      const linearSource = resolved.server.sources[0]!;
      expect(linearSource.name).toBe("linear");
      expect(linearSource.credential_status).toBe("missing_user_credential");
      expect(linearSource.setup_url).toContain(
        `/organization/${orgId}/ai-gateway/mcp/${created.id}?tab=connect`,
      );
      expect(linearSource.tools).toEqual(["list_issues", "get_issue"]);
      expect(resolved.server.sources[1]!.credential_status).toBe("ready");
      expect(resolved.server.sources[1]!.updated_at).toBe(
        sentry.updatedAt.getTime(),
      );
    }

    // Updating virtual server replaces sources and instructions.
    const updated = await adminCaller.aiGateway.mcp.updateVirtual({
      orgId,
      id: created.id,
      instructions: null,
      sources: [{ serverId: sentry.id, tools: ["search_issues"] }],
    });
    expect(updated.instructions).toBeNull();
    expect(updated.virtualSources).toHaveLength(1);

    // Removing the last source server is allowed.
    const cleared = await adminCaller.aiGateway.mcp.updateVirtual({
      orgId,
      id: created.id,
      sources: [],
    });
    expect(cleared.virtualSources).toHaveLength(0);

    await adminCaller.aiGateway.mcp.updateVirtual({
      orgId,
      id: created.id,
      sources: [{ serverId: sentry.id, tools: ["search_issues"] }],
    });

    // Deleting an upstream remote server cascades cleanly out of virtual server sources.
    await adminCaller.aiGateway.mcp.delete({ orgId, id: sentry.id });
    const afterUpstreamDelete = await adminCaller.aiGateway.mcp.getById({
      orgId,
      id: created.id,
    });
    expect(afterUpstreamDelete.server.virtualSources).toHaveLength(0);
  });

  it("returns the longest login provider wait of a virtual server's sources, and only for the lookup that waited", async () => {
    const { orgId, admin, adminCaller } = await setupOrgWithServers([]);
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const sources = [];
    for (const name of ["linear", "sentry"]) {
      sources.push(
        await adminCaller.aiGateway.mcp.create({
          orgId,
          name,
          url: `https://1.1.1.1/${name}`,
          auth: {
            type: "OAUTH_CLIENT_CREDENTIALS",
            clientId: "client-1",
            clientSecret: "secret-1",
            tokenUrl: "https://1.1.1.1/token",
          },
        }),
      );
    }
    await adminCaller.aiGateway.mcp.createVirtual({
      orgId,
      name: "support-tools",
      sources: sources.map(({ id }) => ({ serverId: id, tools: ["read"] })),
    });
    const key = await createGatewayKey(orgId, admin.id);
    const resolve = () =>
      new GatewayMcpResolveService(prisma).resolve({
        fastHashedSecretKey: key.fastHashedSecretKey,
        serverName: "support-tools",
        requestBytes: 64,
      });

    const header = { name: "Authorization", value: "Bearer token" };
    const waits = [300, 200];
    const resolveHeader = vi
      .spyOn(
        GatewayMcpOAuthService.prototype,
        "resolveClientCredentialsBearerHeader",
      )
      .mockImplementation(async ({ onLoginProviderWait }) => {
        const waitMs = waits.shift();
        if (waitMs !== undefined) onLoginProviderWait?.(waitMs);
        return { status: "ready", header };
      });
    try {
      expect((await resolve()).login_provider_wait_ms).toBe(300);
      expect((await resolve()).login_provider_wait_ms).toBeUndefined();
    } finally {
      resolveHeader.mockRestore();
    }
  });

  it("rejects cross-organization access, missing gateway scopes, and foreign policy or assignment IDs", async () => {
    const { orgId: orgA, adminCaller: orgAOwnerCaller } =
      await setupOrgWithServers(["github"]);
    const { orgId: orgB, adminCaller: orgBOwnerCaller } =
      await setupOrgWithServers(["linear"]);
    const orgAMember = await createUser("Org A Member");
    const orgAViewer = await createUser("Org A Viewer");
    const orgANone = await createUser("Org A None");
    const orgBMember = await createUser("Org B Member");

    await Promise.all([
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgAMember.id,
        role: Role.MEMBER,
      }),
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgAViewer.id,
        role: Role.VIEWER,
      }),
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgANone.id,
        role: Role.NONE,
      }),
      createOrgMembership(prisma, {
        orgId: orgB,
        userId: orgBMember.id,
        role: Role.MEMBER,
      }),
    ]);

    const [orgAGroup, orgAKey, orgBKey] = await Promise.all([
      prisma.group.create({
        data: { orgId: orgA, displayName: "Org A Support", source: "MANUAL" },
      }),
      createGatewayKey(orgA, orgAMember.id),
      createGatewayKey(orgB, orgBMember.id),
    ]);

    const orgAMemberCaller = createCaller({
      orgId: orgA,
      userId: orgAMember.id,
      role: Role.MEMBER,
    });
    const orgAViewerCaller = createCaller({
      orgId: orgA,
      userId: orgAViewer.id,
      role: Role.VIEWER,
    });
    const orgANoneCaller = createCaller({
      orgId: orgA,
      userId: orgANone.id,
      role: Role.NONE,
    });

    const orgAPolicy = await orgAOwnerCaller.aiGateway.mcpAccessPolicies.create(
      {
        orgId: orgA,
        name: "Org A tools",
        patterns: ["github:*"],
        assignments: [{ scope: "USER", userId: orgAMember.id }],
      },
    );
    const orgBPolicy = await orgBOwnerCaller.aiGateway.mcpAccessPolicies.create(
      {
        orgId: orgB,
        name: "Org B tools",
        patterns: ["linear:*"],
        assignments: [{ scope: "USER", userId: orgBMember.id }],
      },
    );

    const orgIds = [orgA, orgB];
    const readPolicies = () =>
      prisma.gatewayPolicy.findMany({
        where: { organizationId: { in: orgIds }, type: "MCP_ACCESS" },
        orderBy: { id: "asc" },
        select: {
          id: true,
          organizationId: true,
          name: true,
          config: true,
          updatedAt: true,
          assignments: {
            select: {
              policyType: true,
              scope: true,
              groupId: true,
              userId: true,
              apiKeyId: true,
            },
            orderBy: { scope: "asc" },
          },
        },
      });
    const policiesBefore = await readPolicies();
    const auditCountBefore = await prisma.auditLog.count({
      where: { orgId: { in: orgIds } },
    });

    type Caller = typeof orgAOwnerCaller;
    const allRequests = (caller: Caller, orgId: string, policyId: string) => [
      () => caller.aiGateway.mcpAccessPolicies.list({ orgId }),
      () => caller.aiGateway.mcpAccessPolicies.listCatalog({ orgId }),
      () =>
        caller.aiGateway.mcpAccessPolicies.create({
          orgId,
          name: "Unauthorized policy",
          patterns: ["*"],
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.mcpAccessPolicies.update({
          orgId,
          id: policyId,
          name: "Unauthorized edit",
          patterns: ["*"],
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.mcpAccessPolicies.setAssignments({
          orgId,
          target: { type: "ids", ids: [policyId] },
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.mcpAccessPolicies.delete({
          orgId,
          target: { type: "ids", ids: [policyId] },
        }),
    ];

    // Organization B owner targeting Organization A's orgId is rejected across every procedure.
    await expectAllRejected(allRequests(orgBOwnerCaller, orgA, orgAPolicy.id), {
      code: "UNAUTHORIZED",
      message: "User is not a member of this organization",
    });

    // Every procedure requires gateway:manage, so members, viewers, and role NONE are all rejected.
    for (const caller of [orgAMemberCaller, orgAViewerCaller, orgANoneCaller]) {
      await expectAllRejected(allRequests(caller, orgA, orgAPolicy.id), {
        code: "FORBIDDEN",
        message:
          "Forbidden, user does not have access to this resource or action",
      });
    }

    // Organization B reads never surface Organization A's policies or MCP servers.
    const orgBListed = await orgBOwnerCaller.aiGateway.mcpAccessPolicies.list({
      orgId: orgB,
      searchQuery: orgAPolicy.name,
    });
    expect(orgBListed.totalCount).toBe(0);
    expect(orgBListed.policies).toEqual([]);

    const orgBCatalog =
      await orgBOwnerCaller.aiGateway.mcpAccessPolicies.listCatalog({
        orgId: orgB,
      });
    expect(orgBCatalog.servers.map((server) => server.name)).toEqual([
      "linear",
    ]);

    // Foreign policy IDs and search terms under Organization B cannot mutate Organization A's policy.
    await expect(
      orgBOwnerCaller.aiGateway.mcpAccessPolicies.update({
        orgId: orgB,
        id: orgAPolicy.id,
        name: "Cross-org edit",
        patterns: ["*"],
        assignments: [{ scope: "API_KEY", apiKeyId: orgBKey.id }],
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "MCP access policy not found",
    });

    for (const target of [
      { type: "ids" as const, ids: [orgAPolicy.id] },
      { type: "matching" as const, searchQuery: orgAPolicy.name },
    ]) {
      expect(
        await orgBOwnerCaller.aiGateway.mcpAccessPolicies.setAssignments({
          orgId: orgB,
          target,
          assignments: [{ scope: "API_KEY", apiKeyId: orgBKey.id }],
        }),
      ).toEqual({ updatedCount: 0 });
      expect(
        await orgBOwnerCaller.aiGateway.mcpAccessPolicies.delete({
          orgId: orgB,
          target,
        }),
      ).toEqual({ deletedCount: 0 });
    }

    // Foreign group, user, and API-key assignment targets are rejected under Organization B.
    const foreignAssignments = [
      {
        assignment: { scope: "GROUP" as const, groupId: orgAGroup.id },
        message: "Selected group not found",
      },
      {
        assignment: { scope: "USER" as const, userId: orgAMember.id },
        message: "Selected organization member not found",
      },
      {
        assignment: { scope: "API_KEY" as const, apiKeyId: orgAKey.id },
        message: "Selected gateway key not found",
      },
    ];

    for (const { assignment, message } of foreignAssignments) {
      await expectAllRejected(
        [
          () =>
            orgBOwnerCaller.aiGateway.mcpAccessPolicies.create({
              orgId: orgB,
              name: `Foreign ${assignment.scope}`,
              patterns: ["*"],
              assignments: [assignment],
            }),
          () =>
            orgBOwnerCaller.aiGateway.mcpAccessPolicies.update({
              orgId: orgB,
              id: orgBPolicy.id,
              name: orgBPolicy.name,
              patterns: orgBPolicy.patterns,
              assignments: [assignment],
            }),
          () =>
            orgBOwnerCaller.aiGateway.mcpAccessPolicies.setAssignments({
              orgId: orgB,
              target: { type: "ids", ids: [orgBPolicy.id] },
              assignments: [assignment],
            }),
        ],
        { code: "NOT_FOUND", message },
      );
    }

    expect(await readPolicies()).toEqual(policiesBefore);
    expect(
      await prisma.auditLog.count({ where: { orgId: { in: orgIds } } }),
    ).toBe(auditCountBefore);
  });

  it("returns only MCP servers allowed by active policies from getClientSetup", async () => {
    const { orgId, admin, adminCaller } = await setupOrgWithServers([
      "linear",
      "github",
      "slack",
    ]);
    const member = await createUser("Member");
    await Promise.all([
      createOrgMembership(prisma, {
        orgId,
        userId: admin.id,
        role: Role.OWNER,
      }),
      createOrgMembership(prisma, {
        orgId,
        userId: member.id,
        role: Role.MEMBER,
      }),
    ]);
    const memberCaller = createCaller({
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });

    const memberKey = await createGatewayKey(orgId, member.id);
    const serviceAccountKey = await createGatewayKey(orgId, null);

    // Restrict the member to `github` and the admin to `linear`, while the org default stays `*`.
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Member GitHub only",
      patterns: ["github:*"],
      assignments: [{ scope: "USER", userId: member.id }],
    });
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Admin Linear only",
      patterns: ["linear:*"],
      assignments: [{ scope: "USER", userId: admin.id }],
    });

    const memberSetup = await memberCaller.aiGateway.getClientSetup({ orgId });
    expect(memberSetup.mcpServers).toEqual(["github"]);

    const memberKeySetup = await memberCaller.aiGateway.getClientSetup({
      orgId,
      apiKeyId: memberKey.id,
    });
    expect(memberKeySetup.mcpServers).toEqual(["github"]);

    // Service-account keys evaluate org/key policies rather than the admin's personal user policy.
    const serviceAccountSetup = await adminCaller.aiGateway.getClientSetup({
      orgId,
      apiKeyId: serviceAccountKey.id,
    });
    expect(serviceAccountSetup.mcpServers).toEqual([
      "github",
      "linear",
      "slack",
    ]);

    // Non-admins cannot probe a service-account key's accessible MCP servers.
    const hiddenKeySetup = await memberCaller.aiGateway.getClientSetup({
      orgId,
      apiKeyId: serviceAccountKey.id,
    });
    expect(hiddenKeySetup.mcpServers).toEqual([]);
  });

  it("persists guardrail targets and splits model vs MCP guardrails across resolve services", async () => {
    const { orgId, admin, adminCaller } = await setupOrgWithServers(["docs"]);
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const key = await createGatewayKey(orgId, admin.id);
    const createGuardrail = (
      params: Pick<
        Parameters<typeof adminCaller.aiGateway.guardrails.create>[0],
        "name" | "targets"
      > & { action: "BLOCK" | "LOG" | "REDACT" },
    ) =>
      adminCaller.aiGateway.guardrails.create({
        orgId,
        type: "REGEX",
        presets: ["email"],
        assignments: [{ scope: "ORGANIZATION" }],
        ...params,
      });

    await expect(
      createGuardrail({
        name: "Invalid block entire input",
        action: "BLOCK",
        targets: ["ENTIRE_INPUT", "TOOL_CALL_ARGUMENTS"],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await createGuardrail({
      name: "Model only",
      action: "BLOCK",
      targets: ["LAST_TURN", "OUTPUT"],
    });
    await createGuardrail({
      name: "MCP only",
      action: "REDACT",
      targets: ["TOOL_CALL_ARGUMENTS", "TOOL_CALL_RESULTS"],
    });
    const mixed = await createGuardrail({
      name: "Mixed rule",
      action: "LOG",
      targets: ["ENTIRE_INPUT", "TOOL_CALL_ARGUMENTS"],
    });
    expect(mixed.targets).toEqual(["ENTIRE_INPUT", "TOOL_CALL_ARGUMENTS"]);

    const cached = await new GatewayGuardrailService(prisma).resolveForKey({
      organizationId: orgId,
      apiKeyId: key.id,
      userId: admin.id,
    });
    const modelResolved = await resolveCachedGuardrails(cached, orgId, "model");
    expect(modelResolved).toMatchObject([
      { name: "Mixed rule", scope: "entire_input", runs_on: ["request"] },
      {
        name: "Model only",
        scope: "last_turn",
        runs_on: ["request", "response"],
      },
    ]);

    const mcpResolved = await new GatewayMcpResolveService(prisma).resolve({
      fastHashedSecretKey: key.fastHashedSecretKey,
      serverName: "docs",
      requestBytes: 64,
    });
    expect(mcpResolved).toMatchObject({
      guardrails: [
        { name: "MCP only", runs_on: ["request", "response"] },
        { name: "Mixed rule", runs_on: ["request"] },
      ],
    });

    // Rows written before `targets` existed still resolve from `scope`.
    await prisma.gatewayGuardrail.update({
      where: { id: mixed.id },
      data: { scope: "LAST_TURN_AND_OUTPUT", targets: [] },
    });
    const { rows } = await adminCaller.aiGateway.guardrails.list({ orgId });
    expect(rows.find(({ id }) => id === mixed.id)?.targets).toEqual([
      "LAST_TURN",
      "OUTPUT",
    ]);
  });
});
