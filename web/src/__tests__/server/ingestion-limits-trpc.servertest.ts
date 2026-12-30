import { v4 } from "uuid";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { Authenticator } from "@/src/features/apiKey/authenticator";
import { AuthenticatorCache } from "@/src/features/apiKey/authenticatorCache";
import { parseAuthorizationHeader } from "@/src/features/apiKey/helpers/parseAuthorizationHeader";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { prisma } from "@langfuse/shared/src/db";
import {
  createOrgProjectAndApiKey,
  incrementIngestionLimits,
} from "@langfuse/shared/src/server";

const orgIds: string[] = [];

describe("ingestion limits trpc", () => {
  const originalAllowlist =
    sharedEnv.LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST;

  beforeAll(() => {
    Object.assign(sharedEnv, {
      LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST: orgIds,
    });
  });

  afterAll(async () => {
    Object.assign(sharedEnv, {
      LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST: originalAllowlist,
    });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  });

  it("rejects every route for an organization outside the allowlist", async () => {
    const [orgId, projectId, limitId] = [v4(), v4(), v4()];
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
    const limit = { interval: "DAILY" as const, limitValue: 100 };

    await expect(caller.isEnabled({ orgId })).resolves.toBe(false);
    const results = await Promise.allSettled([
      caller.listByOrg({ orgId }),
      caller.upsertOrgLimit({ orgId, ...limit }),
      caller.deleteOrgLimit({ orgId, limitId }),
      caller.listByProject({ projectId }),
      caller.blockingLimit({ projectId }),
      caller.upsertProjectLimit({ projectId, ...limit }),
      caller.deleteProjectLimit({ projectId, limitId }),
    ]);
    for (const result of results) {
      expect(result).toMatchObject({
        status: "rejected",
        reason: {
          code: "FORBIDDEN",
          message: "Ingestion limits are not enabled for this organization.",
        },
      });
    }
  });

  it("only changes an organization-set project limit through the organization routes", async () => {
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

    await expect(caller.isEnabled({ orgId })).resolves.toBe(true);
    const { id: limitId } = await caller.upsertOrgLimit({
      orgId,
      ...limit,
      limitValue: 100,
    });

    await expect(
      caller.upsertProjectLimit({ ...limit, limitValue: 50 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.deleteProjectLimit({ projectId, limitId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.upsertOrgLimit({ orgId, ...limit, limitValue: 200 }),
    ).resolves.toMatchObject({ limitValue: 200, enforcedByOrg: true });
  });

  it("rejects organization changes to a limit the project set itself", async () => {
    const [orgId, projectId] = [v4(), v4()];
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
    const { id: limitId } = await caller.upsertProjectLimit({
      ...limit,
      limitValue: 100,
    });

    for (const limitValue of [50, 200]) {
      await expect(
        caller.upsertOrgLimit({ orgId, ...limit, limitValue }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    }
    await expect(
      caller.deleteOrgLimit({ orgId, limitId }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      prisma.ingestionLimit.findMany({ where: { projectId } }),
    ).resolves.toEqual([
      expect.objectContaining({ limitValue: 100n, enforcedByOrg: false }),
    ]);
  });

  it("reports the blocking limit to every project the limit covers", async () => {
    const [orgId, projectId, otherProjectId] = [v4(), v4(), v4()];
    orgIds.push(orgId);
    await prisma.organization.create({
      data: {
        id: orgId,
        name: orgId,
        projects: {
          create: [
            { id: projectId, name: "project" },
            { id: otherProjectId, name: "other" },
          ],
        },
      },
    });
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({
        session: createSession({
          organizations: [
            {
              id: orgId,
              role: "MEMBER",
              projects: [
                { id: projectId, role: "OWNER", name: "project" },
                { id: otherProjectId, role: "MEMBER", name: "other" },
              ],
            },
          ],
        }),
        headers: {},
      }),
      prisma,
    }).ingestionLimits;
    const createLimit = async (limitProjectId: string | null) => {
      const { limitValue, ...row } = await prisma.ingestionLimit.create({
        data: {
          orgId,
          projectId: limitProjectId,
          interval: "DAILY",
          limitValue: 5n,
          enforcedByOrg: false,
        },
      });
      return { ...row, limitValue: Number(limitValue) };
    };
    const fill = (limit: Awaited<ReturnType<typeof createLimit>>) =>
      incrementIngestionLimits([limit], { projectId, units: 5, traceIds: [] });

    const projectLimit = await createLimit(projectId);
    await expect(caller.blockingLimit({ projectId })).resolves.toBeNull();
    await fill(projectLimit);
    await expect(caller.blockingLimit({ projectId })).resolves.toMatchObject({
      scope: "project",
      canManage: true,
    });
    await expect(
      caller.blockingLimit({ projectId: otherProjectId }),
    ).resolves.toBeNull();

    await fill(await createLimit(null));
    await expect(
      caller.blockingLimit({ projectId: otherProjectId }),
    ).resolves.toMatchObject({ scope: "organization", canManage: false });
  });

  it("does not let a request that read the old limits cache them again", async () => {
    const { orgId, projectId, auth } = await createOrgProjectAndApiKey();
    orgIds.push(orgId);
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
    const authenticate = () =>
      new Authenticator().authenticate({ headers: { authorization: auth } });

    const beforeChange = await authenticate();
    const { id } = await caller.upsertProjectLimit({
      projectId,
      interval: "DAILY",
      limitValue: 100,
    });
    await new AuthenticatorCache().set(
      parseAuthorizationHeader(auth),
      beforeChange,
    );

    await expect(authenticate()).resolves.toMatchObject({
      context: {
        principal: { organizations: [{ ingestionLimits: [{ id }] }] },
      },
    });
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
