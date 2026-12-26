import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { type Plan, Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  createOrgMembership,
  createProjectMembership,
} from "@langfuse/shared/memberships";
import { v4 as uuidv4 } from "uuid";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ emit: vi.fn() }));

// The emit itself is fire-and-forget inside the helper; what this file pins is
// which lifecycle mutations call it, and with which org on each side.
vi.mock("@/src/ee/features/billing/server/chb/chbProjectEvents", () => ({
  emitChbProjectEvent: mocks.emit,
}));

import { createApiKey } from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { getRoleAssignmentsForPrincipal } from "@langfuse/shared/rbac/server";
import { projectsRouter } from "@/src/features/projects/server/projectsRouter";
import {
  createInnerTRPCContext,
  createTRPCRouter,
} from "@/src/server/api/trpc";

const testRouter = createTRPCRouter({ projects: projectsRouter });

async function createOrg(label: string) {
  const orgId = uuidv4();
  await prisma.organization.create({
    data: { id: orgId, name: `${label} ${orgId.slice(0, 8)}` },
  });
  return orgId;
}

async function createProject(orgId: string) {
  const projectId = uuidv4();
  await prisma.project.create({
    data: {
      id: projectId,
      name: `CHB Project ${projectId.slice(0, 8)}`,
      orgId,
    },
  });
  return projectId;
}

async function createUserInOrgs(orgIds: string[]) {
  const userId = uuidv4();
  const user = await prisma.user.create({
    data: {
      id: userId,
      email: `chb-events-${userId.slice(0, 8)}@test.com`,
      name: "Test User",
    },
  });
  for (const orgId of orgIds) {
    await createOrgMembership(prisma, {
      userId: user.id,
      orgId,
      role: Role.OWNER,
    });
  }
  return user;
}

function makeCaller({
  userId,
  orgIds,
  projectId,
  plan = "cloud:pro",
}: {
  userId: string;
  orgIds: string[];
  projectId?: string;
  plan?: Plan;
}) {
  const session = createSession({
    user: {
      id: userId,
      name: "Test User",
      email: "chb-events@test.com",
    },
    organizations: orgIds.map((orgId) => ({
      id: orgId,
      role: Role.OWNER,
      plan,
      aiTelemetryEnabled: true,
      projects: projectId ? [{ id: projectId, retentionDays: 0 }] : [],
    })),
  });
  const ctx = createInnerTRPCContext({ session, headers: {} });
  return testRouter.createCaller({ ...ctx, prisma });
}

describe("projectsRouter CHB project lifecycle events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits a delete for the source org and a create for the destination on transfer", async () => {
    const sourceOrgId = await createOrg("CHB Source Org");
    const targetOrgId = await createOrg("CHB Target Org");
    const projectId = await createProject(sourceOrgId);
    const user = await createUserInOrgs([sourceOrgId, targetOrgId]);

    const caller = makeCaller({
      userId: user.id,
      orgIds: [sourceOrgId, targetOrgId],
      projectId,
    });

    await caller.projects.transfer({ projectId, targetOrgId });

    // CHB's registry is keyed by (organizationId, projectId): without both
    // sides the source org keeps being metered for a project it no longer owns.
    expect(mocks.emit).toHaveBeenCalledWith({
      type: "LANGFUSE_PROJECT_DELETED",
      orgId: sourceOrgId,
      projectId,
    });
    expect(mocks.emit).toHaveBeenCalledWith({
      type: "LANGFUSE_PROJECT_CREATED",
      orgId: targetOrgId,
      projectId,
    });
    expect(mocks.emit).toHaveBeenCalledTimes(2);

    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });
    expect(project?.orgId).toBe(targetOrgId);
  });

  it.each([true, false])(
    "clears the source gateway only when transferring its ingestion project (selected: %s)",
    async (selected) => {
      const sourceOrgId = await createOrg("Source");
      const targetOrgId = await createOrg("Target");
      const projectId = await createProject(sourceOrgId);
      const ingestionProjectId = selected
        ? projectId
        : await createProject(sourceOrgId);
      const user = await createUserInOrgs([sourceOrgId, targetOrgId]);
      await prisma.gatewayConfig.create({
        data: {
          organizationId: sourceOrgId,
          defaultIngestionProjectId: ingestionProjectId,
          ingestionMode: "USAGE",
        },
      });
      const caller = makeCaller({
        userId: user.id,
        orgIds: [sourceOrgId, targetOrgId],
        projectId,
      });

      await caller.projects.transfer({ projectId, targetOrgId });

      await expect(
        prisma.gatewayConfig.findUnique({
          where: { organizationId: sourceOrgId },
        }),
      ).resolves.toMatchObject({
        defaultIngestionProjectId: selected ? null : ingestionProjectId,
      });
    },
  );

  it("emits a create on project creation", async () => {
    const orgId = await createOrg("CHB Create Org");
    const user = await createUserInOrgs([orgId]);
    const caller = makeCaller({ userId: user.id, orgIds: [orgId] });

    const project = await caller.projects.create({
      name: "New CHB Project",
      orgId,
    });

    expect(mocks.emit).toHaveBeenCalledWith({
      type: "LANGFUSE_PROJECT_CREATED",
      orgId,
      projectId: project.id,
    });
  });

  it("emits a delete when the project is soft-deleted", async () => {
    const orgId = await createOrg("CHB Delete Org");
    const projectId = await createProject(orgId);
    const user = await createUserInOrgs([orgId]);
    const caller = makeCaller({ userId: user.id, orgIds: [orgId], projectId });

    await caller.projects.delete({ projectId });

    expect(mocks.emit).toHaveBeenCalledWith({
      type: "LANGFUSE_PROJECT_DELETED",
      orgId,
      projectId,
    });
  });
});

