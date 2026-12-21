import { PrismaClient, ApiKeyScope, type Prisma } from "@prisma/client";
import { compare, hash } from "bcryptjs";
import { randomUUID } from "crypto";
import * as crypto from "crypto";
import { env } from "../../env";
import {
  ApiKeyId,
  hasApiKeyKind,
  hasProjectKind,
  OrganizationId,
  ProjectId,
  SystemRoleId,
  untag,
  type OwnerId,
  type RoleAssignment,
  type RoleId,
  type TenantId,
  type UserId,
} from "../../features/rbac/types";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { publicKeyPrefix, secretKeyPrefix } from "../../constants";
import { assignRole } from "../../features/rbac/roleAssignmentService";
import { afterCommit, withTransaction } from "../utils/withTransaction";
import { invalidateCachedApiKeys } from "./invalidateApiKeys";

/** orgBoundApiKeyScopes are the scopes of keys that belong to an organization through their orgId. */
export const orgBoundApiKeyScopes: ApiKeyScope[] = ["ORGANIZATION", "USER"];

/** redactApiKey masks an API key to its last four characters, keeping only a Langfuse prefix: `sk-lf-...abcd`, `...abcd`. */
export function redactApiKey(value: string): string {
  const prefix = value.startsWith(secretKeyPrefix) ? secretKeyPrefix : "";
  return `${prefix}...${value.slice(-4)}`;
}

const secretKeyPattern = new RegExp(`${secretKeyPrefix}[A-Za-z0-9_-]+`, "g");

/** redactLangfuseSecretKeys masks every Langfuse secret key in a text, so it can be logged or attached to a span. */
export function redactLangfuseSecretKeys(value: string): string {
  return value.replace(secretKeyPattern, redactApiKey);
}

const MAX_LOGGED_PUBLIC_KEY_LENGTH = 64;

/** formatSubmittedPublicKeyForLog masks values without a pk-lf- prefix and sanitizes untrusted input for logging. */
export function formatSubmittedPublicKeyForLog(value: string): string {
  let formatted: string;
  if (value.startsWith(publicKeyPrefix)) formatted = value;
  else if (value.length < 12) formatted = "****";
  else formatted = redactApiKey(value);

  return JSON.stringify(
    formatted
      .slice(0, MAX_LOGGED_PUBLIC_KEY_LENGTH)
      .replace(/[^\x20-\x7e]/g, "\uFFFD"),
  );
}

/** hashSecretKey produces the legacy bcrypt form of keys created before the fast hash; verification backfills their fast hash on first use. */
export async function hashSecretKey(key: string) {
  const hashedKey = await hash(key, 11);
  return hashedKey;
}

/**
 * createLegacySecretKeyPlaceholder fills the legacy bcrypt column
 * (hashedSecretKey) of a new key. New keys verify only through their fast
 * hash, so the column holds a unique non-secret value that no bcrypt
 * comparison matches.
 */
export function createLegacySecretKeyPlaceholder(): string {
  return `unused:${randomUUID()}`;
}

export async function generateKeySet() {
  return {
    pk: `${publicKeyPrefix}${randomUUID()}`,
    sk: `${secretKeyPrefix}${randomUUID()}`,
  };
}

export async function verifySecretKey(key: string, hashedKey: string) {
  const isValid = await compare(key, hashedKey);
  return isValid;
}

export function createShaHash(privateKey: string, salt: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(privateKey)
    .update(crypto.createHash("sha256").update(salt, "utf8").digest("hex"))
    .digest("hex");

  return hash;
}

/** createApiKey creates a new api key */
export async function createApiKey(
  prisma: PrismaClient | Prisma.TransactionClient,
  opts: {
    tenant: TenantId;
    scope: OrganizationId | ProjectId | UserId;
    role: RoleId;
    createdBy: ApiKeyId | UserId | "system";
    name?: string;
    expiresAt?: Date | null;
    isInAppAgentKey?: boolean;
    predefinedKeys?: { secretKey: string; publicKey: string };
  },
): Promise<{
  id: string;
  createdAt: Date;
  note: string | null;
  publicKey: string;
  displaySecretKey: string;
  secretKey: string;
}> {
  const apiKeyParams = validateApiKeyParams(opts);
  const { secretKey, ...keyMaterialParams } = await generateKeyMaterial(opts);

  const apiKey = await withTransaction(prisma, async (tx) => {
    const apiKey = await tx.apiKey.create({
      data: { ...apiKeyParams, ...keyMaterialParams },
    });
    await assignRole(tx, {
      tenantId: opts.tenant,
      principalId: ApiKeyId(apiKey.id),
      roleId: opts.role,
      ownerId: toOwnerId(opts),
      tags: [],
    });
    return apiKey;
  });
  return {
    id: apiKey.id,
    createdAt: apiKey.createdAt,
    note: apiKey.note,
    publicKey: apiKey.publicKey,
    displaySecretKey: apiKey.displaySecretKey,
    secretKey,
  };
}

