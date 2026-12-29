import { v4 } from "uuid";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { prisma } from "@langfuse/shared/src/db";

const orgIds: string[] = [];

describe("ingestion limits trpc", () => {
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  });

  it("only raises or removes an organization-set project limit through the organization routes", async () => {
    const orgId = v4();
    const projectId = v4();
    orgIds.push(orgId);
    await prisma.organization.create({
      data: {
        id: orgId,
        name: orgId,
        projects: { create: { id: projectId, name: "project" } },
      },
    });
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({
        session: createSession({
          organizations: [
            {
              id: orgId,
              role: "OWNER",
              projects: [{ id: projectId, role: "OWNER", name: "project" }],
            },
          ],
        }),
        headers: {},
      }),
      prisma,
    }).ingestionLimits;
    const limit = { projectId, interval: "DAILY" as const };

    const { id: limitId } = await caller.upsertOrgLimit({
      orgId,
      ...limit,
      limitValue: 100,
    });

    await expect(
      caller.upsertProjectLimit({ ...limit, limitValue: 101 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.deleteProjectLimit({ projectId, limitId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.upsertProjectLimit({ ...limit, limitValue: 50 }),
    ).resolves.toMatchObject({ limitValue: 50, enforcedByOrg: true });
    await expect(
      caller.upsertOrgLimit({ orgId, ...limit, limitValue: 200 }),
    ).resolves.toMatchObject({ limitValue: 200, enforcedByOrg: true });
  });

  it("moves project-set limits and drops organization-set limits on transfer", async () => {
    const [sourceOrgId, targetOrgId, projectId] = [v4(), v4(), v4()];
    orgIds.push(sourceOrgId, targetOrgId);
    await prisma.organization.createMany({
      data: [sourceOrgId, targetOrgId].map((id) => ({ id, name: id })),
    });
    await prisma.project.create({
      data: { id: projectId, name: "project", orgId: sourceOrgId },
    });
    await prisma.ingestionLimit.createMany({
      data: [
        { interval: "DAILY" as const, enforcedByOrg: false },
        { interval: "MONTHLY" as const, enforcedByOrg: true },
      ].map((limit) => ({
        ...limit,
        orgId: sourceOrgId,
        projectId,
        metric: "BILLABLE_UNITS" as const,
        limitValue: 10n,
      })),
    });
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({
        session: createSession({
          organizations: [
            {
              id: sourceOrgId,
              role: "OWNER",
              projects: [{ id: projectId, role: "OWNER", name: "project" }],
            },
            { id: targetOrgId, role: "OWNER", projects: [] },
          ],
        }),
        headers: {},
      }),
      prisma,
    });

    await caller.projects.transfer({ projectId, targetOrgId });

    const limits = await prisma.ingestionLimit.findMany({
      where: { projectId },
    });
    expect(limits).toEqual([
      expect.objectContaining({ orgId: targetOrgId, interval: "DAILY" }),
    ]);
  });
});
