import { randomUUID } from "node:crypto";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma, Role } from "@langfuse/shared/src/db";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const organizationIds: string[] = [];
const userIds: string[] = [];

const originalEnv = {
  LANGFUSE_AI_GATEWAY_ENABLED: env.LANGFUSE_AI_GATEWAY_ENABLED,
  LANGFUSE_AI_GATEWAY_DEPLOYED: env.LANGFUSE_AI_GATEWAY_DEPLOYED,
};

const MISSING_ORG_MEMBERSHIP_ERROR = {
  code: "UNAUTHORIZED",
  message: "User is not a member of this organization",
};

const MISSING_SCOPE_ERROR = {
  code: "FORBIDDEN",
  message: "Forbidden, user does not have access to this resource or action",
};

const VIRTUAL_MODEL_NOT_FOUND_ERROR = {
  code: "NOT_FOUND",
  message: "Virtual model not found",
};

const FOREIGN_CONNECTION_ERROR = {
  code: "BAD_REQUEST",
  message:
    "One or more selected connections do not belong to this organization",
};

describe("AI Gateway virtual models", () => {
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

  it("rejects cross-organization access, missing gateway scopes, foreign virtual-model IDs, and foreign connection IDs", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });

    const orgA = await createOrganization("Virtual models org A");
    const orgB = await createOrganization("Virtual models org B");

    const [
      orgAOwner,
      orgAAdmin,
      orgAMember,
      orgAViewer,
      orgANone,
      orgBOwner,
      nonMember,
    ] = await Promise.all([
      createUser("Org A Owner"),
      createUser("Org A Admin"),
      createUser("Org A Member"),
      createUser("Org A Viewer"),
      createUser("Org A None"),
      createUser("Org B Owner"),
      createUser("Non Member"),
    ]);

    await Promise.all([
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgAOwner.id,
        role: Role.OWNER,
      }),
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgAAdmin.id,
        role: Role.ADMIN,
      }),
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
        userId: orgBOwner.id,
        role: Role.OWNER,
      }),
    ]);

    const [orgAConnection, orgBConnection] = await Promise.all([
      createOpenAiConnection(orgA, orgAOwner.id, "openai-a"),
      createOpenAiConnection(orgB, orgBOwner.id, "openai-b"),
    ]);

    const orgAOwnerCaller = createCaller({
      userId: orgAOwner.id,
      organization: { id: orgA, role: Role.OWNER },
    });
    const orgAAdminCaller = createCaller({
      userId: orgAAdmin.id,
      organization: { id: orgA, role: Role.ADMIN },
    });
    const orgAMemberCaller = createCaller({
      userId: orgAMember.id,
      organization: { id: orgA, role: Role.MEMBER },
    });
    const orgAViewerCaller = createCaller({
      userId: orgAViewer.id,
      organization: { id: orgA, role: Role.VIEWER },
    });
    const orgANoneCaller = createCaller({
      userId: orgANone.id,
      organization: { id: orgA, role: Role.NONE },
    });
    const orgBOwnerCaller = createCaller({
      userId: orgBOwner.id,
      organization: { id: orgB, role: Role.OWNER },
    });
    const nonMemberCaller = createCaller({ userId: nonMember.id });

    const orgAVirtualModel =
      await orgAOwnerCaller.aiGateway.virtualModels.create({
        orgId: orgA,
        slug: "org-a-route",
        steps: [singleTargetStep(orgAConnection.id, "gpt-5")],
      });
    const orgBVirtualModel =
      await orgBOwnerCaller.aiGateway.virtualModels.create({
        orgId: orgB,
        slug: "org-b-route",
        steps: [singleTargetStep(orgBConnection.id, "gpt-5")],
      });

    const readVirtualModels = () =>
      prisma.gatewayVirtualModel.findMany({
        where: { organizationId: { in: [orgA, orgB] } },
        orderBy: { id: "asc" },
        select: {
          id: true,
          organizationId: true,
          slug: true,
          steps: true,
        },
      });
    const countVirtualModelAuditLogs = () =>
      prisma.auditLog.count({
        where: {
          orgId: { in: [orgA, orgB] },
          resourceType: "gatewayVirtualModel",
        },
      });

    const virtualModelsBefore = await readVirtualModels();
    const auditCountBefore = await countVirtualModelAuditLogs();

    type Caller = typeof orgAOwnerCaller;
    const mutationRequests = (
      caller: Caller,
      orgId: string,
      virtualModelId: string,
      connectionId: string,
    ) => [
      () =>
        caller.aiGateway.virtualModels.create({
          orgId,
          slug: "unauthorized-route",
          steps: [singleTargetStep(connectionId, "gpt-5")],
        }),
      () =>
        caller.aiGateway.virtualModels.update({
          orgId,
          id: virtualModelId,
          slug: "unauthorized-edit",
          steps: [singleTargetStep(connectionId, "gpt-5")],
        }),
      () =>
        caller.aiGateway.virtualModels.delete({
          orgId,
          id: virtualModelId,
        }),
    ];

    // Foreign organization member and non-member targeting orgA are rejected on all procedures.
    for (const caller of [orgBOwnerCaller, nonMemberCaller]) {
      await expectAllRejected(
        [
          () => caller.aiGateway.virtualModels.list({ orgId: orgA }),
          ...mutationRequests(
            caller,
            orgA,
            orgAVirtualModel.id,
            orgAConnection.id,
          ),
        ],
        MISSING_ORG_MEMBERSHIP_ERROR,
      );
    }

    // Organization NONE role lacks gateway:read and gateway:manage.
    await expectAllRejected(
      [
        () => orgANoneCaller.aiGateway.virtualModels.list({ orgId: orgA }),
        ...mutationRequests(
          orgANoneCaller,
          orgA,
          orgAVirtualModel.id,
          orgAConnection.id,
        ),
      ],
      MISSING_SCOPE_ERROR,
    );

    // Organization MEMBER and VIEWER roles can list orgA virtual models but cannot mutate them.
    for (const caller of [orgAMemberCaller, orgAViewerCaller]) {
      const listed = await caller.aiGateway.virtualModels.list({ orgId: orgA });
      expect(listed.totalCount).toBe(1);
      expect(listed.virtualModels.map((vm) => vm.id)).toEqual([
        orgAVirtualModel.id,
      ]);

      await expectAllRejected(
        mutationRequests(caller, orgA, orgAVirtualModel.id, orgAConnection.id),
        MISSING_SCOPE_ERROR,
      );
    }

    // Foreign virtual-model ID and slug search under orgB cannot read or mutate orgA's virtual model.
    expect(
      await orgBOwnerCaller.aiGateway.virtualModels.list({
        orgId: orgB,
        searchQuery: orgAVirtualModel.slug,
      }),
    ).toEqual({ virtualModels: [], totalCount: 0 });

    await expectAllRejected(
      [
        () =>
          orgBOwnerCaller.aiGateway.virtualModels.update({
            orgId: orgB,
            id: orgAVirtualModel.id,
            slug: "cross-org-update",
            steps: [singleTargetStep(orgBConnection.id, "gpt-5")],
          }),
        () =>
          orgBOwnerCaller.aiGateway.virtualModels.delete({
            orgId: orgB,
            id: orgAVirtualModel.id,
          }),
      ],
      VIRTUAL_MODEL_NOT_FOUND_ERROR,
    );

    // Foreign organization's connectionId is rejected on create and update (sole, fallback, or weighted target).
    const foreignStepConfigs = [
      [singleTargetStep(orgAConnection.id, "gpt-5")],
      [
        singleTargetStep(orgBConnection.id, "gpt-5"),
        singleTargetStep(orgAConnection.id, "gpt-4.1"),
      ],
      [
        {
          strategy: "weighted" as const,
          targets: [
            { connectionId: orgBConnection.id, model: "gpt-5", weight: 50 },
            { connectionId: orgAConnection.id, model: "gpt-4.1", weight: 50 },
          ],
        },
      ],
    ];

    for (const steps of foreignStepConfigs) {
      await expectAllRejected(
        [
          () =>
            orgBOwnerCaller.aiGateway.virtualModels.create({
              orgId: orgB,
              slug: "foreign-connection-route",
              steps,
            }),
          () =>
            orgBOwnerCaller.aiGateway.virtualModels.update({
              orgId: orgB,
              id: orgBVirtualModel.id,
              slug: orgBVirtualModel.slug,
              steps,
            }),
        ],
        FOREIGN_CONNECTION_ERROR,
      );
    }

    // None of the rejected calls mutated persisted rows or wrote audit logs.
    expect(await readVirtualModels()).toEqual(virtualModelsBefore);
    expect(await countVirtualModelAuditLogs()).toBe(auditCountBefore);

    // Positive control: organization ADMIN role can create, update, and delete within its own org.
    const adminCreated = await orgAAdminCaller.aiGateway.virtualModels.create({
      orgId: orgA,
      slug: "org-a-admin-route",
      steps: [singleTargetStep(orgAConnection.id, "gpt-5")],
    });
    const adminUpdated = await orgAAdminCaller.aiGateway.virtualModels.update({
      orgId: orgA,
      id: adminCreated.id,
      slug: "org-a-admin-route-v2",
      steps: [singleTargetStep(orgAConnection.id, "gpt-4.1")],
    });
    expect(adminUpdated.slug).toBe("org-a-admin-route-v2");
    expect(
      await orgAAdminCaller.aiGateway.virtualModels.delete({
        orgId: orgA,
        id: adminCreated.id,
      }),
    ).toEqual({ deletedId: adminCreated.id });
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
      email: `virtual-models-${randomUUID()}@example.com`,
      name,
    },
  });
  userIds.push(user.id);
  return user;
}

function createOpenAiConnection(
  organizationId: string,
  createdById: string,
  name: string,
) {
  return prisma.gatewayAiConnection.create({
    data: {
      organizationId,
      name,
      provider: "OPENAI",
      encryptedCredential: "test-encrypted-credential",
      displaySecret: "sk-...test",
      createdById,
      status: "ENABLED",
    },
  });
}

function createCaller(params: {
  userId: string;
  organization?: { id: string; role: Role };
}) {
  const session = createSession({
    user: { id: params.userId },
    organizations: params.organization
      ? [
          {
            id: params.organization.id,
            name: "Virtual models test",
            role: params.organization.role,
          },
        ]
      : [],
  });
  return appRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
}

function singleTargetStep(connectionId: string, model: string) {
  return {
    strategy: "weighted" as const,
    targets: [{ connectionId, model, weight: 100 }],
  };
}

async function expectAllRejected(
  requests: Array<() => Promise<unknown>>,
  error: { code: string; message: string },
) {
  for (const request of requests) {
    await expect(request()).rejects.toMatchObject(error);
  }
}
