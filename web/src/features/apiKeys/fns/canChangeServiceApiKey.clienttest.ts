// @vitest-environment node

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { canChangeServiceApiKey } from "@/src/features/apiKeys/fns/canChangeServiceApiKey";

const projectAdminCtx = createSession({
  organizations: [
    {
      id: "org-1",
      role: "MEMBER",
      projects: [{ id: "project-1", role: "ADMIN" }, { id: "project-2" }],
    },
  ],
});

describe("canChangeServiceApiKey", () => {
  it("lets a project admin change only that project's keys", () => {
    const canChange = (projectId: string | null) =>
      canChangeServiceApiKey({
        ctx: projectAdminCtx,
        orgId: "org-1",
        projectId,
      });

    expect(canChange("project-1")).toBe(true);
    expect(canChange("project-2")).toBe(false);
    expect(canChange(null)).toBe(false);
  });

  it("lets an org owner change org and project keys", () => {
    const ctx = createSession({
      organizations: [
        { id: "org-1", role: "OWNER", projects: [{ id: "project-1" }] },
      ],
    });

    expect(
      canChangeServiceApiKey({ ctx, orgId: "org-1", projectId: null }),
    ).toBe(true);
    expect(
      canChangeServiceApiKey({ ctx, orgId: "org-1", projectId: "project-1" }),
    ).toBe(true);
  });
});
