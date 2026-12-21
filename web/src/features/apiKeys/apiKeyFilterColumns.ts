import { type ColumnDefinition } from "@langfuse/shared";
import { type SystemRole } from "@langfuse/shared/src/db";
import {
  allOrganizationActions,
  allProjectActions,
  getSystemRoles,
  systemRoleAccessRights,
} from "@langfuse/shared/rbac";

/** apiKeyFilterColumns are the filter builder columns of the API key list, over api_keys as ak */
export const apiKeyFilterColumns: ColumnDefinition[] = [
  {
    name: "Name",
    id: "name",
    type: "string",
    internal: "COALESCE(ak.note, '')",
  },
  {
    name: "Permissions",
    id: "role",
    type: "stringOptions",
    internal: "ra.system_role",
    options: getSystemRoles({ principal: "apiKey" }).map((value) => ({
      value,
    })),
    postgresEnum: {
      typeName: "SystemRole",
      values: Object.keys(systemRoleAccessRights) as SystemRole[],
    },
  },
  {
    name: "User",
    id: "user",
    type: "string",
    internal:
      "COALESCE((SELECT u.name FROM users u WHERE u.id = ak.created_by_user_id), '')",
  },
  {
    name: "Permission",
    id: "permission",
    type: "stringOptions",
    internal: "ra.system_role",
    options: [...allOrganizationActions, ...allProjectActions].map((value) => ({
      value,
    })),
  },
];
