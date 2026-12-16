import { afterEach, describe, expect, it, vi } from "vitest";

import {
  Prisma,
  type ApiKey,
  type PrismaClient,
} from "@langfuse/shared/src/db";
import { InternalServerError, ServiceUnavailableError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { OrganizationId, ProjectId, SystemRoleId } from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import {
  OrganizationRepository,
  type OrganizationWithProjects,
} from "@/src/features/auth/policy/organizationRepository";
import {
  ContextResolver,
  type ResolveContextParams,
} from "@/src/features/auth/policy/contextResolver";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

const ORG = "org_1";
const PRJ = "prj_1";
const OTHER_PRJ = "prj_2";
const USER = "user_1";
const MEMBER_USER = "user_member";
const ADMIN_USER = "user_admin";
const PROJECT_USER = "user_project";
const TENANT = OrganizationId(ORG);
const ORGANIZATION_CREATED_AT = new Date("2026-09-16T00:00:00.000Z");

const orgRow = (
  over: Partial<OrganizationWithProjects> = {},
): OrganizationWithProjects =>
  ({
    id: ORG,
    createdAt: ORGANIZATION_CREATED_AT,
    cloudConfig: null,
    cloudFreeTierUsageThresholdState: null,
    cloudMonthlyIngestionLimit: null,
    cloudMonthlyIngestionLimitState: null,
    projects: [{ id: PRJ }, { id: OTHER_PRJ }],
    ...over,
  }) as unknown as OrganizationWithProjects;

const orgAssignment = (principal: object, systemRole: string) => ({
  ...principal,
  systemRole,
  roleId: `system/${systemRole}`,
  ownerId: `organization/${ORG}`,
  projectId: null,
  orgId: ORG,
});

// Backfilled keys receive their legacy role, owned by their project or organization.
const assignmentsFor = (principalId: string) => {
  const principal = {
    principalId,
    apiKeyId: principalId.slice(7),
    userId: null,
  };
  if (principalId === "apiKey/key_o")
    return [
      {
        systemRole: "LEGACY_ORGANIZATION_API_KEY",
        roleId: "system/LEGACY_ORGANIZATION_API_KEY",
        ...principal,
        ownerId: `organization/${ORG}`,
        projectId: null,
        orgId: ORG,
      },
    ];
  if (principalId === "apiKey/key_p")
    return [
      {
        systemRole: "LEGACY_PROJECT_API_KEY",
        roleId: "system/LEGACY_PROJECT_API_KEY",
        ...principal,
        ownerId: `project/${PRJ}`,
        projectId: PRJ,
        orgId: ORG,
      },
    ];
  if (principalId === "apiKey/key_u")
    return [orgAssignment(principal, "ADMIN")];
  if (principalId === "apiKey/key_ug")
    return [orgAssignment(principal, "AI_GATEWAY_INFERENCE")];
  if (principalId === `user/${MEMBER_USER}`)
    return [orgAssignment(principal, "MEMBER")];
  if (principalId === `user/${ADMIN_USER}`)
    return [orgAssignment(principal, "ADMIN")];
  if (principalId === `user/${PROJECT_USER}`)
    return [
      orgAssignment(principal, "NONE"),
      {
        ...orgAssignment(principal, "VIEWER"),
        ownerId: `project/${PRJ}`,
        projectId: PRJ,
      },
    ];
  if (principalId === "apiKey/key_v")
    return [
      {
        ...principal,
        systemRole: "VIEWER",
        roleId: "system/VIEWER",
        ownerId: `project/${PRJ}`,
        projectId: PRJ,
        orgId: ORG,
      },
    ];
  return [];
};

const mockPrisma = (row: OrganizationWithProjects | null): PrismaClient =>
  ({
    organization: {
      findUnique: async () => row,
      findFirst: async () => row,
      findMany: async () => (row ? [row] : []),
    },
    roleAssignment: {
      findMany: async ({ where }: { where: { principalId?: string } }) =>
        where.principalId ? assignmentsFor(where.principalId) : [],
    },
    project: {
      findMany: async () => (row?.projects ?? []).map((p) => ({ id: p.id })),
    },
  }) as unknown as PrismaClient;

const resolverFor = (row: OrganizationWithProjects | null): ContextResolver =>
  new ContextResolver(
    new OrganizationRepository(mockPrisma(row)),
    mockPrisma(row),
  );

const contextFor = async (
  params: ResolveContextParams,
  row: OrganizationWithProjects | null = orgRow(),
): Promise<AuthorizationContext> => {
  const resolved = await resolverFor(row).resolve(params);
  if (!resolved.success) throw resolved.error;
  return resolved.context;
};

const apiKey = (over: Partial<ApiKey> = {}): ApiKey => ({
  id: "key_p",
  createdAt: new Date(0),
  note: null,
  publicKey: "pk-lf-1",
  hashedSecretKey: "hsk",
  fastHashedSecretKey: "fhsk",
  displaySecretKey: "sk-...abc",
  lastUsedAt: null,
  expiresAt: null,
  isInAppAgentKey: false,
  projectId: PRJ,
  orgId: ORG,
  scope: "PROJECT",
  createdByUserId: USER,
  createdByApiKeyId: null,
  userId: null,
  ...over,
});
const orgKey = (over: Partial<ApiKey> = {}): ApiKey =>
  apiKey({ id: "key_o", scope: "ORGANIZATION", projectId: null, ...over });
const userKey = (over: Partial<ApiKey> = {}): ApiKey =>
  apiKey({
    id: "key_u",
    scope: "USER",
    projectId: null,
    userId: MEMBER_USER,
    ...over,
  });

describe("resolves the admin key", () => {
  it("grants admin over any project and org", async () => {
    const ctx = await contextFor({ authorization: "admin" });
    expect(ctx.principal.kind).toBe("admin");
    expect(
      authorize(ctx, OrganizationId("any"), "prompts:read", ProjectId("any"))
        .success,
    ).toBe(true);
    expect(
      authorize(
        ctx,
        OrganizationId("any"),
        "projects:create",
        OrganizationId("any"),
      ).success,
    ).toBe(true);
  });

  it("carries OWNER policies bound to the wildcard tenant and resources", async () => {
    const ctx = await contextFor({ authorization: "admin" });
    expect(ctx.policies).toHaveLength(1);
    const [policies] = ctx.policies;
    expect(policies.length).toBeGreaterThan(0);
    expect(policies.every((p) => p.tenantId === OrganizationId("*"))).toBe(
      true,
    );
    expect(policies.every((p) => p.roleId === SystemRoleId("OWNER"))).toBe(
      true,
    );
    const org = policies.find((p) => p.id === "system/OWNER:organization");
    const project = policies.find((p) => p.id === "system/OWNER:project");
    expect(org?.resources).toEqual([OrganizationId("*")]);
    expect(project?.resources).toEqual([ProjectId("*")]);
    // The org wildcard carries an org action and the project wildcard a
    // project action, i.e. each kind's policy bound to its own resource.
    expect(org?.actions).toContain("projects:create");
    expect(project?.actions).toContain("prompts:read");
  });
});

describe("presentation rides in the input", () => {
  it("the same row is full-access under privateKey and scores-only under publicKey", async () => {
    const priv = await contextFor({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    const pub = await contextFor({
      authorization: "publicKey",
      apiKey: apiKey(),
    });
    expect(authorize(priv, TENANT, "traces:read", ProjectId(PRJ)).success).toBe(
      true,
    );
    expect(authorize(pub, TENANT, "scores:save", ProjectId(PRJ)).success).toBe(
      true,
    );
    expect(authorize(pub, TENANT, "traces:read", ProjectId(PRJ)).success).toBe(
      false,
    );
  });
});

describe("publicKey is capped by the key's stored role", () => {
  it("grants no scores:save to a key whose role lacks it", async () => {
    const ctx = await contextFor({
      authorization: "publicKey",
      apiKey: apiKey({ id: "key_v" }),
    });
    expect(authorize(ctx, TENANT, "scores:save", ProjectId(PRJ)).success).toBe(
      false,
    );
  });
});

describe("expansion table: scope PROJECT, privateKey", () => {
  it("grants the project vocabulary less project administration over the bound project only", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    expect(authorize(ctx, TENANT, "prompts:read", ProjectId(PRJ)).success).toBe(
      true,
    );
    expect(authorize(ctx, TENANT, "project:read", ProjectId(PRJ)).success).toBe(
      true,
    );
    expect(authorize(ctx, TENANT, "apiKeys:CUD", ProjectId(PRJ)).success).toBe(
      false,
    );
    expect(
      authorize(ctx, TENANT, "project:update", ProjectId(PRJ)).success,
    ).toBe(false);
    expect(
      authorize(ctx, TENANT, "prompts:read", ProjectId(OTHER_PRJ)).success,
    ).toBe(false);
  });
  it("does not satisfy org-level actions", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    expect(
      authorize(ctx, TENANT, "project:read", OrganizationId(ORG)).success,
    ).toBe(false);
  });
});

describe("expansion table: scope ORGANIZATION, privateKey", () => {
  it("grants the org vocabulary plus project administration over any project of its own tenant", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: orgKey(),
    });
    expect(
      authorize(ctx, TENANT, "projects:read", OrganizationId(ORG)).success,
    ).toBe(true);
    expect(authorize(ctx, TENANT, "project:read", ProjectId(PRJ)).success).toBe(
      true,
    );
    // The org key binds project actions to the project-kind wildcard, so any
    // project of its own tenant is covered, not only the seeded ones.
    expect(
      authorize(ctx, TENANT, "apiKeys:CUD", ProjectId(OTHER_PRJ)).success,
    ).toBe(true);
    // The wildcard is tenant-scoped: a project of another org is not covered.
    expect(
      authorize(
        ctx,
        OrganizationId("org_foreign"),
        "project:read",
        ProjectId("prj_foreign"),
      ).success,
    ).toBe(false);
    expect(authorize(ctx, TENANT, "traces:read", ProjectId(PRJ)).success).toBe(
      false,
    );
  });
});

