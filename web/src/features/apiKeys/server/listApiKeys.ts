import * as z from "zod";

import {
  type ColumnDefinition,
  type FilterState,
  InternalServerError,
  InvalidRequestError,
  paginationLimitZod,
  singleFilterList,
} from "@langfuse/shared";
import { ApiKeyScope, Prisma, type SystemRole } from "@langfuse/shared/src/db";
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

import { apiKeyRoleDisplay } from "@/src/features/apiKeys/fns/apiKeyRoleDisplay";
import { apiKeyFilterColumns } from "@/src/features/apiKeys/apiKeyFilterColumns";
import { excludeGatewayApiKeys } from "@/src/features/ai-gateway/server/apiKey/excludeGatewayApiKeys";
import { type ServerContext } from "@/src/features/context/server";
import { hasAccess } from "@/src/features/rbac/utils/checkAccess";

/** apiKeyListOrderColumns are the columns listApiKeys can sort by */
const apiKeyListOrderColumns = [
  "name",
  "createdAt",
  "expiresAt",
  "lastUsedAt",
] as const;

/** apiKeyListSelect is what each listed key row reads */
const apiKeyListSelect = {
  id: true,
  createdAt: true,
  expiresAt: true,
  lastUsedAt: true,
  note: true,
  publicKey: true,
  displaySecretKey: true,
  scope: true,
  project: { select: { id: true, name: true } },
  createdByUser: {
    select: { id: true, name: true, email: true, image: true },
  },
  createdByApiKey: { select: { id: true, publicKey: true } },
  user: { select: { id: true, name: true, email: true, image: true } },
  roleAssignments: { select: { systemRole: true }, take: 2 },
} satisfies Prisma.ApiKeySelect;

/** defaultApiKeyListOrder groups keys by scope, then user, project and name */
const defaultApiKeyListOrder: Prisma.ApiKeyOrderByWithRelationInput[] = [
  { scope: "asc" },
  { user: { name: { sort: "asc", nulls: "last" } } },
  { project: { name: "asc" } },
  { note: { sort: "asc", nulls: "last" } },
  { createdAt: "asc" },
  { id: "asc" },
];

/** apiKeyListColumnOrder sorts by one listApiKeys column */
const apiKeyListColumnOrder: Record<
  ApiKeyListOrderColumn,
  (sort: Prisma.SortOrder) => Prisma.ApiKeyOrderByWithRelationInput
> = {
  name: (sort) => ({ note: { sort, nulls: "last" } }),
  createdAt: (sort) => ({ createdAt: sort }),
  expiresAt: (sort) => ({ expiresAt: { sort, nulls: "last" } }),
  lastUsedAt: (sort) => ({ lastUsedAt: { sort, nulls: "last" } }),
};

/** prismaSortOrder maps a table sort direction onto Prisma's */
const prismaSortOrder = {
  ASC: "asc",
  DESC: "desc",
} as const satisfies Record<ApiKeyListOrderBy["order"], Prisma.SortOrder>;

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

/** ListApiKeysSchema is one sorted, zero-based page of an org's keys in the given scopes, optionally of one project */
export const ListApiKeysSchema = z.object({
  orgId: z.string(),
  scopes: z.array(z.enum(ApiKeyScope)).min(1),
  projectId: z.string().optional(),
  filter: singleFilterList.nullish(),
  searchQuery: z.string().max(2048).nullish(),
  page: z.coerce.number().int().nonnegative().default(0),
  limit: paginationLimitZod,
  orderBy: z
    .object({
      column: z.enum(apiKeyListOrderColumns),
      order: z.enum(["ASC", "DESC"]),
    })
    .nullish(),
});

/** listApiKeys returns one sorted page of the org's keys in scopes the caller may see */
export async function listApiKeys({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: ListApiKeysInput;
}): Promise<{ apiKeys: ApiKeyListRow[]; totalCount: number }> {
  const accessWhere = await accessApiKeysWhere(ctx, input);
  if (!accessWhere) return { apiKeys: [], totalCount: 0 };
  const where: Prisma.ApiKeyWhereInput = {
    ...accessWhere,
    isInAppAgentKey: false,
    ...gatewayKeysWhere(input.includeGatewayKeys),
    AND: [await filteredApiKeysWhere(ctx, input)],
  };
  const [apiKeys, totalCount] = await Promise.all([
    ctx.prisma.apiKey.findMany({
      where,
      select: apiKeyListSelect,
      orderBy: apiKeyListOrder(input.orderBy),
      ...pageWindow(input),
    }),
    ctx.prisma.apiKey.count({ where }),
  ]);
  return { apiKeys: apiKeys.map(toApiKeyListRow), totalCount };
}

/** accessApiKeysWhere matches the keys the caller may access in the requested scopes, or is null when there are none */
async function accessApiKeysWhere(
  ctx: ServerContext,
  { scopes, orgId, projectId }: ListApiKeysInput,
): Promise<Prisma.ApiKeyWhereInput | null> {
  const clauses: Prisma.ApiKeyWhereInput[] = [];
  for (const scope of new Set(scopes)) {
    switch (scope) {
      case "ORGANIZATION":
        clauses.push(...accessOrgApiKeysWhere(ctx, orgId));
        break;
      case "PROJECT":
        clauses.push(
          ...(await accessProjectApiKeysWhere(ctx, orgId, projectId)),
        );
        break;
      case "USER":
        clauses.push(...accessUserApiKeysWhere(ctx, orgId));
        break;
      default: {
        const unknownScope: never = scope;
        throw new InternalServerError(
          `Unknown api key scope ${String(unknownScope)}`,
        );
      }
    }
  }
  if (clauses.length === 0) return null;
  return { OR: clauses };
}

