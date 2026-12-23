import {
  type ColumnDefinition,
  type FilterState,
  InvalidRequestError,
} from "@langfuse/shared";
import { Prisma, type SystemRole } from "@langfuse/shared/src/db";
import {
  escapeSqlLikePattern,
  tableColumnsToSqlFilter,
} from "@langfuse/shared/src/server";
import {
  type Action,
  allOrganizationActions,
  allProjectActions,
  getSystemRoles,
  getSystemRolesGranting,
} from "@langfuse/shared/rbac";

import { apiKeyRoleDisplay } from "@/src/features/apiKey/fns/apiKeyRoleDisplay";
import { apiKeyFilterColumns } from "@/src/features/apiKeys/apiKeyFilterColumns";

const creatorName =
  "COALESCE((SELECT u.name FROM users u WHERE u.id = ak.created_by_user_id), '')";

const boundUserName =
  "COALESCE((SELECT u.name FROM users u WHERE u.id = ak.user_id), '')";

const projectName =
  "COALESCE((SELECT pr.name FROM projects pr WHERE pr.id = ak.project_id), '')";

const searchedColumns = [
  "COALESCE(ak.note, '')",
  "ak.public_key",
  "COALESCE(ak.display_secret_key, '')",
  creatorName,
  boundUserName,
  projectName,
];

const apiKeyRoles = getSystemRoles({ principal: "apiKey" });

const allActions: Action[] = [...allOrganizationActions, ...allProjectActions];

/** apiKeyFilterToSql turns the search bar's field filters and free text into a condition on api_keys aliased as ak */
export function apiKeyFilterToSql({
  filter,
  searchQuery,
}: {
  filter?: FilterState | null;
  searchQuery?: string | null;
}): Prisma.Sql {
  const conditions = (filter ?? []).map(conditionToSql);
  const text = searchQuery?.trim();
  if (text) conditions.push(searchToSql(text));
  if (conditions.length === 0) return Prisma.sql`TRUE`;
  return Prisma.join(conditions, " AND ");
}

/** conditionToSql turns one field filter into SQL by its column */
function conditionToSql(condition: FilterCondition): Prisma.Sql {
  const column = findColumn(condition);
  if (column.id === "permission") return permissionConditionToSql(condition);
  if (column.id === "user") return userConditionToSql(condition, column);
  return columnConditionToSql(condition, column);
}

/** findColumn finds the condition's column and rejects a filter type it does not take */
function findColumn(condition: FilterCondition): ColumnDefinition {
  const column = apiKeyFilterColumns.find(
    (col) => col.id === condition.column || col.name === condition.column,
  );
  if (!column) {
    throw new InvalidRequestError(`Invalid filter column: ${condition.column}`);
  }
  if (column.type !== condition.type) {
    throw new InvalidRequestError(
      `Invalid ${condition.type} filter on column: ${column.id}`,
    );
  }
  return column;
}

/** permissionConditionToSql matches keys whose role is named, or grants an action named, by any of the values */
function permissionConditionToSql(condition: FilterCondition): Prisma.Sql {
  if (condition.type !== "stringOptions") {
    throw new InvalidRequestError("Invalid permission filter");
  }
  const roles = new Set(condition.value.flatMap(rolesForPermission));
  return holdsAnyRoleSql([...roles], condition.operator === "none of");
}

/** rolesForPermission resolves a role display name to its role, and an action to the roles granting it */
function rolesForPermission(value: string): SystemRole[] {
  const name = value.trim().toLowerCase();
  const role = apiKeyRoles.find(
    (candidate) => apiKeyRoleDisplay(candidate).name.toLowerCase() === name,
  );
  if (role) return [role];
  const action = allActions.find(
    (candidate) => candidate.toLowerCase() === name,
  );
  if (action) return getSystemRolesGranting(action);
  return [];
}

/** holdsAnyRoleSql matches keys assigned any of the roles, or, negated, none of them */
function holdsAnyRoleSql(roles: SystemRole[], negated: boolean): Prisma.Sql {
  const exists = existsRoleSql(roles);
  if (negated) return Prisma.sql`NOT ${exists}`;
  return exists;
}

/** existsRoleSql matches keys assigned any of the roles */
function existsRoleSql(roles: SystemRole[]): Prisma.Sql {
  if (roles.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`EXISTS (SELECT 1 FROM role_assignments ra WHERE ra.api_key_id = ak.id AND ra.system_role::text IN (${Prisma.join(roles)}))`;
}

/** userConditionToSql matches the creator's or the bound user's name */
function userConditionToSql(
  condition: FilterCondition,
  column: ColumnDefinition,
): Prisma.Sql {
  const names = [
    columnConditionToSql(condition, column),
    columnConditionToSql(condition, { ...column, internal: boundUserName }),
  ];
  // a negated match must hold for both names
  if (condition.operator === "does not contain") {
    return Prisma.sql`(${Prisma.join(names, " AND ")})`;
  }
  return Prisma.sql`(${Prisma.join(names, " OR ")})`;
}

/** columnConditionToSql runs one condition through the shared filter builder */
function columnConditionToSql(
  condition: FilterCondition,
  column: ColumnDefinition,
): Prisma.Sql {
  return tableColumnsToSqlFilter(
    [{ ...condition, column: column.id }],
    [column],
    "api_keys",
  );
}

/** searchToSql matches the text in any listed field: name, key, user and project names, or a permission */
function searchToSql(text: string): Prisma.Sql {
  const pattern = `%${escapeSqlLikePattern(text)}%`;
  const fields = searchedColumns.map(
    (column) => Prisma.sql`${Prisma.raw(column)} ILIKE ${pattern}`,
  );
  fields.push(existsRoleSql(rolesMatchingText(text)));
  return Prisma.sql`(${Prisma.join(fields, " OR ")})`;
}

/** rolesMatchingText lists the roles whose display name contains the text, or that grant the action it names */
function rolesMatchingText(text: string): SystemRole[] {
  const needle = text.toLowerCase();
  const named = apiKeyRoles.filter((role) =>
    apiKeyRoleDisplay(role).name.toLowerCase().includes(needle),
  );
  return [...new Set([...named, ...rolesForPermission(text)])];
}

/** FilterCondition is one condition of a filter */
type FilterCondition = FilterState[number];