describe("expansion table: scope USER, privateKey", () => {
  it("binds the key to its org and carries the user's policies and then its own", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: userKey(),
    });
    expect(
      ctx.principal.kind === "apiKey" && ctx.principal.boundResource,
    ).toEqual({ orgId: ORG });
    expect(ctx.policies).toHaveLength(2);
    expect(ctx.policies[0].every((p) => p.roleId === "system/MEMBER")).toBe(
      true,
    );
    expect(ctx.policies[1].every((p) => p.roleId === "system/ADMIN")).toBe(
      true,
    );
  });

  it("allows what both the user and the key allow", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: userKey(),
    });
    expect(authorize(ctx, TENANT, "prompts:read", ProjectId(PRJ)).success).toBe(
      true,
    );
  });

  it("denies what the key allows but the user does not", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: userKey(),
    });
    expect(
      authorize(ctx, TENANT, "organization:CRUD_apiKeys", OrganizationId(ORG))
        .success,
    ).toBe(false);
  });

  it("denies what the user allows but the key does not", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: userKey({ id: "key_ug", userId: ADMIN_USER }),
    });
    expect(
      authorize(ctx, TENANT, "gateway:invoke", OrganizationId(ORG)).success,
    ).toBe(true);
    expect(
      authorize(ctx, TENANT, "gateway:read", OrganizationId(ORG)).success,
    ).toBe(false);
    expect(authorize(ctx, TENANT, "prompts:read", ProjectId(PRJ)).success).toBe(
      false,
    );
  });

  it("denies everything once the user holds no role", async () => {
    const prisma = mockPrisma(orgRow());
    Object.assign(prisma, {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn((fn: (tx: PrismaClient) => unknown) => fn(prisma)),
    });
    Object.assign(prisma.roleAssignment, {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    });
    const resolved = await new ContextResolver(
      new OrganizationRepository(prisma),
      prisma,
    ).resolve({
      authorization: "privateKey",
      apiKey: userKey({ userId: "user_removed" }),
    });
    if (!resolved.success) throw resolved.error;
    const ctx = resolved.context;
    expect(ctx.policies[0]).toEqual([]);
    expect(authorize(ctx, TENANT, "prompts:read", ProjectId(PRJ)).success).toBe(
      false,
    );
  });

  it("loads the user's, the user's groups' and the key's roles concurrently", async () => {
    const prisma = mockPrisma(orgRow());
    let inFlight = 0;
    let maxInFlight = 0;
    Object.assign(prisma.roleAssignment, {
      findMany: async ({ where }: { where: { principalId?: string } }) => {
        maxInFlight = Math.max(maxInFlight, ++inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        inFlight--;
        return where.principalId ? assignmentsFor(where.principalId) : [];
      },
    });
    const resolved = await new ContextResolver(
      new OrganizationRepository(prisma),
      prisma,
    ).resolve({ authorization: "privateKey", apiKey: userKey() });
    if (!resolved.success) throw resolved.error;
    expect(maxInFlight).toBe(3);
    expect(resolved.context.policies.map((set) => set[0]?.roleId)).toEqual([
      "system/MEMBER",
      "system/ADMIN",
    ]);
  });

  it("denies a user key without a user", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: userKey({ userId: null }),
    });
    expect(authorize(ctx, TENANT, "prompts:read", ProjectId(PRJ)).success).toBe(
      false,
    );
  });

  it("collapses a user key with a null orgId to an InternalServerError", async () => {
    const resolved = await resolverFor(orgRow()).resolve({
      authorization: "privateKey",
      apiKey: userKey({ orgId: null }),
    });
    expect(resolved.success).toBe(false);
    if (!resolved.success) {
      expect(resolved.error).toBeInstanceOf(InternalServerError);
    }
  });
});

