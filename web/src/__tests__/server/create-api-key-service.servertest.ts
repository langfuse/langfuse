import { v4 as uuidv4 } from "uuid";

import { prisma } from "@langfuse/shared/src/db";
import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
  type Role,
} from "@langfuse/shared";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { ApiKeyId, ProjectId } from "@langfuse/shared/rbac";

import {
  createSession,
  type TestOrganization,
} from "@/src/__tests__/fixtures/session-factory";
import { createApiKey } from "@/src/features/apiKeys/server/createApiKey";
import { type ServerContext } from "@/src/features/context/server";
import { withAuthorizationContext } from "@/src/features/context/withAuthorizationContext";
import { getRolesForPrincipal } from "@/src/features/rbac/getRolesForPrincipal";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

describe("createApiKey", () => {
  it("requires apiKeys:CUD on the project for a project key", async () => {
    const { orgId, projectId } = await createOrg();
    const user = await createUser();
    const asProjectRole = (role: Role) =>
      memberContext(user.id, {
        id: orgId,
        role: "NONE",
        projects: [{ id: projectId, role }],
      });
    const input = {
      scope: "PROJECT",
      orgId,
      projectId,
      role: "VIEWER",
    } as const;

    await expect(
      createApiKey({ ctx: asProjectRole("MEMBER"), input }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const created = await createApiKey({ ctx: asProjectRole("ADMIN"), input });

    expect(await storedKey(created.id)).toMatchObject({
      scope: "PROJECT",
      projectId,
      orgId: null,
      createdByUserId: user.id,
      roleAssignments: [{ systemRole: "VIEWER", orgId, projectId }],
    });
  });

  it("rejects a project key whose project is outside the claimed organization", async () => {
    const [{ orgId, projectId }, { orgId: otherOrgId }] = await Promise.all([
      createOrg(),
      createOrg(),
    ]);
    const user = await createUser();
    const ctx = memberContext(user.id, {
      id: orgId,
      role: "OWNER",
      projects: [{ id: projectId, role: "OWNER" }],
    });

    await expect(
      createApiKey({
        ctx,
        input: {
          scope: "PROJECT",
          orgId: otherOrgId,
          projectId,
          role: "VIEWER",
        },
      }),
    ).rejects.toBeInstanceOf(LangfuseNotFoundError);
  });

  it("requires organization:CRUD_apiKeys for an organization key", async () => {
    const { orgId } = await createOrg();
    const user = await createUser();
    const input = { scope: "ORGANIZATION", orgId, role: "ADMIN" } as const;

    await expect(
      createApiKey({
        ctx: memberContext(user.id, {
          id: orgId,
          role: "ADMIN",
          plan: "cloud:team",
        }),
        input,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const created = await createApiKey({
      ctx: memberContext(user.id, {
        id: orgId,
        role: "OWNER",
        plan: "cloud:team",
      }),
      input,
    });

    expect(await storedKey(created.id)).toMatchObject({
      scope: "ORGANIZATION",
      orgId,
      roleAssignments: [{ systemRole: "ADMIN", orgId, projectId: null }],
    });
  });

  it("lets a member create a user key bound to themselves only", async () => {
    const { orgId } = await createOrg();
    const [user, other] = await Promise.all([createUser(), createUser()]);
    const ctx = memberContext(user.id, { id: orgId, role: "VIEWER" });

    await expect(
      createApiKey({
        ctx,
        input: { scope: "USER", orgId, userId: other.id, role: "VIEWER" },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const created = await createApiKey({
      ctx,
      input: { scope: "USER", orgId, userId: user.id, role: "VIEWER" },
    });

    expect(await storedKey(created.id)).toMatchObject({
      scope: "USER",
      orgId,
      userId: user.id,
      createdByUserId: user.id,
      roleAssignments: [{ systemRole: "VIEWER", orgId }],
    });
  });

  it("rejects a user key in an organization the caller is not a member of", async () => {
    const [{ orgId }, { orgId: otherOrgId }] = await Promise.all([
      createOrg(),
      createOrg(),
    ]);
    const user = await createUser();

    await expect(
      createApiKey({
        ctx: memberContext(user.id, { id: orgId, role: "OWNER" }),
        input: {
          scope: "USER",
          orgId: otherOrgId,
          userId: user.id,
          role: "VIEWER",
        },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("requires organization:manageOwnership to grant an organization ownership role", async () => {
    const { orgId } = await createOrg();
    const user = await createUser();
    const input = { scope: "ORGANIZATION", orgId, role: "OWNER" } as const;

    await expect(
      createApiKey({
        ctx: memberContext(user.id, {
          id: orgId,
          role: "ADMIN",
          plan: "cloud:team",
        }),
        input,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      createApiKey({
        ctx: memberContext(user.id, {
          id: orgId,
          role: "OWNER",
          plan: "cloud:team",
        }),
        input,
      }),
    ).resolves.toMatchObject({ secretKey: expect.any(String) });
  });

  it.each([
    { scope: "PROJECT", role: "AI_GATEWAY_INFERENCE" },
    { scope: "USER", role: "LEGACY_ORGANIZATION_API_KEY" },
    { scope: "USER", role: "OWNER" },
  ] as const)(
    "rejects the $role role on a $scope key without creating it",
    async ({ scope, role }) => {
      const { orgId, projectId } = await createOrg();
      const user = await createUser();
      const ctx = memberContext(user.id, {
        id: orgId,
        role: "OWNER",
        projects: [{ id: projectId, role: "OWNER" }],
      });
      const resource =
        scope === "PROJECT"
          ? ({ scope, orgId, projectId } as const)
          : ({ scope, orgId, userId: user.id } as const);

      await expect(
        createApiKey({ ctx, input: { ...resource, role } }),
      ).rejects.toBeInstanceOf(InvalidRequestError);
      expect(
        await prisma.apiKey.count({ where: { createdByUserId: user.id } }),
      ).toBe(0);
    },
  );
});

describe("apiKeys.create", () => {
  it("requires a role", async () => {
    const { orgId } = await createOrg();
    const user = await createUser();
    const caller = callerFor(user.id, { id: orgId, role: "OWNER" });

    await expect(
      caller.apiKeys.create({
        scope: "USER",
        orgId,
        userId: user.id,
        name: "no role",
        expiresAt: null,
      } as never),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects an expiration date in the past", async () => {
    const { orgId, projectId } = await createOrg();
    const user = await createUser();
    const caller = callerFor(user.id, ownerOf(orgId, projectId));

    await expect(
      caller.apiKeys.create({
        scope: "PROJECT",
        orgId,
        projectId,
        role: "VIEWER",
        name: "expired",
        expiresAt: new Date(Date.now() - 60_000),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(
      await prisma.apiKey.count({ where: { createdByUserId: user.id } }),
    ).toBe(0);
  });

  it("requires the admin-api entitlement for an organization key", async () => {
    const { orgId } = await createOrg();
    const user = await createUser();
    const input = {
      scope: "ORGANIZATION",
      orgId,
      role: "ADMIN",
      name: "org key",
      expiresAt: null,
    } as const;

    await expect(
      callerFor(user.id, {
        id: orgId,
        role: "OWNER",
        plan: "cloud:hobby",
      }).apiKeys.create(input),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining("admin-api"),
    });
    expect(await prisma.apiKey.count({ where: { orgId } })).toBe(0);
    await expect(
      callerFor(user.id, {
        id: orgId,
        role: "OWNER",
        plan: "cloud:team",
      }).apiKeys.create(input),
    ).resolves.toMatchObject({ secretKey: expect.any(String) });
  });

  it("creates an organization key that reaches every project via the project wildcard", async () => {
    const { orgId } = await createOrg();
    const user = await createUser();

    const key = await callerFor(user.id, {
      id: orgId,
      role: "OWNER",
      plan: "cloud:team",
    }).apiKeys.create({
      scope: "ORGANIZATION",
      orgId,
      role: "ADMIN",
      name: "org key",
      expiresAt: null,
    });

    const projectResources = (
      await getRolesForPrincipal(prisma, ApiKeyId(key.id))
    )
      .flatMap((role) => role.policies)
      .filter((policy) => policy.id.endsWith(":project"))
      .flatMap((policy) => policy.resources);
    expect(projectResources).toContain(ProjectId("*"));
  });

  it.each(["ADMIN", "VIEWER", "APPLICATION", "SCORES_INGEST"] as const)(
    "creates a project key with %s",
    async (role) => {
      const { orgId, projectId } = await createOrg();
      const user = await createUser();

      const key = await callerFor(
        user.id,
        ownerOf(orgId, projectId),
      ).apiKeys.create({
        scope: "PROJECT",
        orgId,
        projectId,
        role,
        name: `${role} key`,
        expiresAt: null,
      });

      expect(await storedKey(key.id)).toMatchObject({
        roleAssignments: [{ systemRole: role, orgId, projectId }],
      });
    },
  );

  it.each([
    "OWNER",
    "ADMIN",
    "VIEWER",
    "APPLICATION",
    "SCORES_INGEST",
  ] as const)("creates an organization key with %s", async (role) => {
    const { orgId } = await createOrg();
    const user = await createUser();

    const key = await callerFor(user.id, {
      id: orgId,
      role: "OWNER",
      plan: "cloud:team",
    }).apiKeys.create({
      scope: "ORGANIZATION",
      orgId,
      role,
      name: `${role} key`,
      expiresAt: null,
    });

    expect(await storedKey(key.id)).toMatchObject({
      roleAssignments: [
        {
          systemRole: role,
          orgId,
          ownerId: `organization/${orgId}`,
          projectId: null,
        },
      ],
    });
  });

  it.each([
    { scope: "PROJECT", role: "OWNER" },
    { scope: "PROJECT", role: "AI_GATEWAY_INFERENCE" },
    { scope: "ORGANIZATION", role: "AI_GATEWAY_INFERENCE" },
    { scope: "ORGANIZATION", role: "AI_GATEWAY" },
    { scope: "ORGANIZATION", role: "INGEST" },
    { scope: "ORGANIZATION", role: "LEGACY_ORGANIZATION_API_KEY" },
    { scope: "PROJECT", role: "LEGACY_PROJECT_API_KEY" },
    { scope: "PROJECT", role: "" },
    { scope: "ORGANIZATION", role: "invalid" },
  ] as const)(
    "rejects the role '$role' on a $scope key without creating it",
    async ({ scope, role }) => {
      const { orgId, projectId } = await createOrg();
      const user = await createUser();
      const resource =
        scope === "PROJECT"
          ? ({ scope, orgId, projectId } as const)
          : ({ scope, orgId } as const);

      await expect(
        callerFor(user.id, {
          ...ownerOf(orgId, projectId),
          plan: "cloud:team",
        }).apiKeys.create({
          ...resource,
          role: role as never,
          name: "rejected",
          expiresAt: null,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(
        await prisma.apiKey.count({ where: { createdByUserId: user.id } }),
      ).toBe(0);
    },
  );
});

/** callerFor is a tRPC caller signed in as the user with a role on one organization */
function callerFor(userId: string, organization: TestOrganization) {
  const session = createSession({
    user: { id: userId },
    organizations: [organization],
  });
  return appRouter.createCaller({
    ...createInnerTRPCContext({ session, headers: {} }),
    prisma,
  });
}

/** ownerOf is an owner's membership of the organization and its project */
function ownerOf(orgId: string, projectId: string): TestOrganization {
  return {
    id: orgId,
    role: "OWNER",
    projects: [{ id: projectId, role: "OWNER" }],
  };
}

/** memberContext is a signed-in user's context with a role on one organization */
function memberContext(
  userId: string,
  organization: TestOrganization,
): ServerContext {
  const session = createSession({
    user: { id: userId },
    organizations: [organization],
  });
  return withAuthorizationContext({ prisma }, session);
}

/** createOrg creates an organization with one project */
async function createOrg() {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  return { orgId, projectId };
}

async function createUser() {
  return prisma.user.create({
    data: { id: uuidv4(), email: `create-api-key-${uuidv4()}@test.com` },
  });
}

async function storedKey(id: string) {
  return prisma.apiKey.findUniqueOrThrow({
    where: { id },
    include: { roleAssignments: true },
  });
}