/** validateApiKeyParams provides the validated non-secret columns for api key creation */
function validateApiKeyParams(opts: {
  tenant: TenantId;
  scope: OrganizationId | ProjectId | UserId;
  createdBy: ApiKeyId | UserId | "system";
  name?: string;
  expiresAt?: Date | null;
  isInAppAgentKey?: boolean;
}): Omit<
  Prisma.ApiKeyUncheckedCreateInput,
  "publicKey" | "hashedSecretKey" | "fastHashedSecretKey" | "displaySecretKey"
> {
  return {
    note: opts.name,
    ...scopeColumns(opts.tenant, opts.scope),
    ...creatorColumns(opts.createdBy),
    expiresAt: opts.expiresAt ?? null,
    isInAppAgentKey: opts.isInAppAgentKey ?? false,
  };
}

/** scopeColumns provides scope columns for api key creation */
function scopeColumns(
  tenant: TenantId,
  scope: OrganizationId | ProjectId | UserId,
): Pick<
  Prisma.ApiKeyUncheckedCreateInput,
  "orgId" | "projectId" | "userId" | "scope"
> {
  if (hasUserScope(scope)) {
    return {
      orgId: untag(tenant),
      userId: untag(scope),
      scope: "USER",
    };
  }
  if (hasProjectKind(scope)) {
    return { projectId: untag(scope), scope: "PROJECT" };
  }
  return { orgId: untag(scope), scope: "ORGANIZATION" };
}

/** creatorColumns maps a key's creator to its api-key columns; "system" records none. */
function creatorColumns(
  createdBy: ApiKeyId | UserId | "system",
): Pick<
  Prisma.ApiKeyUncheckedCreateInput,
  "createdByApiKeyId" | "createdByUserId"
> {
  if (createdBy === "system") return {};
  return hasApiKeyKind(createdBy)
    ? { createdByApiKeyId: untag(createdBy) }
    : { createdByUserId: untag(createdBy) };
}

/** generateKeyMaterial provides the key columns and plaintext secret for api key creation */
async function generateKeyMaterial({
  predefinedKeys,
}: {
  predefinedKeys?: { secretKey: string; publicKey: string };
}): Promise<
  Pick<
    Prisma.ApiKeyUncheckedCreateInput,
    "publicKey" | "hashedSecretKey" | "fastHashedSecretKey" | "displaySecretKey"
  > & { secretKey: string }
> {
  const salt = env.SALT;
  if (!salt) {
    throw new Error("SALT is not set");
  }

  let keys = predefinedKeys;
  if (!keys) {
    const { pk, sk } = await generateKeySet();
    keys = { publicKey: pk, secretKey: sk };
  }
  if (!keys.publicKey.startsWith(publicKeyPrefix)) {
    throw new InvalidRequestError(
      `Public keys must start with '${publicKeyPrefix}'`,
    );
  }
  if (!keys.secretKey.startsWith(secretKeyPrefix)) {
    throw new InvalidRequestError(
      `Secret keys must start with '${secretKeyPrefix}'`,
    );
  }
  return {
    publicKey: keys.publicKey,
    hashedSecretKey: createLegacySecretKeyPlaceholder(),
    fastHashedSecretKey: createShaHash(keys.secretKey, salt),
    displaySecretKey: redactApiKey(keys.secretKey),
    secretKey: keys.secretKey,
  };
}

/** toOwnerId provides the role assignment owner for an api key's scope */
function toOwnerId({
  tenant,
  scope,
}: {
  tenant: TenantId;
  scope: OrganizationId | ProjectId | UserId;
}): OwnerId {
  if (hasUserScope(scope)) return tenant;
  return scope;
}

/** hasUserScope narrows an api key's scope to a user. */
function hasUserScope(
  scope: OrganizationId | ProjectId | UserId,
): scope is UserId {
  return scope.startsWith("user/");
}

/**
 * getApiKeyRoles share-locks an api key and returns the legacy role assignment its scope implies in its current org.
 * @deprecated RoleAssignment backfill will be removed in the next major version.
 */
export async function getApiKeyRoles(
  tx: Prisma.TransactionClient,
  { apiKeyId }: { apiKeyId: string },
): Promise<Omit<RoleAssignment, "id" | "createdAt" | "updatedAt">[]> {
  const keys = await tx.$queryRaw<
    { scope: ApiKeyScope; orgId: string; projectId: string | null }[]
  >`
    SELECT k.scope, COALESCE(p.org_id, k.organization_id) AS "orgId", k.project_id AS "projectId"
    FROM api_keys k
    LEFT JOIN projects p ON p.id = k.project_id
    WHERE k.id = ${apiKeyId}
    FOR SHARE OF k
  `;
  return keys.map((key) => apiKeyRole({ ...key, apiKeyId }));
}