describe("resolves an ephemeral credential", () => {
  it("allows only what both the credential and its user allow, on the granted resources", async () => {
    const ctx = await contextFor({
      authorization: "ephemeral",
      userId: MEMBER_USER,
      actions: ["prompts:read", "organization:CRUD_apiKeys"],
      resources: [ProjectId(PRJ), OrganizationId(ORG)],
    });
    expect(ctx.principal).toMatchObject({
      kind: "ephemeral",
      userId: MEMBER_USER,
    });
    expect(authorize(ctx, TENANT, "prompts:read", ProjectId(PRJ)).success).toBe(
      true,
    );
    expect(
      authorize(ctx, TENANT, "prompts:read", ProjectId(OTHER_PRJ)).success,
    ).toBe(false);
    expect(
      authorize(ctx, TENANT, "datasets:read", ProjectId(PRJ)).success,
    ).toBe(false);
    expect(
      authorize(ctx, TENANT, "organization:CRUD_apiKeys", OrganizationId(ORG))
        .success,
    ).toBe(false);
  });
});

describe("resolves a session", () => {
  it("binds the user to their orgs, keeping only the projects they can read, with their policies", async () => {
    const ctx = await contextFor({
      authorization: "session",
      user: {
        id: PROJECT_USER,
        name: "Project User",
        email: "p@example.com",
        organizationMemberships: [
          {
            organization: orgRow({
              cloudFreeTierUsageThresholdState: "BLOCKED",
              accessAuditLogEnabled: true,
            }),
          },
        ],
      },
    });
    expect(ctx.principal).toMatchObject({
      kind: "user",
      user: { id: PROJECT_USER, name: "Project User", email: "p@example.com" },
      organizations: [
        {
          orgId: ORG,
          organizationCreatedAt: ORGANIZATION_CREATED_AT.toISOString(),
          rateLimitOverrides: [],
          projectIds: [PRJ],
          isIngestionSuspended: true,
          accessAuditLogEnabled: true,
        },
      ],
    });
    expect(new Set(ctx.policies.flat().map((policy) => policy.roleId))).toEqual(
      new Set([SystemRoleId("NONE"), SystemRoleId("VIEWER")]),
    );
  });

  it("fails to resolve an org whose cloud config does not parse", async () => {
    const resolved = await resolverFor(orgRow()).resolve({
      authorization: "session",
      user: {
        id: PROJECT_USER,
        name: "Project User",
        email: "p@example.com",
        organizationMemberships: [
          { organization: orgRow({ cloudConfig: { plan: 42 } }) },
        ],
      },
    });
    expect(resolved.success).toBe(false);
    if (!resolved.success) {
      expect(resolved.error).toBeInstanceOf(InternalServerError);
    }
  });
});

