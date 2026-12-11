import { CodeXml } from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared/src/db";

import {
  roleDisplay,
  type RoleDisplay,
} from "@/src/features/rbac/components/roleDisplay";

/** apiKeyRoleOverrides presents roles in api-key friendly terms. */
const apiKeyRoleOverrides: Partial<Record<SystemRole, Partial<RoleDisplay>>> = {
  OWNER: {
    name: "Platform access",
    description:
      "Manage project and account ownership (IdPs, SCIM, Terraform).",
  },
  ADMIN: { name: "Full access" },
  MEMBER: {
    name: "Developer",
    description:
      "Debug traces, build datasets and run experiments from the SDK.",
    Icon: CodeXml,
  },
  LEGACY_PROJECT_API_KEY: {
    name: "Legacy",
    description:
      "Reads and writes all project data. Cannot manage API keys, members, or project settings.",
  },
  LEGACY_ORGANIZATION_API_KEY: { name: "Legacy" },
};

/** apiKeyRoleDisplay presents a role with its api-key overrides applied. */
export function apiKeyRoleDisplay(role: SystemRole): RoleDisplay {
  return { ...roleDisplay(role), ...apiKeyRoleOverrides[role] };
}
