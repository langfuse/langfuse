import { v4 as uuidv4 } from "uuid";

import { prisma } from "@langfuse/shared/src/db";
import {
  ForbiddenError,
  LangfuseNotFoundError,
  type Role,
} from "@langfuse/shared";
import {
  createApiKey,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

import {
  createSession,
  type TestOrganization,
} from "@/src/__tests__/fixtures/session-factory";
import { deleteApiKey } from "@/src/features/apiKey/apiKeyService";
import { type ServiceContext } from "@/src/features/context/service";
import { withAuthorizationContext } from "@/src/features/context/withAuthorizationContext";

describe("deleteApiKey", () => {
  it("lets a member delete their own gateway key, but not another member's", async () => {
    const { orgId } = await createOrg();
    const [owner, other] = await Promise.all([createUser(), createUser()]);
    const own = await createGatewayKey(orgId, owner.id);
    const others = await createGatewayKey(orgId, other.id);
    const ctx = memberContext(owner.id, { id: orgId, role: "MEMBER" });

    await expect(
      deleteApiKey({ ctx, input: { id: others } }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      deleteApiKey({ ctx, input: { id: own } }),
    ).resolves.toMatchObject({ id: own });
    expect(await keyExists(own)).toBe(false);
    expect(await keyExists(others)).toBe(true);
  });

  it("hides a gateway key in another organization", async () => {
    const [{ orgId }, { orgId: otherOrgId }] = await Promise.all([
      createOrg(),
      createOrg(),
    ]);
    const user = await createUser();
    const key = await createGatewayKey(otherOrgId, user.id);
    const ctx = memberContext(user.id, { id: orgId, role: "OWNER" });

    await expect(
      deleteApiKey({ ctx, input: { id: key } }),
    ).rejects.toBeInstanceOf(LangfuseNotFoundError);
    expect(await keyExists(key)).toBe(true);
  });

  it("requires organization:CRUD_apiKeys for an organization key", async () => {
    const { orgId } = await createOrg();
    const user = await createUser();
    const key = await createOrgKey(orgId);

    await expect(
      deleteApiKey({
        ctx: memberContext(user.id, { id: orgId, role: "ADMIN" }),
        input: { id: key },
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      deleteApiKey({
        ctx: memberContext(user.id, { id: orgId, role: "OWNER" }),
        input: { id: key },
      }),
    ).resolves.toMatchObject({ id: key });
  });

  it("requires apiKeys:CUD on the key's own project for a project key", async () => {
    const { orgId, projectId } = await createOrg();
    const user = await createUser();
    const key = await createProjectKey(orgId, projectId);
    const asProjectRole = (role: Role) =>
      memberContext(user.id, {
        id: orgId,
        role: "NONE",
        projects: [{ id: projectId, role }],
      });

    await expect(
      deleteApiKey({ ctx: asProjectRole("MEMBER"), input: { id: key } }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      deleteApiKey({ ctx: asProjectRole("ADMIN"), input: { id: key } }),
    ).resolves.toMatchObject({ id: key });
  });

  it("hides a key that does not belong to the named project or organization", async () => {
    const { orgId, projectId } = await createOrg();
    const otherProject = await prisma.project.create({
      data: { id: uuidv4(), name: "other", orgId },
    });
    const user = await createUser();
    const key = await createProjectKey(orgId, projectId);
    const ctx = memberContext(user.id, {
      id: orgId,
      role: "OWNER",
      projects: [
        { id: projectId, role: "OWNER" },
        { id: otherProject.id, role: "OWNER" },
      ],
    });

    await expect(
      deleteApiKey({
        ctx,
        input: { id: key, owner: { projectId: otherProject.id } },
      }),
    ).rejects.toBeInstanceOf(LangfuseNotFoundError);
    await expect(
      deleteApiKey({ ctx, input: { id: key, owner: { orgId } } }),
    ).rejects.toBeInstanceOf(LangfuseNotFoundError);
    expect(await keyExists(key)).toBe(true);
  });
});

/** memberContext is a signed-in user's context with a role on one organization */
function memberContext(
  userId: string,
  organization: TestOrganization,
): ServiceContext {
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
    data: { id: uuidv4(), email: `delete-api-key-${uuidv4()}@test.com` },
  });
}

/** createGatewayKey creates a gateway key bound to a user */
async function createGatewayKey(orgId: string, userId: string) {
  const { id } = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope: UserId(userId),
    role: SystemRoleId("AI_GATEWAY"),
    createdBy: UserId(userId),
  });
  await prisma.gatewayApiKeyAssociation.create({ data: { apiKeyId: id } });
  return id;
}

async function createOrgKey(orgId: string) {
  const { id } = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope: OrganizationId(orgId),
    role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
    createdBy: "system",
  });
  return id;
}

async function createProjectKey(orgId: string, projectId: string) {
  const { id } = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope: ProjectId(projectId),
    role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
    createdBy: "system",
  });
  return id;
}

async function keyExists(id: string) {
  return (await prisma.apiKey.count({ where: { id } })) > 0;
}
