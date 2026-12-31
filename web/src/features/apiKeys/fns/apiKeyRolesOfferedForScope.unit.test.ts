import { describe, expect, it } from "vitest";

import { apiKeyRolesOfferedForScope } from "@/src/features/apiKeys/fns/apiKeyRolesOfferedForScope";
import { rolePermissionCount } from "@/src/features/rbac/components/RolePermissionList";

describe("apiKeyRolesOfferedForScope", () => {
  it.each(["project", "organization", "user"] as const)(
    "lists %s roles with the most permissions first",
    (scope) => {
      const counts = apiKeyRolesOfferedForScope(scope).map((role) =>
        rolePermissionCount(role),
      );
      expect(counts).toEqual(counts.toSorted((a, b) => b - a));
    },
  );

  it("offers platform access on organization service account keys", () => {
    expect(apiKeyRolesOfferedForScope("organization")).toContain("OWNER");
  });

  it("keeps platform access off user keys", () => {
    expect(apiKeyRolesOfferedForScope("user")).not.toContain("OWNER");
  });

  it("offers user keys every other organization role", () => {
    expect(apiKeyRolesOfferedForScope("user")).toEqual(
      apiKeyRolesOfferedForScope("organization").filter(
        (role) => role !== "OWNER",
      ),
    );
  });
});
