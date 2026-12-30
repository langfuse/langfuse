import * as z from "zod";

import {
  type FilterState,
  paginationLimitZod,
  secretKeyPrefix,
  singleFilterList,
} from "@langfuse/shared";
import {
  ApiKeyScope,
  type Prisma,
  type SystemRole,
} from "@langfuse/shared/src/db";
import {
  compilePrismaFilters,
  type PrismaFilterColumnHandlers,
  stringFilterToPrisma,
  stringOptionsFilterToPrisma,
} from "@langfuse/shared/src/server";
import {
  type Action,
  allOrganizationActions,
  allProjectActions,
  getSystemRoles,
  getSystemRolesGranting,
} from "@langfuse/shared/rbac";

import { apiKeyRoleDisplay } from "@/src/features/apiKeys/fns/apiKeyRoleDisplay";
import { excludeGatewayApiKeys } from "@/src/features/ai-gateway/server/apiKey/excludeGatewayApiKeys";
import { accessApiKeysWhere } from "@/src/features/apiKeys/server/fns/accessApiKeysWhere";
import { withEffectiveActions } from "@/src/features/apiKeys/server/fns/withEffectiveActions";
import { type ServerContext } from "@/src/features/context/server";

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

/** nameField is the key's name */
const nameField: TextField = {
  match: (filter) => ({ note: filter }),
  missing: [{ note: null }],
};

/** publicKeyField is the key's public key */
const publicKeyField: TextField = {
  match: (filter) => ({ publicKey: filter }),
  missing: [],
};

/** creatorNameField is the name of the user who created the key */
const creatorNameField: TextField = {
  match: (filter) => ({ createdByUser: { is: { name: filter } } }),
  missing: [
    { createdByUserId: null },
    { createdByUser: { is: { name: null } } },
  ],
};

/** boundUserNameField is the name of the user a user key acts as */
const boundUserNameField: TextField = {
  match: (filter) => ({ user: { is: { name: filter } } }),
  missing: [{ userId: null }, { user: { is: { name: null } } }],
};

/** searchedFields are the text fields free text searches */
const searchedFields: TextField[] = [
  nameField,
  publicKeyField,
  { match: (filter) => ({ displaySecretKey: filter }), missing: [] },
  creatorNameField,
  boundUserNameField,
  { match: (filter) => ({ project: { is: { name: filter } } }), missing: [] },
];

/** apiKeyFilterHandlers turn each search bar field filter into a key condition */
const apiKeyFilterHandlers = {
  name: { string: nameWhere, stringOptions: nameWhere },
  key: { string: publicKeyWhere, stringOptions: publicKeyWhere },
  user: { string: userWhere, stringOptions: userWhere },
  permission: { stringOptions: permissionWhere },
  project: { stringOptions: projectWhere },
} satisfies Record<string, PrismaFilterColumnHandlers<Prisma.ApiKeyWhereInput>>;

/** noNamedUser matches keys whose creator and bound user both have no name */
const noNamedUser: Prisma.ApiKeyWhereInput = {
  AND: [{ OR: creatorNameField.missing }, { OR: boundUserNameField.missing }],
};

/** matchNothing is a condition no key meets */
const matchNothing: Prisma.ApiKeyWhereInput = { id: { in: [] } };

const apiKeyRoles = getSystemRoles({ principal: "apiKey" });

const allActions: Action[] = [...allOrganizationActions, ...allProjectActions];

const organizationActions = new Set<Action>(allOrganizationActions);

/** secretKeyRejection points a caller who searched for a secret key to the lookup that takes one */
const secretKeyRejection = {
  message: "Look up a secret key with apiKeys.findBySecret",
};