describe("attribution", () => {
  it("carries createdByUserId to principal.userId", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    expect(ctx.principal.kind === "apiKey" && ctx.principal.userId).toBe(USER);
  });

  it("apiKey principal: carries isInAppAgentKey", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: apiKey({ isInAppAgentKey: true }),
    });
    expect(
      ctx.principal.kind === "apiKey" && ctx.principal.isInAppAgentKey,
    ).toBe(true);
  });

  it("carries the organization creation time", async () => {
    const ctx = await contextFor({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    const org =
      ctx.principal.kind === "apiKey" ? ctx.principal.organizations[0] : null;
    expect(org?.organizationCreatedAt).toBe(
      ORGANIZATION_CREATED_AT.toISOString(),
    );
  });
});

describe("org suspension rides as a boolean, not a policy", () => {
  it("carries isIngestionSuspended while the PDP still grants creation", async () => {
    const ctx = await contextFor(
      { authorization: "privateKey", apiKey: apiKey() },
      orgRow({ cloudFreeTierUsageThresholdState: "BLOCKED" }),
    );
    const org =
      ctx.principal.kind === "apiKey" ? ctx.principal.organizations[0] : null;
    expect(org?.isIngestionSuspended).toBe(true);
    expect(
      authorize(ctx, TENANT, "traces:create", ProjectId(PRJ)).success,
    ).toBe(true);
  });

  it("suspends ingestion for monthly limit BLOCKED only when kill switch and per-org gate are enabled", async () => {
    const { env } = await import("@/src/env.mjs");
    const mutableEnv = env as {
      LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED: "true" | "false";
    };
    const original =
      mutableEnv.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED;

    try {
      mutableEnv.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = "false";
      const disabledCtx = await contextFor(
        { authorization: "privateKey", apiKey: apiKey() },
        orgRow({
          cloudConfig: { monthlyIngestionLimitEnabled: true },
          cloudMonthlyIngestionLimit: 100,
          cloudCurrentCycleUsage: 100,
          cloudMonthlyIngestionLimitState: "BLOCKED",
        }),
      );
      const disabledOrg =
        disabledCtx.principal.kind === "apiKey"
          ? disabledCtx.principal.organizations[0]
          : null;
      expect(disabledOrg?.isIngestionSuspended).toBe(false);
      expect(disabledOrg?.monthlyIngestionLimit).toBeNull();

      mutableEnv.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = "true";
      const noOrgGateCtx = await contextFor(
        { authorization: "privateKey", apiKey: apiKey() },
        orgRow({
          cloudConfig: null,
          cloudMonthlyIngestionLimit: 100,
          cloudCurrentCycleUsage: 100,
          cloudMonthlyIngestionLimitState: "BLOCKED",
        }),
      );
      const noOrgGateOrg =
        noOrgGateCtx.principal.kind === "apiKey"
          ? noOrgGateCtx.principal.organizations[0]
          : null;
      expect(noOrgGateOrg?.isIngestionSuspended).toBe(false);

      const enabledCtx = await contextFor(
        { authorization: "privateKey", apiKey: apiKey() },
        orgRow({
          cloudConfig: { monthlyIngestionLimitEnabled: true },
          cloudMonthlyIngestionLimit: 100,
          cloudCurrentCycleUsage: 100,
          cloudMonthlyIngestionLimitState: "BLOCKED",
        }),
      );
      const enabledOrg =
        enabledCtx.principal.kind === "apiKey"
          ? enabledCtx.principal.organizations[0]
          : null;
      expect(enabledOrg?.isIngestionSuspended).toBe(true);
      expect(enabledOrg?.ingestionSuspendedByFreeTier).toBe(false);
      expect(enabledOrg?.monthlyIngestionLimit).toBe(100);

      const raisedLimitCtx = await contextFor(
        { authorization: "privateKey", apiKey: apiKey() },
        orgRow({
          cloudConfig: { monthlyIngestionLimitEnabled: true },
          cloudMonthlyIngestionLimit: 500,
          cloudCurrentCycleUsage: 100,
          cloudMonthlyIngestionLimitState: "BLOCKED",
        }),
      );
      const raisedLimitOrg =
        raisedLimitCtx.principal.kind === "apiKey"
          ? raisedLimitCtx.principal.organizations[0]
          : null;
      expect(raisedLimitOrg?.isIngestionSuspended).toBe(false);

      const removedLimitCtx = await contextFor(
        { authorization: "privateKey", apiKey: apiKey() },
        orgRow({
          cloudConfig: { monthlyIngestionLimitEnabled: true },
          cloudMonthlyIngestionLimit: null,
          cloudCurrentCycleUsage: 100,
          cloudMonthlyIngestionLimitState: "BLOCKED",
        }),
      );
      const removedLimitOrg =
        removedLimitCtx.principal.kind === "apiKey"
          ? removedLimitCtx.principal.organizations[0]
          : null;
      expect(removedLimitOrg?.isIngestionSuspended).toBe(false);
    } finally {
      mutableEnv.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = original;
    }
  });
});

