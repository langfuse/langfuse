import { expect, it } from "vitest";
import { type OrganizationTopicsSettings } from "@langfuse/shared/topics";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { organizationTopicsRouter } from "@/src/features/topics/server/organizationTopicsRouter";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

it("denies organization Topics settings to a project admin without organization LLM access", async () => {
  const orgId = "org-a";
  const session = createSession({
    organizations: [
      {
        id: orgId,
        role: "MEMBER",
        projects: [{ id: "project-a", role: "ADMIN" }],
      },
    ],
  });
  const caller = organizationTopicsRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
  const settings: OrganizationTopicsSettings = {
    models: null,
    maxSampling: 0.25,
    requireFilter: true,
    maxSnapshotTraces: 100,
  };

  await expect(caller.read({ orgId })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(caller.save({ orgId, settings })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});
