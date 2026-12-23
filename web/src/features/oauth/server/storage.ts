import { randomUUID } from "crypto";

import {
  type OAuthToken,
  type OAuthTokenType,
  prisma,
  Prisma,
} from "@langfuse/shared/src/db";
import {
  type Adapter,
  type AdapterFactory,
  type AdapterPayload,
  type ClientMetadata,
  errors,
} from "oidc-provider";

import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { auditLog } from "@/src/features/audit-logs/auditLog";

import { type ApiScope, GATEWAY_SCOPE } from "../scopes";
import { hashOAuthCredential } from "./utils";

export const GRANT_TTL_SECONDS = 365 * 24 * 60 * 60;

/** ResourceScopes are scopes per API, keyed by the API's resource indicator. */
export type ResourceScopes = Record<string, string[]>;

/** scopesOf lists every API's scopes once. */
export function scopesOf(resourceScopes: ResourceScopes): string[] {
  return [...new Set(Object.values(resourceScopes).flat())];
}

/**
 * createGrant records a connection before the authorization server saves its
 * own copy of it: the provider only knows the user and the client, the grant
 * row also binds the organization membership.
 */
export async function createGrant(params: {
  clientRowId: string;
  orgMembershipId: string;
  resourceScopes: ResourceScopes;
}): Promise<string> {
  const id = randomUUID();
  await prisma.oAuthGrant.create({
    data: {
      id,
      clientId: params.clientRowId,
      orgMembershipId: params.orgMembershipId,
      scopes: scopesOf(params.resourceScopes),
      resources: Object.keys(params.resourceScopes),
      payload: {},
      expiresAt: new Date(Date.now() + GRANT_TTL_SECONDS * 1000),
    },
  });
  return id;
}

/**
 * revokeGrant ends a connection: it is deleted with its tokens, the gateway
 * forgets the access tokens it cached, and it is audited once, by the call
 * that deleted it. The actor defaults to the user who granted it, as when the
 * client revokes it or reuses a token. Returns whether there was a grant to
 * revoke.
 */
export async function revokeGrant(
  grantId: string,
  actor?: { userId: string } | { apiKeyId: string },
): Promise<boolean> {
  const grant = await prisma.oAuthGrant.findUnique({
    where: { id: grantId },
    select: {
      scopes: true,
      client: { select: { clientId: true } },
      organizationMembership: { select: { userId: true, orgId: true } },
      tokens: { where: { type: "ACCESS" }, select: { id: true } },
    },
  });
  if (!grant) return false;
  const { count } = await prisma.oAuthGrant.deleteMany({
    where: { id: grantId },
  });
  if (count === 0) return false;
  await Promise.all(
    grant.tokens.map(({ id }) => invalidateGatewayResolveCacheForApiKey(id)),
  );
  const { userId, orgId } = grant.organizationMembership;
  await auditLog({
    ...(actor ?? { userId }),
    orgId,
    resourceType: "oauthGrant",
    resourceId: grantId,
    action: "delete",
    before: { clientId: grant.client.clientId, userId, scopes: grant.scopes },
  });
  return true;
}

type BuiltInClient = {
  clientId: string;
  name: string;
  redirectUris: string[];
  /** allowedScopes are the most a grant to the client may hold. */
  allowedScopes: ApiScope[];
};

/**
 * BUILT_IN_CLIENTS are Langfuse's own applications, defined here rather than
 * registered, so every instance knows them. Their oauth_clients row only
 * anchors grants; the provider reads their metadata from this list.
 */
const BUILT_IN_CLIENTS: readonly BuiltInClient[] = [
  {
    // Credential helpers that sign in to the AI gateway as the user.
    clientId: "langfuse-ai-gateway",
    name: "Langfuse AI gateway",
    // Native loopback callbacks match on any port (RFC 8252 §7.3).
    redirectUris: ["http://127.0.0.1/callback"],
    allowedScopes: [GATEWAY_SCOPE],
  },
];

export function findBuiltInClient(clientId: string): BuiltInClient | undefined {
  return BUILT_IN_CLIENTS.find((client) => client.clientId === clientId);
}

