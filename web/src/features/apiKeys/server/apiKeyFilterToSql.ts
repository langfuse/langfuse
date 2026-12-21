import {
  type ColumnDefinition,
  type FilterState,
  InvalidRequestError,
} from "@langfuse/shared";
import { Prisma, type SystemRole } from "@langfuse/shared/src/db";
import { tableColumnsToSqlFilter } from "@langfuse/shared/src/server";
import { type Action, getSystemRolesGranting } from "@langfuse/shared/rbac";

import { apiKeyFilterColumns } from "@/src/features/apiKeys/apiKeyFilterColumns";

const boundUserName =
  "COALESCE((SELECT u.name FROM users u WHERE u.id = ak.user_id), '')";

/** apiKeyFilterToSql turns a zod-validated filter into a condition on api_keys aliased as ak */
export function apiKeyFilterToSql(filter: FilterState): Prisma.Sql {
  if (filter.length === 0) return Prisma.empty;
  return Prisma.join(filter.map(conditionToSql), " AND ");
}

/** conditionToSql turns one filter condition into SQL by its column */
function conditionToSql(condition: FilterCondition): Prisma.Sql {
  const column = findColumn(condition);
  if (column.id === "role") return roleConditionToSql(condition);
  if (column.id === "permission") {
    return roleConditionToSql(permissionToRoleCondition(condition));
  }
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

/** roleConditionToSql matches keys by their role assignments, so "none of" excludes a key holding any listed role */
function roleConditionToSql(condition: FilterCondition): Prisma.Sql {
  const holdsAny = columnConditionToSql(
    { ...condition, operator: "any of" } as FilterCondition,
    findColumn({ ...condition, column: "role" }),
  );
  const exists = Prisma.sql`EXISTS (SELECT 1 FROM role_assignments ra WHERE ra.api_key_id = ak.id AND ${holdsAny})`;
  if (condition.operator === "none of") return Prisma.sql`NOT ${exists}`;
  return exists;
}

/** permissionToRoleCondition resolves the actions to the catalog roles that grant any of them */
function permissionToRoleCondition(
  condition: FilterCondition,
): FilterCondition {
  if (condition.type !== "stringOptions") return condition;
  const roles = new Set<SystemRole>(
    condition.value.flatMap((action) =>
      getSystemRolesGranting(action as Action),
    ),
  );
  return { ...condition, value: [...roles] };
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

/** FilterCondition is one condition of a filter */
type FilterCondition = FilterState[number];