/** accessOrgApiKeysWhere shows the org's own keys to holders of organization:CRUD_apiKeys */
function accessOrgApiKeysWhere(
  ctx: ServerContext,
  orgId: string,
): Prisma.ApiKeyWhereInput[] {
  if (!hasAccess({ ctx, action: "organization:CRUD_apiKeys", orgId })) {
    return [];
  }
  return [{ scope: "ORGANIZATION", orgId }];
}

/** accessProjectApiKeysWhere shows the keys of each org project, narrowed to projectId, where the caller holds apiKeys:read */
async function accessProjectApiKeysWhere(
  ctx: ServerContext,
  orgId: string,
  projectId: string | undefined,
): Promise<Prisma.ApiKeyWhereInput[]> {
  const projects = await ctx.prisma.project.findMany({
    where: { orgId, id: projectId },
    select: { id: true },
  });
  const projectIds = projects
    .map(({ id }) => id)
    .filter((id) => hasAccess({ ctx, action: "apiKeys:read", projectId: id }));
  if (projectIds.length === 0) return [];
  return [{ scope: "PROJECT", projectId: { in: projectIds } }];
}

/** accessUserApiKeysWhere shows every member's user keys to org key managers, and others only their own */
function accessUserApiKeysWhere(
  ctx: ServerContext,
  orgId: string,
): Prisma.ApiKeyWhereInput[] {
  if (hasAccess({ ctx, action: "organization:CRUD_apiKeys", orgId })) {
    return [{ scope: "USER", orgId }];
  }
  const userId = getUserId(ctx);
  if (!userId) return [];
  return [{ scope: "USER", orgId, userId }];
}

/** getUserId is the user a signed-in or ephemeral caller acts as */
function getUserId({ principal }: ServerContext): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** gatewayKeysWhere hides gateway keys unless they are asked for */
function gatewayKeysWhere(
  includeGatewayKeys: boolean | undefined,
): Prisma.ApiKeyWhereInput {
  if (includeGatewayKeys) return {};
  return excludeGatewayApiKeys;
}

/** filteredApiKeysWhere narrows to the org's keys that match the filter and search text */
async function filteredApiKeysWhere(
  ctx: ServerContext,
  { orgId, filter, searchQuery }: ListApiKeysInput,
): Promise<Prisma.ApiKeyWhereInput> {
  if ((!filter || filter.length === 0) && !searchQuery?.trim()) return {};
  const rows = await ctx.prisma.$queryRaw<{ id: string }[]>`
    SELECT ak.id FROM api_keys ak
    LEFT JOIN projects p ON p.id = ak.project_id
    WHERE COALESCE(ak.organization_id, p.org_id) = ${orgId}
    AND ${apiKeyFilterToSql({ filter, searchQuery })}`;
  return { id: { in: rows.map((row) => row.id) } };
}

/** apiKeyFilterToSql turns the search bar's field filters and free text into a condition on api_keys aliased as ak */
function apiKeyFilterToSql({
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

/** apiKeyListOrder sorts by the requested column first, then the default order */
function apiKeyListOrder(
  orderBy: ApiKeyListOrderBy | null | undefined,
): Prisma.ApiKeyOrderByWithRelationInput[] {
  if (!orderBy) return defaultApiKeyListOrder;
  const sort = prismaSortOrder[orderBy.order];
  return [
    apiKeyListColumnOrder[orderBy.column](sort),
    ...defaultApiKeyListOrder,
  ];
}

/** pageWindow is the skip and take of a zero-based page, or every row without a limit */
function pageWindow({
  page,
  limit,
}: ListApiKeysInput): Pick<Prisma.ApiKeyFindManyArgs, "skip" | "take"> {
  if (limit === undefined) return {};
  return { skip: (page ?? 0) * limit, take: limit };
}

/** toApiKeyListRow names the key and flattens its role, null unless it has exactly one */
function toApiKeyListRow({
  note,
  roleAssignments,
  ...apiKey
}: Prisma.ApiKeyGetPayload<{ select: typeof apiKeyListSelect }>) {
  return {
    ...apiKey,
    name: note,
    role: soleRole(roleAssignments),
  };
}

/** soleRole is the one role assigned, or null for none or several */
function soleRole(roleAssignments: { systemRole: SystemRole }[]) {
  if (roleAssignments.length !== 1) return null;
  return roleAssignments[0]?.systemRole ?? null;
}

/** ListApiKeysInput is the org, the key scopes to list, an optional project narrowing, the filter and search text, the page and the sort */
export type ListApiKeysInput = {
  orgId: string;
  scopes: ApiKeyScope[];
  projectId?: string;
  includeGatewayKeys?: boolean;
  filter?: FilterState | null;
  searchQuery?: string | null;
  page?: number;
  limit?: number;
  orderBy?: ApiKeyListOrderBy | null;
};

/** ApiKeyListOrderBy is a listApiKeys sort column and direction */
type ApiKeyListOrderBy = {
  column: ApiKeyListOrderColumn;
  order: "ASC" | "DESC";
};

/** ApiKeyListOrderColumn is a column listApiKeys can sort by */
type ApiKeyListOrderColumn = (typeof apiKeyListOrderColumns)[number];

/** ApiKeyListRow is one key as the API key tables show it */
export type ApiKeyListRow = ReturnType<typeof toApiKeyListRow>;

/** FilterCondition is one condition of a filter */
type FilterCondition = FilterState[number];