/**
 * findClientMetadata loads a built-in client as a public client; the
 * provider's client defaults make it a native PKCE client. Other clients are
 * known by their metadata document, which the provider always reads itself.
 */
function findClientMetadata(clientId: string): ClientMetadata | undefined {
  const client = findBuiltInClient(clientId);
  if (!client) return undefined;
  return {
    client_id: client.clientId,
    client_name: client.name,
    redirect_uris: client.redirectUris,
    token_endpoint_auth_method: "none",
  };
}

/**
 * A used-up refresh token presented again this soon is a client retrying a
 * refresh whose response it lost, not a replay, so it may rotate once more.
 * @internal
 */
export const REFRESH_RETRY_GRACE_MS = 60 * 1000;

/** GrantBoundPayload is how the provider saves tokens and codes: always within a grant. */
type GrantBoundPayload = AdapterPayload & { grantId: string };

const expiresAfter = (seconds: number) => new Date(Date.now() + seconds * 1000);
const isLive = (row: { expiresAt: Date }) => row.expiresAt > new Date();
const epochSeconds = (date: Date) => Math.floor(date.getTime() / 1000);
const toJson = (payload: AdapterPayload) => payload as Prisma.InputJsonValue;
const payloadOf = (row: { payload: Prisma.JsonValue }) =>
  row.payload as AdapterPayload;

/** withoutJti drops the token or code itself, which is never stored; find() puts it back as jti. */
const withoutJti = ({ jti: _jti, ...rest }: AdapterPayload) => rest;

async function endGrant(grantId: string): Promise<void> {
  await revokeGrant(grantId);
}

async function notCalled(): Promise<never> {
  throw new Error("The OAuth provider is configured not to call this");
}

/** NOT_CALLED answers what the provider, as configured, never asks of a kind of state. */
const NOT_CALLED: Adapter = {
  upsert: notCalled,
  find: notCalled,
  findByUid: notCalled,
  findByUserCode: notCalled,
  consume: notCalled,
  destroy: notCalled,
  revokeByGrantId: notCalled,
};

/** Clients are built in or known by their metadata document, which the provider reads itself. */
const builtInClients: Adapter = {
  ...NOT_CALLED,
  find: async (clientId) => findClientMetadata(clientId),
};

/** Grants: the consent decision created the row, with its organization membership, scopes and resources. */
const grants: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload, expiresIn: number) {
    await prisma.oAuthGrant.update({
      where: { id },
      data: { payload: toJson(payload), expiresAt: expiresAfter(expiresIn) },
    });
  },
  async find(id) {
    const grant = await prisma.oAuthGrant.findUnique({ where: { id } });
    return grant && isLive(grant) ? payloadOf(grant) : undefined;
  },
  destroy: endGrant,
};

/** saveToken stores a token under the hash of its value. */
async function saveToken(
  type: OAuthTokenType,
  id: string,
  payload: GrantBoundPayload,
  expiresIn: number,
): Promise<void> {
  try {
    await prisma.oAuthToken.create({
      data: {
        id: hashOAuthCredential(id),
        type,
        grantId: payload.grantId,
        resource: typeof payload.aud === "string" ? payload.aud : null,
        scopes: payload.scope?.split(" ").filter(Boolean) ?? [],
        payload: toJson(withoutJti(payload)),
        expiresAt: expiresAfter(expiresIn),
      },
    });
  } catch (error) {
    // The grant ended, say by a disconnect, while the token was issued.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    ) {
      throw new errors.InvalidGrant("grant is no longer valid");
    }
    throw error;
  }
}

const retryGraceStart = () => new Date(Date.now() - REFRESH_RETRY_GRACE_MS);

/** hasRetry reports whether a used refresh token still has its one retry. */
const hasRetry = (token: Pick<OAuthToken, "consumedAt" | "retriedAt">) =>
  token.retriedAt === null &&
  token.consumedAt !== null &&
  token.consumedAt > retryGraceStart();

/** findToken reads a live token. A used one reads as unused while it has its retry, so the provider rotates it again. */
async function findToken(id: string): Promise<AdapterPayload | undefined> {
  const token = await prisma.oAuthToken.findUnique({
    where: { id: hashOAuthCredential(id) },
  });
  if (!token || !isLive(token)) return undefined;
  const payload = { ...payloadOf(token), jti: id };
  return token.consumedAt && !hasRetry(token)
    ? { ...payload, consumed: epochSeconds(token.consumedAt) }
    : payload;
}

