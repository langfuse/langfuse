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

/** apiKeyFilterColumns are the search bar fields of the API key list */
export const apiKeyFilterColumns: ColumnDefinition[] = [
  {
    name: "Name",
    id: "name",
    type: "string",
    internal: "name",
  },
  {
    name: "Permission",
    id: "permission",
    type: "stringOptions",
    internal: "permission",
    options: apiKeyPermissionValues.map((value) => ({ value })),
  },
  {
    name: "Project",
    id: "project",
    type: "stringOptions",
    internal: "project",
    options: [],
  },
  {
    name: "User",
    id: "user",
    type: "string",
    internal: "user",
  },
  {
    name: "Key",
    id: "key",
    type: "string",
    internal: "key",
  },
];
