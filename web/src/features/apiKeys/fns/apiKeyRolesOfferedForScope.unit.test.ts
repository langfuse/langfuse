import { describe, expect, it } from "vitest";

import { apiKeyRolesOfferedForScope } from "@/src/features/apiKeys/fns/apiKeyRolesOfferedForScope";
import { rolePermissionCount } from "@/src/features/rbac/components/RolePermissionList";

describe("apiKeyRolesOfferedForScope", () => {
  it.each(["project", "organization"] as const)(
    "lists %s roles with the most permissions first",
    (scope) => {
      const counts = apiKeyRolesOfferedForScope(scope).map((role) =>
        rolePermissionCount(role),
      );
      expect(counts).toEqual(counts.toSorted((a, b) => b - a));
    },
  );
});
