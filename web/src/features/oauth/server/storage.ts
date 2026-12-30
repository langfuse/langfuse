import { randomUUID } from "crypto";

import { type OAuthTokenType, prisma, Prisma } from "@langfuse/shared/src/db";
import { logger, recordIncrement } from "@langfuse/shared/src/server";
import Provider, {
  type Adapter,
  type AdapterFactory,
  type AdapterPayload,
  errors,
} from "oidc-provider";
import { z } from "zod";

import { auditLog } from "@/src/features/audit-logs/auditLog";

import { type ApiScope, GATEWAY_SCOPE } from "../scopes";
import { hashOAuthCredential } from "./utils";

type StoredRecord = { payload: Prisma.JsonValue; expiresAt: Date };

const expiresAfter = (seconds: number) => new Date(Date.now() + seconds * 1000);
const isLive = (row: StoredRecord) => row.expiresAt > new Date();
const toJson = (payload: AdapterPayload) => payload as Prisma.InputJsonValue;
const payloadOf = (row: StoredRecord) => row.payload as AdapterPayload;

/** livePayload reads a stored record back for the provider while it is live. */
const livePayload = (row: StoredRecord | null) =>
  row && isLive(row) ? payloadOf(row) : undefined;

/** withoutJti drops the token or code itself, which is never stored; credentialPayload puts it back as jti. */
const withoutJti = ({ jti: _jti, ...rest }: AdapterPayload) => rest;

/** credentialPayload reads a stored token or code back for the provider while it is live, and tells it whether it was used. */
function credentialPayload(
  row: (StoredRecord & { consumedAt: Date | null }) | null,
  jti: string,
): AdapterPayload | undefined {
  if (!row || !isLive(row)) return undefined;
  const payload = { ...payloadOf(row), jti };
  return row.consumedAt
    ? { ...payload, consumed: Math.floor(row.consumedAt.getTime() / 1000) }
    : payload;
}

const GrantBoundPayload = z.object({ grantId: z.string() });

/** grantIdOf reads the grant of a token or code, which the provider always issues within one. */
const grantIdOf = (payload: unknown) =>
  GrantBoundPayload.parse(payload).grantId;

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

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

/**
 * TTL_SECONDS is how long each kind of OAuth record lives, by the provider's
 * name for it. Every stored expiry is the time of writing plus this, and the
 * daily cleanup deletes a row once that has passed.
 */
export const TTL_SECONDS = {
  AccessToken: 60 * MINUTE,
  AuthorizationCode: 2 * MINUTE,
  Interaction: 10 * MINUTE,
  Session: 60 * MINUTE,
  Grant: 90 * DAY,
  RefreshToken: 30 * DAY,
};

/**
 * REFRESH_TOKEN_LEEWAY_MS is how long a rotated refresh token keeps working,
 * as Auth0's leeway does, so a client that refreshes twice at once or retries
 * a lost response keeps its connection. Any later reuse ends the grant.
 */
const REFRESH_TOKEN_LEEWAY_MS = 30 * 1000;

const withinLeeway = (consumedAt: Date | null) =>
  consumedAt !== null &&
  Date.now() - consumedAt.getTime() < REFRESH_TOKEN_LEEWAY_MS;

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
      expiresAt: expiresAfter(TTL_SECONDS.Grant),
    },
  });
  return id;
}

/** RevocationReason is why a connection ended, recorded with it. */
type RevocationReason =
  | "user"
  | "client"
  | "refresh_reuse"
  | "code_reuse"
  | "membership_removed"
  | "user_deleted";

type RevocationActor = { userId: string } | { apiKeyId: string };

const GRANT_RECORD_SELECT = {
  id: true,
  scopes: true,
  client: { select: { clientId: true } },
  organizationMembership: { select: { userId: true, orgId: true } },
} satisfies Prisma.OAuthGrantSelect;

/** providerRevocationReason is why the provider ends a grant: a reused code or refresh token at the token endpoint, or the client revoking a token. */
function providerRevocationReason(): RevocationReason {
  const oidc = Provider.ctx?.oidc;
  if (oidc?.route !== "token") return "client";
  return oidc.params?.grant_type === "authorization_code"
    ? "code_reuse"
    : "refresh_reuse";
}

/** recordRevocation audits and counts one ended connection; the actor defaults to the user who granted it. */
async function recordRevocation(
  grant: Prisma.OAuthGrantGetPayload<{ select: typeof GRANT_RECORD_SELECT }>,
  reason: RevocationReason,
  actor: RevocationActor | undefined,
  db: typeof prisma | Prisma.TransactionClient = prisma,
): Promise<void> {
  const { userId, orgId } = grant.organizationMembership;
  const clientId = grant.client.clientId;
  recordIncrement("langfuse.oauth.grant.revoked", 1, { reason });
  if (reason === "refresh_reuse" || reason === "code_reuse") {
    logger.warn("OAuth connection revoked for a reused credential", {
      grantId: grant.id,
      reason,
      clientId,
      userId,
      orgId,
    });
  }
  await auditLog(
    {
      ...(actor ?? { userId }),
      orgId,
      resourceType: "oauthGrant",
      resourceId: grant.id,
      action: "delete",
      before: { clientId, userId, scopes: grant.scopes },
      after: { reason },
    },
    db,
  );
}

/**
 * revokeGrant ends a connection: it is deleted with its tokens and recorded
 * once, by the call that deleted it.
 */