/** apiKeyRole maps an api key to the legacy role assignment its scope implies. */
function apiKeyRole({
  apiKeyId,
  scope,
  orgId,
  projectId,
}: {
  apiKeyId: string;
  scope: ApiKeyScope;
  orgId: string;
  projectId: string | null;
}): Omit<RoleAssignment, "id" | "createdAt" | "updatedAt"> {
  const principal = {
    tenantId: OrganizationId(orgId),
    principalId: ApiKeyId(apiKeyId),
    tags: [],
  };
  if (scope === "PROJECT" && projectId !== null) {
    return {
      ...principal,
      ownerId: ProjectId(projectId),
      roleId: SystemRoleId("LEGACY_PROJECT_API_KEY"),
    };
  }
  return {
    ...principal,
    ownerId: OrganizationId(orgId),
    roleId: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
  };
}

/** findApiKeys returns the api keys the params select, with every field an audit record may hold and hashedSecretKey left out */
export async function findApiKeys(
  prisma: PrismaClient | Prisma.TransactionClient,
  params: FindApiKeysParams,
) {
  return prisma.apiKey.findMany({
    where: toWhere(params),
    select: {
      id: true,
      publicKey: true,
      displaySecretKey: true,
      fastHashedSecretKey: true,
      note: true,
      scope: true,
      orgId: true,
      projectId: true,
      userId: true,
      isInAppAgentKey: true,
      createdAt: true,
      expiresAt: true,
      lastUsedAt: true,
      createdByUserId: true,
      createdByApiKeyId: true,
      gatewayAssociation: { select: { metadata: true } },
      // project keys carry no orgId of their own
      project: { select: { orgId: true } },
    },
  });
}

/** deleteApiKeys deletes the api keys by id and invalidates their cache entries once the delete commits */
export async function deleteApiKeys(
  prisma: PrismaClient | Prisma.TransactionClient,
  apiKeys: DeletedApiKey[],
) {
  if (apiKeys.length === 0) return;
  await withTransaction(prisma, async (tx) => {
    await tx.apiKey.deleteMany({
      where: { id: { in: apiKeys.map((apiKey) => apiKey.id) } },
    });
    afterCommit(tx, () => invalidateCachedApiKeys(apiKeys));
  });
}

/** findAndDeleteApiKeys deletes the api keys the params select and returns them */
export async function findAndDeleteApiKeys(
  prisma: PrismaClient | Prisma.TransactionClient,
  params: FindApiKeysParams,
) {
  return withTransaction(prisma, async (tx) => {
    const apiKeys = await findApiKeys(tx, params);
    // by id, so a key created concurrently in scope survives
    await deleteApiKeys(tx, apiKeys);
    return apiKeys;
  });
}

/** toWhere filters the api keys the params select */
function toWhere(params: FindApiKeysParams): Prisma.ApiKeyWhereInput {
  const { scope, isGatewayKey, ...selection } = params;
  return {
    ...selectionWhere(selection),
    ...(scope && { scope }),
    ...(isGatewayKey && { gatewayAssociation: { isNot: null } }),
  };
}

/** selectionWhere filters the api keys a selection names */
function selectionWhere(selection: ApiKeySelection): Prisma.ApiKeyWhereInput {
  if ("projectIds" in selection) {
    return { projectId: { in: selection.projectIds } };
  }
  if ("inOrg" in selection) {
    const { inOrg, ...rest } = selection;
    return { ...rest, OR: [{ orgId: inOrg }, { project: { orgId: inOrg } }] };
  }
  return selection;
}

/** FindApiKeysParams selects api keys, optionally only those of one scope or with a gateway association */
export type FindApiKeysParams = ApiKeySelection & {
  scope?: ApiKeyScope;
  isGatewayKey?: boolean;
};

/** ApiKeySelection selects one api key, the keys of one or several projects, or a user's keys, optionally in one organization */
type ApiKeySelection =
  // a lookup by id names the project or organization the key must belong to
  | ({ id: string; isInAppAgentKey: boolean } & (
      | { projectId: string }
      | { orgId: string }
      // inOrg also matches the keys of the organization's projects
      | { inOrg: string }
    ))
  | { projectId: string }
  | { projectIds: string[] }
  | { userId: string; orgId?: string; id?: string };

/** DeletedApiKey is the api key fields a delete and its cache invalidation need */
type DeletedApiKey = Pick<
  Prisma.ApiKeyGetPayload<object>,
  "id" | "fastHashedSecretKey" | "publicKey"
>;
