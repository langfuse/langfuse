import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import type * as SharedServer from "@langfuse/shared/src/server";
import { createOrgMembership } from "@langfuse/shared/memberships";
import {
  GroupId,
  OrganizationId,
  ProjectId,
  SystemRoleId,
} from "@langfuse/shared/rbac";
import { assignRole } from "@langfuse/shared/rbac/server";
import { GroupSource, Role, prisma } from "@langfuse/shared/src/db";

const { sendFeatureEnablementRequestEmail } = vi.hoisted(() => ({
  sendFeatureEnablementRequestEmail:
    vi.fn<(typeof SharedServer)["sendFeatureEnablementRequestEmail"]>(),
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedServer>();
  return {
    ...actual,
    sendFeatureEnablementRequestEmail,
  };
});

import { redis } from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { REQUEST_DEBOUNCE_SECONDS } from "@/src/features/feature-enablement-requests/features";
import { featureEnablementRequestsRouter } from "@/src/features/feature-enablement-requests/server/router";
import {
  createInnerTRPCContext,
  createTRPCRouter,
} from "@/src/server/api/trpc";

const testRouter = createTRPCRouter({
  featureEnablementRequests: featureEnablementRequestsRouter,
});

function callerFor(params: {
  orgId: string;
  orgName: string;
  userId: string;
  userName: string;
  userEmail: string;
  orgRole: Role;
  projects?: Array<{ id: string; role: Role }>;
}) {
  const session = createSession({
    user: {
      id: params.userId,
      name: params.userName,
      email: params.userEmail,
    },
    organizations: [
      {
        id: params.orgId,
        name: params.orgName,
        role: params.orgRole,
        projects: params.projects ?? [],
      },
    ],
  });
  return testRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
}

async function expectTrpcStatus(
  promise: Promise<unknown>,
  expectedStatus: number,
) {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(TRPCError);
  expect(getHTTPStatusCodeFromError(caught as TRPCError)).toBe(expectedStatus);
}

describe("featureEnablementRequests.requestFromAdmins", () => {
  const orgId = `org-fer-${randomUUID()}`;
  const projectId = `proj-fer-${randomUUID()}`;
  const orgName = "Acme Gateway Test";
  const createdUserIds: string[] = [];
  const originalAllowlist = [
    ...env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST,
  ];
  const originalDeployed = env.LANGFUSE_AI_GATEWAY_DEPLOYED;
  const debounceKeys = [
    `feature-enablement-request:aiGateway:${orgId}`,
    `feature-enablement-request:halo:${orgId}`,
  ];

  let ownerEmail: string;
  let adminEmail: string;
  let groupAdminEmail: string;
  let memberUser: { id: string; email: string; name: string };
  let adminUser: { id: string; email: string; name: string };
  let projectOnlyAdminUser: { id: string; email: string; name: string };

  async function seedUser(prefix: string, orgRole: Role) {
    const id = `user-fer-${prefix}-${randomUUID()}`;
    const email = `${prefix}-${randomUUID()}@example.com`;
    const name = `${prefix} User`;
    await prisma.user.create({ data: { id, email, name } });
    createdUserIds.push(id);
    const membership = await createOrgMembership(prisma, {
      orgId,
      userId: id,
      role: orgRole,
    });
    return { id, email, name, membershipId: membership.id };
  }

  beforeAll(async () => {
    env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.push(orgId);
    Object.assign(env, { LANGFUSE_AI_GATEWAY_DEPLOYED: "true" });

    await prisma.organization.create({
      data: { id: orgId, name: orgName },
    });
    await prisma.project.create({
      data: { id: projectId, orgId, name: "Gateway Ingestion Project" },
    });

    const owner = await seedUser("owner", Role.OWNER);
    ownerEmail = owner.email;

    const admin = await seedUser("admin", Role.ADMIN);
    adminEmail = admin.email;
    adminUser = admin;

    const groupAdmin = await seedUser("group-admin", Role.MEMBER);
    groupAdminEmail = groupAdmin.email;

    const expiredGroupAdmin = await seedUser(
      "expired-group-admin",
      Role.MEMBER,
    );
    const projectGroupAdmin = await seedUser(
      "project-group-admin",
      Role.MEMBER,
    );

    const activeOrgGroup = await prisma.group.create({
      data: { orgId, displayName: "Org Admins", source: GroupSource.MANUAL },
    });
    await prisma.groupMembership.create({
      data: {
        groupId: activeOrgGroup.id,
        orgMembershipId: groupAdmin.membershipId,
      },
    });
    await assignRole(prisma, {
      tenantId: OrganizationId(orgId),
      ownerId: OrganizationId(orgId),
      principalId: GroupId(activeOrgGroup.id),
      roleId: SystemRoleId("ADMIN"),
      tags: [],
    });

    const expiredOrgGroup = await prisma.group.create({
      data: {
        orgId,
        displayName: "Expired Admins",
        source: GroupSource.MANUAL,
      },
    });
    await prisma.groupMembership.create({
      data: {
        groupId: expiredOrgGroup.id,
        orgMembershipId: expiredGroupAdmin.membershipId,
      },
    });
    await assignRole(prisma, {
      tenantId: OrganizationId(orgId),
      ownerId: OrganizationId(orgId),
      principalId: GroupId(expiredOrgGroup.id),
      roleId: SystemRoleId("ADMIN"),
      tags: [],
      expiresAt: new Date(Date.now() - 60_000),
    });

    const projectOnlyGroup = await prisma.group.create({
      data: {
        orgId,
        displayName: "Project Admins",
        source: GroupSource.MANUAL,
      },
    });
    await prisma.groupMembership.create({
      data: {
        groupId: projectOnlyGroup.id,
        orgMembershipId: projectGroupAdmin.membershipId,
      },
    });
    await assignRole(prisma, {
      tenantId: OrganizationId(orgId),
      ownerId: ProjectId(projectId),
      principalId: GroupId(projectOnlyGroup.id),
      roleId: SystemRoleId("ADMIN"),
      tags: [],
    });

    memberUser = await seedUser("member", Role.MEMBER);
    projectOnlyAdminUser = await seedUser("proj-admin", Role.NONE);
  });

  async function clearDebounceKeys() {
    const client = redis;
    if (!client) return;
    await Promise.all(debounceKeys.map((key) => client.del(key)));
  }

  beforeEach(async () => {
    sendFeatureEnablementRequestEmail.mockReset();
    sendFeatureEnablementRequestEmail.mockResolvedValue(true);
    await clearDebounceKeys();
    await prisma.gatewayConfig.deleteMany({ where: { organizationId: orgId } });
  });

  afterAll(async () => {
    env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.splice(
      0,
      env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.length,
      ...originalAllowlist,
    );
    Object.assign(env, { LANGFUSE_AI_GATEWAY_DEPLOYED: originalDeployed });
    await clearDebounceKeys();
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  it("emails org owners and admins (direct and active org-group) and rate-limits AI Gateway setup requests once per day", async () => {
    const memberCaller = callerFor({
      orgId,
      orgName,
      userId: memberUser.id,
      userName: memberUser.name,
      userEmail: memberUser.email,
      orgRole: Role.MEMBER,
    });

    const first =
      await memberCaller.featureEnablementRequests.requestFromAdmins({
        orgId,
        feature: "aiGateway",
      });

    expect(first).toEqual({ status: "sent" });
    expect(sendFeatureEnablementRequestEmail).toHaveBeenCalledTimes(1);
    const emailArgs = sendFeatureEnablementRequestEmail.mock.calls[0]?.[0];
    expect(emailArgs?.to).toHaveLength(3);
    expect(emailArgs?.to).toEqual(
      expect.arrayContaining([ownerEmail, adminEmail, groupAdminEmail]),
    );
    expect(emailArgs).toEqual(
      expect.objectContaining({
        requesterName: memberUser.name,
        requesterEmail: memberUser.email,
        featureName: "AI Gateway",
        actionVerb: "set up",
        actionLabel: "Set up AI Gateway",
        orgName,
        settingsPath: `/organization/${orgId}/ai-gateway`,
      }),
    );

    if (redis) {
      const ttl = await redis.ttl(
        `feature-enablement-request:aiGateway:${orgId}`,
      );
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(REQUEST_DEBOUNCE_SECONDS);

      const second =
        await memberCaller.featureEnablementRequests.requestFromAdmins({
          orgId,
          feature: "aiGateway",
        });
      expect(second).toEqual({ status: "already_requested" });
      expect(sendFeatureEnablementRequestEmail).toHaveBeenCalledTimes(1);
    }
  });

  it("clears the Redis debounce key when email delivery fails so a retry can succeed", async () => {
    sendFeatureEnablementRequestEmail.mockResolvedValueOnce(false);
    const memberCaller = callerFor({
      orgId,
      orgName,
      userId: memberUser.id,
      userName: memberUser.name,
      userEmail: memberUser.email,
      orgRole: Role.AI_GATEWAY,
    });

    const failed =
      await memberCaller.featureEnablementRequests.requestFromAdmins({
        orgId,
        feature: "aiGateway",
      });
    expect(failed).toEqual({ status: "email_unavailable" });

    sendFeatureEnablementRequestEmail.mockResolvedValueOnce(true);
    const retried =
      await memberCaller.featureEnablementRequests.requestFromAdmins({
        orgId,
        feature: "aiGateway",
      });
    expect(retried).toEqual({ status: "sent" });
  });

  it("returns 403 for org admins and for users with only project-level roles", async () => {
    const adminCaller = callerFor({
      orgId,
      orgName,
      userId: adminUser.id,
      userName: adminUser.name,
      userEmail: adminUser.email,
      orgRole: Role.ADMIN,
    });
    await expectTrpcStatus(
      adminCaller.featureEnablementRequests.requestFromAdmins({
        orgId,
        feature: "aiGateway",
      }),
      403,
    );

    const projectAdminCaller = callerFor({
      orgId,
      orgName,
      userId: projectOnlyAdminUser.id,
      userName: projectOnlyAdminUser.name,
      userEmail: projectOnlyAdminUser.email,
      orgRole: Role.NONE,
      projects: [{ id: projectId, role: Role.ADMIN }],
    });
    await expectTrpcStatus(
      projectAdminCaller.featureEnablementRequests.requestFromAdmins({
        orgId,
        feature: "aiGateway",
      }),
      403,
    );

    expect(sendFeatureEnablementRequestEmail).not.toHaveBeenCalled();
  });

  it("returns 400 when AI Gateway is already configured for the organization", async () => {
    await prisma.gatewayConfig.create({
      data: {
        organizationId: orgId,
        defaultIngestionProjectId: projectId,
        ingestionMode: "USAGE",
      },
    });

    const memberCaller = callerFor({
      orgId,
      orgName,
      userId: memberUser.id,
      userName: memberUser.name,
      userEmail: memberUser.email,
      orgRole: Role.MEMBER,
    });

    await expectTrpcStatus(
      memberCaller.featureEnablementRequests.requestFromAdmins({
        orgId,
        feature: "aiGateway",
      }),
      400,
    );

    expect(sendFeatureEnablementRequestEmail).not.toHaveBeenCalled();
    if (redis) {
      expect(
        await redis.exists(`feature-enablement-request:aiGateway:${orgId}`),
      ).toBe(0);
    }
  });

  it("keeps Halo enablement request email copy and settings path unchanged", async () => {
    const memberCaller = callerFor({
      orgId,
      orgName,
      userId: memberUser.id,
      userName: memberUser.name,
      userEmail: memberUser.email,
      orgRole: Role.MEMBER,
    });

    const result =
      await memberCaller.featureEnablementRequests.requestFromAdmins({
        orgId,
        feature: "halo",
      });

    expect(result).toEqual({ status: "sent" });
    expect(sendFeatureEnablementRequestEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        featureName: "Langfuse Halo",
        actionVerb: "enable",
        settingName: "AI features",
        actionLabel: "Open organization settings",
        settingsPath: `/organization/${orgId}/settings`,
      }),
    );
  });
});
