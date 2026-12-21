// @vitest-environment node

import { type Role } from "@langfuse/shared/src/db";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { apiKeyRoleDisabledReason } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";

function orgSession(role: Role) {
  return createSession({
    organizations: [{ id: "org-1", role, projects: [{ id: "project-1" }] }],
  });
}

describe("apiKeyRoleDisabledReason", () => {
  it("disables owner org keys for an org admin", () => {
    expect(
      apiKeyRoleDisabledReason({
        ctx: orgSession("ADMIN"),
        role: "OWNER",
        resource: { orgId: "org-1" },
      }),
    ).toBe("Requires organization owner access");
  });

  it("lets an org owner grant the owner role", () => {
    expect(
      apiKeyRoleDisabledReason({
        ctx: orgSession("OWNER"),
        role: "OWNER",
        resource: { orgId: "org-1" },
      }),
    ).toBeUndefined();
  });

  it("leaves roles without ownership enabled", () => {
    for (const role of ["ADMIN", "MEMBER", "VIEWER"] as const) {
      expect(
        apiKeyRoleDisabledReason({
          ctx: orgSession("ADMIN"),
          role,
          resource: { orgId: "org-1" },
        }),
      ).toBeUndefined();
    }
  });

  it("disables project ownership roles for a project admin", () => {
    expect(
      apiKeyRoleDisabledReason({
        ctx: orgSession("ADMIN"),
        role: "OWNER",
        resource: { projectId: "project-1" },
      }),
    ).toBe("Requires project owner access");
  });

  it("disables owner keys in an org outside the session", () => {
    expect(
      apiKeyRoleDisabledReason({
        ctx: orgSession("OWNER"),
        role: "OWNER",
        resource: { orgId: "org-2" },
      }),
    ).toBe("Requires organization owner access");
  });
});