describe("projectsRouter system role assignments", () => {
  it("preserves user permissions while deleting project keys on soft deletion", async () => {
    const orgId = await createOrg("Assignment Delete Org");
    const projectId = await createProject(orgId);
    const user = await createUserInOrgs([orgId]);
    const caller = makeCaller({ userId: user.id, orgIds: [orgId], projectId });

    const key = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(user.id),
    });

    await expect(
      prisma.roleAssignment.count({
        where: { apiKeyId: key.id },
      }),
    ).resolves.toBe(1);

    const { id: orgMembershipId } =
      await prisma.organizationMembership.findUniqueOrThrow({
        where: { orgId_userId: { orgId, userId: user.id } },
      });
    await createProjectMembership(prisma, {
      orgId,
      orgMembershipId,
      projectId,
      userId: user.id,
      role: Role.VIEWER,
    });
    const assignment = await prisma.roleAssignment.findFirstOrThrow({
      where: { userId: user.id, ownerId: ProjectId(projectId) },
    });

    await caller.projects.delete({ projectId });

    await expect(
      prisma.roleAssignment.count({
        where: { apiKeyId: key.id },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.roleAssignment.findUnique({ where: { id: assignment.id } }),
    ).resolves.toEqual(assignment);
    await expect(
      prisma.project.findUnique({ where: { id: projectId } }),
    ).resolves.toMatchObject({ deletedAt: expect.any(Date) });

    await prisma.project.update({
      where: { id: projectId },
      data: { deletedAt: null },
    });
    await expect(
      getRoleAssignmentsForPrincipal(prisma, UserId(user.id)),
    ).resolves.toContainEqual(
      expect.objectContaining({
        id: assignment.id,
        projectId: projectId,
        systemRole: "VIEWER",
      }),
    );
  });

  it("re-tags a project key's assignment orgId on transfer", async () => {
    const sourceOrgId = await createOrg("Assignment Source Org");
    const targetOrgId = await createOrg("Assignment Target Org");
    const projectId = await createProject(sourceOrgId);
    const user = await createUserInOrgs([sourceOrgId, targetOrgId]);
    const caller = makeCaller({
      userId: user.id,
      orgIds: [sourceOrgId, targetOrgId],
      projectId,
    });

    const key = await createApiKey(prisma, {
      tenant: OrganizationId(sourceOrgId),
      scope: ProjectId(projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(user.id),
    });

    const before = await prisma.roleAssignment.findFirstOrThrow({
      where: { apiKeyId: key.id },
    });
    expect(before.orgId).toBe(sourceOrgId);

    await caller.projects.transfer({ projectId, targetOrgId });

    const after = await prisma.roleAssignment.findFirstOrThrow({
      where: { apiKeyId: key.id },
    });
    expect(after.orgId).toBe(targetOrgId);
    expect(after.projectId).toBe(projectId);
  });
});