describe("a verified key with no org is a 500 invariant break", () => {
  it("collapses a missing org to an InternalServerError", async () => {
    const resolved = await resolverFor(null).resolve({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    expect(resolved.success).toBe(false);
    if (!resolved.success) {
      expect(resolved.error).toBeInstanceOf(InternalServerError);
    }
  });

  it("collapses an org key with a null orgId to an InternalServerError", async () => {
    const resolved = await resolverFor(orgRow()).resolve({
      authorization: "privateKey",
      apiKey: orgKey({ orgId: null }),
    });
    expect(resolved.success).toBe(false);
    if (!resolved.success) {
      expect(resolved.error).toBeInstanceOf(InternalServerError);
    }
  });

  it("collapses a project key with a null projectId to an InternalServerError", async () => {
    const resolved = await resolverFor(orgRow()).resolve({
      authorization: "privateKey",
      apiKey: apiKey({ projectId: null }),
    });
    expect(resolved.success).toBe(false);
    if (!resolved.success) {
      expect(resolved.error).toBeInstanceOf(InternalServerError);
    }
  });
});

describe("role lookup", () => {
  it("denies a key that backfill leaves without roles", async () => {
    const prisma = mockPrisma(orgRow());
    prisma.roleAssignment.findMany = vi.fn().mockResolvedValue([]);
    prisma.$transaction = vi.fn().mockResolvedValue(undefined);
    const resolver = new ContextResolver(
      new OrganizationRepository(prisma),
      prisma,
    );
    const resolved = await resolver.resolve({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    if (!resolved.success) throw resolved.error;
    expect(resolved.context.policies).toEqual([[]]);
    expect(
      authorize(resolved.context, TENANT, "prompts:read", ProjectId(PRJ))
        .success,
    ).toBe(false);
  });

  it("allows a stored role that grants no actions", async () => {
    const prisma = mockPrisma(orgRow());
    prisma.roleAssignment.findMany = vi.fn().mockResolvedValue([
      {
        ...assignmentsFor("apiKey/key_p")[0],
        systemRole: "NONE",
        roleId: "system/NONE",
      },
    ]);
    prisma.$transaction = vi.fn();
    const resolver = new ContextResolver(
      new OrganizationRepository(prisma),
      prisma,
    );
    const resolved = await resolver.resolve({
      authorization: "privateKey",
      apiKey: apiKey(),
    });
    expect(resolved).toMatchObject({
      success: true,
      context: { policies: [[{ roleId: SystemRoleId("NONE"), actions: [] }]] },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["P2002", "P2003"])(
    "returns a generic 503 for a backfill %s error",
    async (code) => {
      vi.spyOn(logger, "error").mockImplementation(() => logger);
      const prisma = mockPrisma(orgRow());
      const failure = new Prisma.PrismaClientKnownRequestError("write failed", {
        code,
        clientVersion: Prisma.prismaVersion.client,
      });
      prisma.roleAssignment.findMany = vi.fn().mockResolvedValue([]);
      prisma.$transaction = vi.fn().mockRejectedValue(failure);
      const resolver = new ContextResolver(
        new OrganizationRepository(prisma),
        prisma,
      );
      expect(
        await resolver.resolve({
          authorization: "privateKey",
          apiKey: apiKey(),
        }),
      ).toMatchObject({
        success: false,
        error: {
          httpCode: 503,
          message: new ServiceUnavailableError().message,
        },
      });
    },
  );

  it("returns a generic 500 for a database error, logging the redacted diagnostic, and does not backfill", async () => {
    const secret = "sk-lf-test-secret-12345678";
    const log = vi.spyOn(logger, "error").mockImplementation(() => logger);
    const prisma = mockPrisma(orgRow());
    const failure = new Error(`role lookup unavailable ${secret}`);
    prisma.roleAssignment.findMany = vi.fn().mockRejectedValue(failure);
    prisma.$transaction = vi.fn();
    const resolver = new ContextResolver(
      new OrganizationRepository(prisma),
      prisma,
    );
    expect(
      await resolver.resolve({ authorization: "privateKey", apiKey: apiKey() }),
    ).toMatchObject({
      success: false,
      error: { httpCode: 500, message: new InternalServerError().message },
    });
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("role lookup unavailable");
    expect(logged).not.toContain(secret);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