async function deleteToken(id: string): Promise<void> {
  await prisma.oAuthToken.deleteMany({
    where: { id: hashOAuthCredential(id) },
  });
}

/**
 * recordRefresh notes the grant's use and drops its expired tokens. Used
 * refresh tokens stay until they expire, so presenting one again ends the
 * grant however late.
 */
async function recordRefresh(grantId: string): Promise<void> {
  const now = new Date();
  await Promise.all([
    prisma.oAuthGrant.updateMany({
      where: { id: grantId },
      data: { lastUsedAt: now },
    }),
    prisma.oAuthToken.deleteMany({
      where: { grantId, expiresAt: { lt: now } },
    }),
  ]);
}

/** markUsed marks an unused token used, and reports whether it was unused. */
async function markUsed(recordId: string): Promise<boolean> {
  const { count } = await prisma.oAuthToken.updateMany({
    where: { id: recordId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  return count > 0;
}

/**
 * endFirstRotation ends what the first use of a retried refresh token issued,
 * which the client never received, so the retry leaves one live token chain.
 * Its access tokens are deleted; its refresh token is kept as used, so whoever
 * presents it later ends the grant. Returns the deleted access tokens, or null
 * when that refresh token was already used: the first answer did arrive, and
 * the retry is replay.
 */
async function endFirstRotation(
  tx: Prisma.TransactionClient,
  used: { id: string; grantId: string; usedAt: Date },
): Promise<string[] | null> {
  const issued = await tx.oAuthToken.findMany({
    where: {
      grantId: used.grantId,
      // Another instance's clock may have stamped the used token's creation later.
      id: { not: used.id },
      createdAt: { gte: used.usedAt },
    },
    select: { id: true, type: true },
  });
  const idsOf = (type: OAuthTokenType) =>
    issued.filter((token) => token.type === type).map((token) => token.id);
  const refreshTokens = idsOf("REFRESH");
  const now = new Date();
  const { count } = await tx.oAuthToken.updateMany({
    where: { id: { in: refreshTokens }, consumedAt: null },
    data: { consumedAt: now, retriedAt: now },
  });
  if (count < refreshTokens.length) return null;
  const accessTokens = idsOf("ACCESS");
  await tx.oAuthToken.deleteMany({ where: { id: { in: accessTokens } } });
  return accessTokens;
}

/**
 * retry takes a used refresh token's one retry, while the grace window is
 * open, and ends what its first use issued. Returns the access tokens it
 * ended, or null when the token has no retry left or the retry is replay.
 */
function retry(recordId: string): Promise<string[] | null> {
  return prisma.$transaction(async (tx) => {
    const [used] = await tx.oAuthToken.updateManyAndReturn({
      where: {
        id: recordId,
        retriedAt: null,
        consumedAt: { gt: retryGraceStart() },
      },
      data: { retriedAt: new Date() },
      select: { grantId: true, consumedAt: true },
    });
    return used?.consumedAt
      ? endFirstRotation(tx, {
          id: recordId,
          grantId: used.grantId,
          usedAt: used.consumedAt,
        })
      : null;
  });
}

/** endGrantOfToken ends the grant of a token that is still stored. */
async function endGrantOfToken(recordId: string): Promise<void> {
  const token = await prisma.oAuthToken.findUnique({
    where: { id: recordId },
    select: { grantId: true },
  });
  if (token) await revokeGrant(token.grantId);
}

/**
 * consumeRefreshToken marks a refresh token used, conditionally, so that two
 * requests presenting it at once cannot both use it. It gets one retry
 * within the grace window; any other reuse is replay, which ends the grant
 * (RFC 9700 §4.14.2), as the provider does when a used token comes back later.
 */
async function consumeRefreshToken(id: string): Promise<void> {
  const recordId = hashOAuthCredential(id);
  if (await markUsed(recordId)) return;
  const endedAccessTokens = await retry(recordId);
  if (endedAccessTokens) {
    await Promise.all(
      endedAccessTokens.map(invalidateGatewayResolveCacheForApiKey),
    );
    return;
  }
  await endGrantOfToken(recordId);
  throw new errors.InvalidGrant("RefreshToken was already used");
}

/** Access tokens: deleting one also drops the AI gateway's cached copy. */
const accessTokens: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload: GrantBoundPayload, expiresIn: number) {
    await saveToken("ACCESS", id, payload, expiresIn);
  },
  find: findToken,
  async destroy(id) {
    await deleteToken(id);
    await invalidateGatewayResolveCacheForApiKey(hashOAuthCredential(id));
  },
  revokeByGrantId: endGrant,
};

const refreshTokens: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload: GrantBoundPayload, expiresIn: number) {
    await saveToken("REFRESH", id, payload, expiresIn);
    await recordRefresh(payload.grantId);
  },
  find: findToken,
  consume: consumeRefreshToken,
  destroy: deleteToken,
  revokeByGrantId: endGrant,
};

