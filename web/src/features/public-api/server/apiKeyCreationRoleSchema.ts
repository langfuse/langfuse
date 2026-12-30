import { z } from "zod/v4";

import { getSystemRoles } from "@langfuse/shared/rbac";

/** apiKeyCreationRoleSchema accepts a current role for the scope and defaults a missing one to the legacy role */
export function apiKeyCreationRoleSchema(scope: "project" | "organization") {
  const [legacyRole] = getSystemRoles({ owner: scope, legacy: true });
  return z
    .enum(
      getSystemRoles({
        owner: scope,
        principal: "apiKey",
        legacy: false,
      }),
    )
    .nullish()
    .transform((role) => role ?? legacyRole);
}
