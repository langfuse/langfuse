import * as z from "zod";

import {
  type FilterState,
  InternalServerError,
  paginationLimitZod,
  singleFilterList,
} from "@langfuse/shared";
import {
  ApiKeyScope,
  type Prisma,
  type SystemRole,
} from "@langfuse/shared/src/db";

import { apiKeyFilterToSql } from "@/src/features/apiKeys/server/apiKeyFilterToSql";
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

/** ListApiKeysSchema is one sorted, zero-based page of an org's keys in the given scopes */
export const ListApiKeysSchema = z.object({
  orgId: z.string(),
  scopes: z.array(z.enum(ApiKeyScope)).min(1),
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
  if (accessWhere.length === 0) return { apiKeys: [], totalCount: 0 };
  const where: Prisma.ApiKeyWhereInput = {
    OR: accessWhere,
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

/** accessApiKeysWhere is one clause per requested scope for the keys the caller may access in it */
async function accessApiKeysWhere(
  ctx: ServerContext,
  { scopes, orgId, projectId }: ListApiKeysInput,
): Promise<Prisma.ApiKeyWhereInput[]> {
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
  return clauses;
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
