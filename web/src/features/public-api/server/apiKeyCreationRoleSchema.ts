import { z } from "zod/v4";

import { getSystemRoles } from "@langfuse/shared/rbac";

import { env } from "@/src/env.mjs";

export function apiKeyCreationRoleSchema(scope: "project" | "organization") {
  const [legacyRole] = getSystemRoles({ forOwner: scope, isLegacy: true });
  return z
    .enum(
      getSystemRoles({
        forOwner: scope,
        forPrincipal: "apiKey",
        isLegacy: false,
      }),
    )
    .nullish()
    .refine(
      (role) =>
        role == null ||
        (scope === "project"
          ? env.API_KEY_PROJECT_ROLES_ENABLE
          : env.API_KEY_ORG_ROLES_ENABLE) === "true",
      { message: "API key role selection is not enabled" },
    )
    .transform((role) => role ?? legacyRole);
}