const AUTHORIZATION_CODE = "AuthorizationCode";

const codeKey = (id: string) => ({
  kind: AUTHORIZATION_CODE,
  id: hashOAuthCredential(id),
});

/** consumeCode marks a code used, conditionally, so that two exchanges at once cannot both redeem it; the second ends the grant. */
async function consumeCode(id: string): Promise<void> {
  const key = codeKey(id);
  const { count } = await prisma.oAuthFlowState.updateMany({
    where: { ...key, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (count > 0) return;
  const code = await prisma.oAuthFlowState.findUniqueOrThrow({
    where: { kind_id: key },
    select: { payload: true },
  });
  await revokeGrant((code.payload as GrantBoundPayload).grantId);
  throw new errors.InvalidGrant("AuthorizationCode was already used");
}

/** Authorization codes live beside the flow state for their minute, under the hash of their value. */
const authorizationCodes: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload: GrantBoundPayload, expiresIn: number) {
    await prisma.oAuthFlowState.create({
      data: {
        ...codeKey(id),
        payload: toJson(withoutJti(payload)),
        expiresAt: expiresAfter(expiresIn),
      },
    });
  },
  async find(id) {
    const code = await prisma.oAuthFlowState.findUnique({
      where: { kind_id: codeKey(id) },
    });
    if (!code || !isLive(code)) return undefined;
    const payload = { ...payloadOf(code), jti: id };
    return code.consumedAt
      ? { ...payload, consumed: epochSeconds(code.consumedAt) }
      : payload;
  },
  consume: consumeCode,
  revokeByGrantId: endGrant,
};

/** flowState keeps what a sign-in needs for minutes: its interaction and the browser's session. */
function flowState(kind: string): Adapter {
  const key = (id: string) => ({ kind_id: { kind, id } });
  return {
    ...NOT_CALLED,
    async upsert(id, payload, expiresIn: number) {
      const data = {
        uid: payload.uid ?? null,
        payload: toJson(payload),
        expiresAt: expiresAfter(expiresIn),
      };
      await prisma.oAuthFlowState.upsert({
        where: key(id),
        create: { kind, id, ...data },
        update: data,
      });
    },
    async find(id) {
      const row = await prisma.oAuthFlowState.findUnique({ where: key(id) });
      return row && isLive(row) ? payloadOf(row) : undefined;
    },
    async findByUid(uid) {
      const row = await prisma.oAuthFlowState.findFirst({
        where: { kind, uid },
      });
      return row && isLive(row) ? payloadOf(row) : undefined;
    },
    async destroy(id) {
      await prisma.oAuthFlowState.deleteMany({ where: { kind, id } });
    },
  };
}

/**
 * PrismaOidcAdapter stores the authorization server's state in typed tables:
 * grants and tokens, keyed by a hash of the token, and short-lived flow state,
 * where authorization codes are hashed too. Nothing registers a client
 * through it.
 */
export const PrismaOidcAdapter: AdapterFactory = (name) => {
  switch (name) {
    case "Client":
      return builtInClients;
    case "Grant":
      return grants;
    case "AccessToken":
      return accessTokens;
    case "RefreshToken":
      return refreshTokens;
    case AUTHORIZATION_CODE:
      return authorizationCodes;
    default:
      return flowState(name);
  }
};
