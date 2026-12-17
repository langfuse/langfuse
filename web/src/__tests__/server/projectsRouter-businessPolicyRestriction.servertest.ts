import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { BUSINESS_POLICY_RESTRICTED_MESSAGE } from "@/src/features/organizations/server/businessPolicyRestriction";
import { Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { v4 as uuidv4 } from "uuid";
import { describe, expect, it } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

describe("projectsRouter business policy restriction", () => {
  it("refuses to create a project in an existing org from a restricted country", async () => {
    const orgId = uuidv4();
    const userId = uuidv4();
    await prisma.organization.create({
      data: { id: orgId, name: `Restricted ${orgId.slice(0, 8)}` },
    });
    await prisma.user.create({
      data: {
        id: userId,
        email: `restricted-${userId.slice(0, 8)}@test.com`,
        name: "Test User",
      },
    });
    await createOrgMembership(prisma, { userId, orgId, role: Role.OWNER });
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({
        session: createSession({
          user: { id: userId, name: "Test User", email: "restricted@test.com" },
          organizations: [
            { id: orgId, role: Role.OWNER, aiTelemetryEnabled: true },
          ],
        }),
        headers: { "x-amzn-waf-business-policy-restricted": "true" },
      }),
      prisma,
    });

    await expect(
      caller.projects.create({ name: "Restricted project", orgId }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: BUSINESS_POLICY_RESTRICTED_MESSAGE,
    });
    expect(await prisma.project.count({ where: { orgId } })).toBe(0);
  });
});
