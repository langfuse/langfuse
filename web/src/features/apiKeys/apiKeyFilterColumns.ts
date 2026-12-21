import { type ColumnDefinition } from "@langfuse/shared";
import {
  allOrganizationActions,
  allProjectActions,
  getSystemRoles,
} from "@langfuse/shared/rbac";

import { apiKeyRoleDisplay } from "@/src/features/apiKeys/fns/apiKeyRoleDisplay";

/** apiKeyPermissionValues are the role display names and individual actions a permission filter takes */
const apiKeyPermissionValues: string[] = [
  ...getSystemRoles({ principal: "apiKey" }).map(
    (role) => apiKeyRoleDisplay(role).name,
  ),
  ...allOrganizationActions,
  ...allProjectActions,
];

/** apiKeyFilterColumns are the search bar fields of the API key list, over api_keys as ak */
export const apiKeyFilterColumns: ColumnDefinition[] = [
  {
    name: "Name",
    id: "name",
    type: "string",
    internal: "COALESCE(ak.note, '')",
  },
  {
    name: "Permission",
    id: "permission",
    type: "stringOptions",
    internal: "ra.system_role",
    options: apiKeyPermissionValues.map((value) => ({ value })),
  },
  {
    name: "Project",
    id: "project",
    type: "stringOptions",
    internal: "COALESCE(ak.project_id, '')",
    options: [],
  },
  {
    name: "User",
    id: "user",
    type: "string",
    internal:
      "COALESCE((SELECT u.name FROM users u WHERE u.id = ak.created_by_user_id), '')",
  },
];