export async function revokeGrant(
  grantId: string,
  actor?: RevocationActor,
  reason: RevocationReason = actor ? "user" : providerRevocationReason(),
): Promise<void> {
  const grant = await prisma.oAuthGrant.findUnique({
    where: { id: grantId },
    select: GRANT_RECORD_SELECT,
  });
  if (!grant) return;
  const { count } = await prisma.oAuthGrant.deleteMany({
    where: { id: grantId },
  });
  if (count === 0) return;
  await recordRevocation(grant, reason, actor);
}

/**
 * recordEndingConnections records, within the transaction that removes a
 * member or a user, the connections that removal deletes by cascade.
 */
export async function recordEndingConnections(
  tx: Prisma.TransactionClient,
  member: { userId: string; orgId?: string },
  actor: RevocationActor,
  reason: "membership_removed" | "user_deleted",
): Promise<void> {
  const grants = await tx.oAuthGrant.findMany({
    where: { organizationMembership: member },
    select: GRANT_RECORD_SELECT,
  });
  for (const grant of grants) {
    await recordRevocation(grant, reason, actor, tx);
  }
}

/** Grants: createGrant made the row, with its organization membership, scopes and resources; the provider saves its copy into it. */
const grants: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload, expiresIn: number) {
    await prisma.oAuthGrant.update({
      where: { id },
      data: { payload: toJson(payload), expiresAt: expiresAfter(expiresIn) },
    });
  },
  async find(id) {
    return livePayload(await prisma.oAuthGrant.findUnique({ where: { id } }));
  },
  destroy: (id) => revokeGrant(id),
};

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
 * Clients: a built-in client is loaded as a public client, which the
 * provider's client defaults make a native PKCE client. Any other is known by
 * its metadata document, which the provider reads itself.
 */
const builtInClients: Adapter = {
  ...NOT_CALLED,
  async find(clientId) {
    const client = findBuiltInClient(clientId);
    if (!client) return undefined;
    return {
      client_id: client.clientId,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: "none",
    };
  },
};

/** saveToken stores a token under the hash of its value. */
async function saveToken(
  type: OAuthTokenType,
  id: string,
  payload: AdapterPayload,
  expiresIn: number,
): Promise<void> {
  try {
    await prisma.oAuthToken.create({
      data: {
        id: hashOAuthCredential(id),
        type,
        grantId: grantIdOf(payload),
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

async function findToken(id: string): Promise<AdapterPayload | undefined> {
  const token = await prisma.oAuthToken.findUnique({
    where: { id: hashOAuthCredential(id) },
  });
  return credentialPayload(token, id);
}

async function deleteToken(id: string): Promise<void> {
  await prisma.oAuthToken.deleteMany({
    where: { id: hashOAuthCredential(id) },
  });
}

/** findRefreshToken reads a refresh token back, still unused while within the leeway. */
async function findRefreshToken(
  id: string,
): Promise<AdapterPayload | undefined> {
  const token = await prisma.oAuthToken.findUnique({
    where: { id: hashOAuthCredential(id) },
  });
  return credentialPayload(
    token && withinLeeway(token.consumedAt)
      ? { ...token, consumedAt: null }
      : token,
    id,
  );
}

/**
 * consumeRefreshToken marks a refresh token used, conditionally, the first
 * time. Reuse after the leeway is replay, which ends the grant
 * (RFC 9700 §4.14.2). Used refresh tokens stay until they expire, so a reuse
 * is caught however late.
 */
async function consumeRefreshToken(id: string): Promise<void> {
  const tokenId = hashOAuthCredential(id);
  const { count } = await prisma.oAuthToken.updateMany({
    where: { id: tokenId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (count > 0) return;
  const token = await prisma.oAuthToken.findUnique({
    where: { id: tokenId },
    select: { grantId: true, consumedAt: true },
  });
  if (token && withinLeeway(token.consumedAt)) {
    recordIncrement("langfuse.oauth.refresh_token.reused_within_leeway");
    logger.info("OAuth refresh token reused within the leeway", {
      grantId: token.grantId,
      consumedAt: token.consumedAt,
    });
    return;
  }
  if (token) await revokeGrant(token.grantId, undefined, "refresh_reuse");
  throw new errors.InvalidGrant("RefreshToken was already used");
}

const accessTokens: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload, expiresIn: number) {
    await saveToken("ACCESS", id, payload, expiresIn);
  },
  find: findToken,
  destroy: deleteToken,
  revokeByGrantId: (grantId) => revokeGrant(grantId),
};

const refreshTokens: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload, expiresIn: number) {
    await saveToken("REFRESH", id, payload, expiresIn);
    await prisma.oAuthGrant.updateMany({
      where: { id: grantIdOf(payload) },
      data: { lastUsedAt: new Date() },
    });
  },
  find: findRefreshToken,
  consume: consumeRefreshToken,
  destroy: deleteToken,
  revokeByGrantId: (grantId) => revokeGrant(grantId),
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
  const code = await prisma.oAuthFlowState.findUnique({
    where: { kind_id: key },
    select: { payload: true },
  });
  if (code) await revokeGrant(grantIdOf(code.payload), undefined, "code_reuse");
  throw new errors.InvalidGrant("AuthorizationCode was already used");
}

/** Authorization codes live beside the flow state for their minute, under the hash of their value. */
const authorizationCodes: Adapter = {
  ...NOT_CALLED,
  async upsert(id, payload, expiresIn: number) {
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
    return credentialPayload(code, id);
  },
  consume: consumeCode,
  revokeByGrantId: (grantId) => revokeGrant(grantId),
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
      return livePayload(row);
    },
    async findByUid(uid) {
      const row = await prisma.oAuthFlowState.findFirst({
        where: { kind, uid },
      });
      return livePayload(row);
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