/** ListApiKeysSchema is one sorted, zero-based page of an org's keys in the given scopes, optionally of one project */
export const ListApiKeysSchema = z.object({
  orgId: z.string(),
  scopes: z.array(z.enum(ApiKeyScope)).min(1),
  projectId: z.string().optional(),
  filter: singleFilterList
    .nullish()
    .refine(holdsNoSecretKey, secretKeyRejection),
  searchQuery: z
    .string()
    .max(2048)
    .nullish()
    .refine(holdsNoSecretKey, secretKeyRejection),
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
}): Promise<{
  apiKeys: (ApiKeyListRow & { effectiveActions: Action[] | null })[];
  totalCount: number;
}> {
  const accessWhere = await accessApiKeysWhere(ctx, input);
  if (!accessWhere) return { apiKeys: [], totalCount: 0 };
  const where: Prisma.ApiKeyWhereInput = {
    ...accessWhere,
    isInAppAgentKey: false,
    ...gatewayKeysWhere(input.includeGatewayKeys),
    AND: filteredApiKeysWhere(input),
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
  return {
    apiKeys: await withEffectiveActions({
      ctx,
      orgId: input.orgId,
      apiKeys: apiKeys.map(toApiKeyListRow),
    }),
    totalCount,
  };
}

/** gatewayKeysWhere hides gateway keys unless they are asked for */
function gatewayKeysWhere(
  includeGatewayKeys: boolean | undefined,
): Prisma.ApiKeyWhereInput {
  if (includeGatewayKeys) return {};
  return excludeGatewayApiKeys;
}

/** filteredApiKeysWhere narrows to the keys that match the search bar's field filters and free text */
function filteredApiKeysWhere({
  filter,
  searchQuery,
}: ListApiKeysInput): Prisma.ApiKeyWhereInput[] {
  const conditions = compilePrismaFilters<Prisma.ApiKeyWhereInput>(
    filter ?? [],
    apiKeyFilterHandlers,
  );
  const text = searchQuery?.trim();
  if (text) conditions.push(searchWhere(text));
  return conditions;
}

/** nameWhere matches the key's name */
function nameWhere(condition: TextCondition): Prisma.ApiKeyWhereInput {
  return textWhere(condition, nameField);
}

/** publicKeyWhere matches the key's public key */
function publicKeyWhere(condition: TextCondition): Prisma.ApiKeyWhereInput {
  return textWhere(condition, publicKeyField);
}

/** userWhere matches the names of the key's creator and bound user as one set, which is empty when neither is named */
function userWhere(condition: TextCondition): Prisma.ApiKeyWhereInput {
  const positive = negatedCondition(condition);
  if (positive) return { NOT: anyUserWhere(positive) };
  return anyUserWhere(condition);
}

/** anyUserWhere matches when either user's name meets a positive condition, or no user is named and an empty name meets it */
function anyUserWhere(condition: TextCondition): Prisma.ApiKeyWhereInput {
  const filter = textFilter(condition);
  const named = [
    creatorNameField.match(filter),
    boundUserNameField.match(filter),
  ];
  if (!matchesEmpty(condition)) return { OR: named };
  return { OR: [...named, noNamedUser] };
}

/** textWhere matches one text field, counting a missing value as empty */
function textWhere(
  condition: TextCondition,
  field: TextField,
): Prisma.ApiKeyWhereInput {
  const match = presentTextWhere(condition, field);
  if (matchesEmpty(condition)) return { OR: [...field.missing, match] };
  return match;
}

/** presentTextWhere matches a text field that has a value, negating the positive filter for an excluding condition */
function presentTextWhere(
  condition: TextCondition,
  field: TextField,
): Prisma.ApiKeyWhereInput {
  const positive = negatedCondition(condition);
  if (positive) return { NOT: field.match(textFilter(positive)) };
  return field.match(textFilter(condition));
}

/** negatedCondition is the positive form of a condition that excludes the values it names, or undefined */
function negatedCondition(condition: TextCondition): TextCondition | undefined {
  if (condition.type === "stringOptions" && condition.operator === "none of") {
    return { ...condition, operator: "any of" };
  }
  if (
    condition.type === "string" &&
    condition.operator === "does not contain"
  ) {
    return { ...condition, operator: "contains" };
  }
  return undefined;
}

/** textFilter is the shared Prisma string filter for a text or exact-value condition */
function textFilter(condition: TextCondition): Prisma.StringFilter {
  if (condition.type === "stringOptions") {
    return stringOptionsFilterToPrisma(condition);
  }
  return stringFilterToPrisma(condition);
}

/** matchesEmpty reports whether an empty value satisfies the condition */
function matchesEmpty(condition: TextCondition): boolean {
  if (condition.type === "stringOptions") {
    const named = condition.value.includes("");
    if (condition.operator === "none of") return !named;
    return named;
  }
  if (condition.operator === "is not empty") return false;
  if (condition.operator === "does not contain") return condition.value !== "";
  return condition.value === "";
}

/** permissionWhere matches keys whose role is named, or grants an action named, by any of the values */
function permissionWhere(
  condition: PermissionCondition,
): Prisma.ApiKeyWhereInput {
  const holdsAny = anyRoleMatchWhere(condition.value.map(permissionRoleMatch));
  if (condition.operator === "none of") return { NOT: holdsAny };
  return holdsAny;
}

/** projectWhere matches keys of any, or none, of the projects, counting an organization key as in none */
function projectWhere(condition: OptionsCondition): Prisma.ApiKeyWhereInput {
  if (condition.operator === "none of") {
    return {
      OR: [{ projectId: null }, { projectId: { notIn: condition.value } }],
    };
  }
  return { projectId: { in: condition.value } };
}

/** permissionRoleMatch resolves a role display name to its role, and an action to the role assignments that grant it */
function permissionRoleMatch(value: string): RoleMatch {
  const name = value.trim().toLowerCase();
  const role = apiKeyRoles.find(
    (candidate) => apiKeyRoleDisplay(candidate).name.toLowerCase() === name,
  );
  if (role) return { roles: [role], organizationAssignmentsOnly: false };
  const action = allActions.find(
    (candidate) => candidate.toLowerCase() === name,
  );
  if (!action) return { roles: [], organizationAssignmentsOnly: false };
  return {
    roles: getSystemRolesGranting(action),
    // a project-owned assignment binds only its role's project policies
    organizationAssignmentsOnly: organizationActions.has(action),
  };
}

/** anyRoleMatchWhere matches keys holding a role assignment that satisfies any of the matches */
function anyRoleMatchWhere(matches: RoleMatch[]): Prisma.ApiKeyWhereInput {
  const holds = matches
    .filter((match) => match.roles.length > 0)
    .map(roleMatchWhere);
  if (holds.length === 0) return matchNothing;
  return { OR: holds };
}

/** roleMatchWhere matches keys assigned one of the roles, on the organization when the match requires it */
function roleMatchWhere({
  roles,
  organizationAssignmentsOnly,
}: RoleMatch): Prisma.ApiKeyWhereInput {
  const holdsRole = { systemRole: { in: roles } };
  if (organizationAssignmentsOnly) {
    return { roleAssignments: { some: { ...holdsRole, projectId: null } } };
  }
  return { roleAssignments: { some: holdsRole } };
}

/** searchWhere matches the text in any listed field: name, key, user and project names, or a permission */
function searchWhere(text: string): Prisma.ApiKeyWhereInput {
  const contains = stringFilterToPrisma({
    column: "search",
    type: "string",
    operator: "contains",
    value: text,
  });
  return {
    OR: [
      ...searchedFields.map((field) => field.match(contains)),
      anyRoleMatchWhere(roleMatchesForText(text)),
    ],
  };
}

/** roleMatchesForText matches the roles whose display name contains the text, or the action it names */
function roleMatchesForText(text: string): RoleMatch[] {
  const needle = text.toLowerCase();
  const named = apiKeyRoles.filter((role) =>
    apiKeyRoleDisplay(role).name.toLowerCase().includes(needle),
  );
  return [
    { roles: named, organizationAssignmentsOnly: false },
    permissionRoleMatch(text),
  ];
}

/** holdsNoSecretKey reports whether a search text or filter carries no secret key */
function holdsNoSecretKey(value: unknown): boolean {
  return !JSON.stringify(value ?? "").includes(secretKeyPrefix);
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
export type ListApiKeysInput = Omit<ListApiKeysSchemaOutput, "page" | "limit"> &
  Partial<Pick<ListApiKeysSchemaOutput, "page" | "limit">> & {
    projectId?: string;
    includeGatewayKeys?: boolean;
  };

/** ListApiKeysSchemaOutput is a parsed ListApiKeysSchema input */
type ListApiKeysSchemaOutput = z.infer<typeof ListApiKeysSchema>;

/** ApiKeyListOrderBy is a listApiKeys sort column and direction */
type ApiKeyListOrderBy = NonNullable<ListApiKeysInput["orderBy"]>;

/** ApiKeyListOrderColumn is a column listApiKeys can sort by */
type ApiKeyListOrderColumn = (typeof apiKeyListOrderColumns)[number];

/** ApiKeyListRow is one key as the API key tables show it */
export type ApiKeyListRow = ReturnType<typeof toApiKeyListRow>;

/** TextCondition is a text or exact-value field filter */
type TextCondition = Extract<
  FilterState[number],
  { type: "string" } | { type: "stringOptions" }
>;

/** OptionsCondition is an exact-value field filter */
type OptionsCondition = Extract<FilterState[number], { type: "stringOptions" }>;

/** PermissionCondition is an exact-value permission filter */
type PermissionCondition = Extract<
  FilterState[number],
  { type: "stringOptions" }
>;

/** TextField matches a text field of a key, and lists the conditions under which it has no value */
type TextField = {
  match: (filter: Prisma.StringFilter) => Prisma.ApiKeyWhereInput;
  missing: Prisma.ApiKeyWhereInput[];
};

/** RoleMatch is a set of roles a key's assignment must hold, optionally only on the organization */
type RoleMatch = {
  roles: SystemRole[];
  organizationAssignmentsOnly: boolean;
};
