import { describe, expect, it } from "vitest";

import { ForbiddenError } from "@langfuse/shared";
import { OrganizationId, ProjectId, SystemRoleId } from "@langfuse/shared/rbac";

import { authorizeProject } from "@/src/features/rbac/authorize";
import { mockAuthContext } from "@/src/__tests__/server/mcp-auth-fixtures";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

describe("authorizeProject", () => {
  const orgKey = mockAuthContext({
    orgId: "org_1",
    actions: ["prompts:read"],
    organizations: [{ orgId: "org_1", projectIds: ["prj_1"] }],
  });

  it("allows an action in a project of the principal's organization", () => {
    expect(authorizeProject(orgKey, "prompts:read", "prj_1").success).toBe(
      true,
    );
  });

  it("denies an action the principal does not hold", () => {
    const decision = authorizeProject(orgKey, "prompts:CUD", "prj_1");
    expect(decision.success).toBe(false);
  });

  it("allows an admin in any project", () => {
    const admin: AuthorizationContext = {
      principal: { kind: "admin", userId: null },
      policies: [
        [
          {
            id: "system/OWNER:project",
            tenantId: OrganizationId("*"),
            roleId: SystemRoleId("OWNER"),
            effect: "ALLOW",
            actions: ["prompts:read"],
            resources: [ProjectId("*")],
          },
        ],
      ],
    };
    expect(
      authorizeProject(admin, "prompts:read", "prj_other_org").success,
    ).toBe(true);
  });

  it.each(["prj_other_org", "*"])(
    "denies project %s outside the principal's organizations",
    (projectId) => {
      const decision = authorizeProject(orgKey, "prompts:read", projectId);
      expect(decision).toEqual({
        success: false,
        error: new ForbiddenError(
          "Project not found or this API key has no access to it.",
        ),
      });
    },
  );
});
