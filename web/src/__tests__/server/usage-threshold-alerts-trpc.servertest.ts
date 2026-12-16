import type { Session } from "next-auth";
import { v4 } from "uuid";

import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { type Plan } from "@langfuse/shared";
import { prisma, Role } from "@langfuse/shared/src/db";

const orgIds: string[] = [];

describe("usage threshold alerts trpc", () => {
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  });

  it("supports org-level and project-scoped alert CRUD on entitled plans (Cloud paid and self-hosted)", async () => {
    const { orgId, projectId, caller } = await prepare("oss");

    const orgAlert = await caller.usageThresholdAlerts.createForOrg({
      orgId,
      title: "Monthly org cap",
      threshold: 500_000,
      period: "BILLING_MONTH",
    });
    expect(orgAlert.projectId).toBeNull();
    expect(orgAlert.threshold).toBe(500_000);
    expect(orgAlert.period).toBe("BILLING_MONTH");

    const projAlert = await caller.usageThresholdAlerts.createForOrg({
      orgId,
      projectId,
      title: "Daily project cap",
      threshold: 25_000,
      period: "DAY",
    });
    expect(projAlert.projectId).toBe(projectId);
    expect(projAlert.projectName).toBe("Main Project");

    const listed = await caller.usageThresholdAlerts.listByOrg({ orgId });
    expect(listed).toHaveLength(2);

    const updated = await caller.usageThresholdAlerts.updateForOrg({
      orgId,
      id: orgAlert.id,
      threshold: 750_000,
    });
    expect(updated.threshold).toBe(750_000);

    await caller.usageThresholdAlerts.deleteForOrg({
      orgId,
      id: orgAlert.id,
    });
    expect(await prisma.usageThresholdAlert.count({ where: { orgId } })).toBe(
      1,
    );
  });

  it("supports project-level CRUD and enforces project RBAC", async () => {
    const { projectId, callerWithRole } = await prepare("cloud:enterprise");
    const memberCaller = callerWithRole(Role.MEMBER);
    const viewerCaller = callerWithRole(Role.VIEWER);

    const created = await memberCaller.usageThresholdAlerts.createForProject({
      projectId,
      title: "Project monthly warning",
      threshold: 100_000,
      period: "BILLING_MONTH",
    });
    expect(created.projectId).toBe(projectId);

    // Viewer can read (alerts:read) but cannot mutate (alerts:CUD)
    const listed = await viewerCaller.usageThresholdAlerts.listByProject({
      projectId,
    });
    expect(listed).toHaveLength(1);

    await expect(
      viewerCaller.usageThresholdAlerts.createForProject({
        projectId,
        title: "Forbidden",
        threshold: 100,
        period: "DAY",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      viewerCaller.usageThresholdAlerts.deleteForProject({
        projectId,
        id: created.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("enforces entitlement on create/update while allowing delete on downgraded cloud:hobby orgs", async () => {
    const { orgId, projectId, caller } = await prepare("cloud:hobby");
    const existing = await prisma.usageThresholdAlert.create({
      data: {
        orgId,
        projectId: null,
        title: "Legacy alert",
        threshold: BigInt(1000),
        period: "BILLING_MONTH",
      },
    });

    await expect(
      caller.usageThresholdAlerts.createForOrg({
        orgId,
        title: "Blocked",
        threshold: 500,
        period: "DAY",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      caller.usageThresholdAlerts.createForProject({
        projectId,
        title: "Blocked",
        threshold: 500,
        period: "DAY",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Downgraded org can still list and delete
    await expect(
      caller.usageThresholdAlerts.listByOrg({ orgId }),
    ).resolves.toHaveLength(1);
    await caller.usageThresholdAlerts.deleteForOrg({ orgId, id: existing.id });
    expect(await prisma.usageThresholdAlert.count({ where: { orgId } })).toBe(
      0,
    );
  });

  it("rejects org mutations for non-admin members and cross-org project references", async () => {
    const own = await prepare("cloud:core");
    const other = await prepare("cloud:core");

    const memberCaller = own.callerWithRole(Role.MEMBER);
    await expect(
      memberCaller.usageThresholdAlerts.listByOrg({ orgId: own.orgId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      memberCaller.usageThresholdAlerts.createForOrg({
        orgId: own.orgId,
        title: "Forbidden",
        threshold: 100,
        period: "DAY",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      own.caller.usageThresholdAlerts.createForOrg({
        orgId: own.orgId,
        projectId: other.projectId,
        title: "Cross-org",
        threshold: 100,
        period: "DAY",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

async function prepare(plan: Plan) {
  const org = await prisma.organization.create({
    data: { id: v4(), name: "Usage threshold test org" },
  });
  orgIds.push(org.id);

  const project = await prisma.project.create({
    data: { id: v4(), name: "Main Project", orgId: org.id },
  });

  const callerWithRole = (role: Role) => {
    const session: Session = createSession({
      user: { featureFlags: testFeatureFlags({ templateFlag: false }) },
      organizations: [
        {
          id: org.id,
          role,
          name: org.name,
          plan,
          aiTelemetryEnabled: true,
          projects: [
            {
              id: project.id,
              role,
              name: project.name,
              deletedAt: null,
            },
          ],
        },
      ],
      environment: { selfHostedInstancePlan: plan },
    });

    const ctx = createInnerTRPCContext({ session, headers: {} });
    return appRouter.createCaller({ ...ctx, prisma });
  };

  return {
    orgId: org.id,
    projectId: project.id,
    caller: callerWithRole(Role.OWNER),
    callerWithRole,
  };
}
