// @vitest-environment node

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { apiKeyCallerLimit } from "@/src/features/apiKeys/fns/apiKeyCallerLimit";
import {
  limitedPermissionCount,
  rolePermissionCount,
} from "@/src/features/rbac/components/RolePermissionList";

describe("apiKeyCallerLimit", () => {
  it("withholds nothing from a key no stronger than its owner", () => {
    const limit = apiKeyCallerLimit({
      ctx: createSession({
        organizations: [
          { id: "org-1", role: "ADMIN", projects: [{ id: "project-1" }] },
        ],
      }),
      orgId: "org-1",
    });

    expect(limitedPermissionCount("ADMIN", undefined, limit)).toBe(
      rolePermissionCount("ADMIN"),
    );
  });

  it("withholds org permissions the owner lacks", () => {
    const limit = apiKeyCallerLimit({
      ctx: createSession({ organizations: [{ id: "org-1", role: "MEMBER" }] }),
      orgId: "org-1",
    });

    expect(
      limit.isHeld({
        resourceKind: "organization",
        action: "organization:CRUD_apiKeys",
      }),
    ).toBe(false);
    expect(limitedPermissionCount("ADMIN", undefined, limit)).toBeLessThan(
      rolePermissionCount("ADMIN"),
    );
    expect(limit.label).toBe("Limited by your permissions");
  });

  it("holds a project permission the owner has on any project", () => {
    const limit = apiKeyCallerLimit({
      ctx: createSession({
        organizations: [
          {
            id: "org-1",
            role: "VIEWER",
            projects: [{ id: "project-1" }, { id: "project-2", role: "ADMIN" }],
          },
        ],
      }),
      orgId: "org-1",
    });

    expect(
      limit.isHeld({ resourceKind: "project", action: "project:update" }),
    ).toBe(true);
  });

  it("holds nothing in an org outside the session", () => {
    const limit = apiKeyCallerLimit({
      ctx: createSession({
        organizations: [
          { id: "org-1", role: "OWNER", projects: [{ id: "project-1" }] },
        ],
      }),
      orgId: "org-2",
    });

    expect(limitedPermissionCount("VIEWER", undefined, limit)).toBe(0);
  });
});
