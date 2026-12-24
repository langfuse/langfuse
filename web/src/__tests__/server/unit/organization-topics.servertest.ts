import { expect, it } from "vitest";
import { type OrganizationTopicsSettings } from "@langfuse/shared/topics";
import {
  createSession,
  type TestOrganization,
} from "@/src/__tests__/fixtures/session-factory";
import { organizationTopicsRouter } from "@/src/features/topics/server/organizationTopicsRouter";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const settings: OrganizationTopicsSettings = {
  models: null,
  maxSamplingRate: 0.25,
};

const createCaller = (organizations: TestOrganization[]) =>
  organizationTopicsRouter.createCaller(
    createInnerTRPCContext({
      session: createSession({ organizations }),
      headers: {},
    }),
  );

it("denies organization Topics settings to a project admin without organization LLM access", async () => {
  const orgId = "org-a";
  const caller = createCaller([
    {
      id: orgId,
      role: "MEMBER",
      projects: [{ id: "project-a", role: "ADMIN" }],
    },
  ]);

  await expect(caller.read({ orgId })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(caller.save({ orgId, settings })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});

it("denies organization Topics settings to an owner of a different organization", async () => {
  const orgId = "org-foreign";
  const caller = createCaller([{ id: "org-own", role: "OWNER" }]);

  await expect(caller.read({ orgId })).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
  await expect(caller.save({ orgId, settings })).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
});

it("does not carry organization LLM access over to another organization of the same user", async () => {
  const orgId = "org-member";
  const caller = createCaller([
    { id: "org-owner", role: "OWNER" },
    { id: orgId, role: "MEMBER" },
  ]);

  await expect(caller.read({ orgId })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(caller.save({ orgId, settings })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});
