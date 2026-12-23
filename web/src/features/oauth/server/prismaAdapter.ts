import { prisma, type Prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { type Adapter, type AdapterPayload, errors } from "oidc-provider";

import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";

import { findClientMetadata } from "./clients";
import { hashOAuthCredential as tokenRecordId } from "./config";
import { revokeGrant } from "./grants";

const TOKEN_TYPES = { AccessToken: "ACCESS", RefreshToken: "REFRESH" } as const;
type TokenModel = keyof typeof TOKEN_TYPES;

/**
 * A used-up refresh token presented again this soon is a client retrying a
 * refresh whose response it lost, not a replay, so it may rotate once more.
 * @internal
 */
export const REFRESH_RETRY_GRACE_MS = 60 * 1000;

const isTokenModel = (model: string): model is TokenModel =>
  Object.hasOwn(TOKEN_TYPES, model);

const isForeignKeyViolation = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "P2003";

const epochSeconds = (date: Date) => Math.floor(date.getTime() / 1000);

const isLive = (row: { expiresAt: Date }) => row.expiresAt > new Date();

const retryGraceStart = () => new Date(Date.now() - REFRESH_RETRY_GRACE_MS);

/** mayRetry reports whether a used refresh token still has its one retry. */
const mayRetry = (token: { consumedAt: Date | null; retriedAt: Date | null }) =>
  token.consumedAt !== null &&
  token.retriedAt === null &&
  token.consumedAt > retryGraceStart();

/** withoutJti drops the token or code itself, which is never stored; find() puts it back as jti. */
const withoutJti = ({ jti: _jti, ...rest }: AdapterPayload) => rest;

/** FLOW_STATE_PRUNE_BATCH bounds the expired flow state one sign-in deletes. */
const FLOW_STATE_PRUNE_BATCH = 500;

/**
 * pruneExpiredFlowState deletes a batch of expired flow state on each new
 * sign-in, skipping rows another sign-in is deleting. It never fails the
 * sign-in; the worker's daily OAuth cleanup deletes whatever is left.
 */
async function pruneExpiredFlowState(): Promise<void> {
  try {
    await prisma.$executeRaw`
      DELETE FROM oauth_flow_state WHERE (kind, id) IN (
        SELECT kind, id FROM oauth_flow_state
        WHERE expires_at < (${new Date()} AT TIME ZONE 'UTC')
        LIMIT ${FLOW_STATE_PRUNE_BATCH}
        FOR UPDATE SKIP LOCKED
      )`;
  } catch (error) {
    logger.warn("Failed to prune expired OAuth flow state", error);
  }
}

/**
 * endFirstRotation ends what the first use of a retried refresh token issued,
 * which the client never received, so the retry leaves one live token chain.
 * Its access tokens are deleted; its refresh token is kept as used, so whoever
 * presents it later ends the grant. If that refresh token was already used,
 * the first answer did arrive and the retry is replay.
 */
async function endFirstRotation(
  tx: Prisma.TransactionClient,
  recordId: string,
): Promise<{
  grantId: string;
  replayed: boolean;
  endedAccessTokens: string[];
}> {
  const used = await tx.oAuthToken.findUniqueOrThrow({
    where: { id: recordId },
    select: { grantId: true, consumedAt: true },
  });
  const issued = await tx.oAuthToken.findMany({
    where: {
      grantId: used.grantId,
      id: { not: recordId },
      createdAt: { gte: used.consumedAt ?? new Date() },
    },
    select: { id: true, type: true, consumedAt: true },
  });
  const grantId = used.grantId;
  if (issued.some((token) => token.type === "REFRESH" && token.consumedAt)) {
    return { grantId, replayed: true, endedAccessTokens: [] };
  }
  const accessTokens = issued
    .filter((token) => token.type === "ACCESS")
    .map((token) => token.id);
  const refreshTokens = issued
    .filter((token) => token.type === "REFRESH")
    .map((token) => token.id);
  const now = new Date();
  // Only unused: if one was used since it was read, the answer did arrive.
  const { count } = await tx.oAuthToken.updateMany({
    where: { id: { in: refreshTokens }, consumedAt: null },
    data: { consumedAt: now, retriedAt: now },
  });
  if (count < refreshTokens.length) {
    return { grantId, replayed: true, endedAccessTokens: [] };
  }
  await tx.oAuthToken.deleteMany({ where: { id: { in: accessTokens } } });
  return { grantId, replayed: false, endedAccessTokens: accessTokens };
}

/**
 * PrismaOidcAdapter stores the authorization server's state in typed tables:
 * grants and tokens, keyed by a hash of the token, and short-lived flow state,
 * where authorization codes are hashed too. Clients are built in or known by
 * their metadata document; nothing registers a client through it.
 */
export class PrismaOidcAdapter implements Adapter {
  constructor(private readonly model: string) {}

  private flowStateId(id: string): string {
    return this.model === "AuthorizationCode" ? tokenRecordId(id) : id;
  }

  async upsert(
    id: string,
    payload: AdapterPayload,
    expiresIn: number,
  ): Promise<void> {
    const expiresAt = new Date(Date.now() + expiresIn * 1000);
    if (this.model === "Client") {
      throw new Error(
        "OAuth clients are built in or known by their metadata document",
      );
    }
    if (this.model === "Grant") return this.upsertGrant(id, payload, expiresAt);
    if (isTokenModel(this.model)) {
      return this.upsertToken(this.model, id, payload, expiresAt);
    }
    return this.upsertFlowState(id, payload, expiresAt);
  }

  private async upsertGrant(
    id: string,
    payload: AdapterPayload,
    expiresAt: Date,
  ): Promise<void> {
    const resources = (payload.resources ?? {}) as Record<string, string>;
    // The consent decision created the row, with its organization membership.
    await prisma.oAuthGrant.update({
      where: { id },
      data: {
        payload: payload as Prisma.InputJsonValue,
        resources: Object.keys(resources),
        scopes: [
          ...new Set(Object.values(resources).flatMap((s) => s.split(" "))),
        ].filter(Boolean),
        expiresAt,
      },
    });
  }

  private async upsertToken(
    model: TokenModel,
    id: string,
    payload: AdapterPayload,
    expiresAt: Date,
  ): Promise<void> {
    const data = {
      type: TOKEN_TYPES[model],
      grantId: payload.grantId as string,
      resource: typeof payload.aud === "string" ? payload.aud : null,
      scopes: (payload.scope ?? "").split(" ").filter(Boolean),
      payload: withoutJti(payload) as Prisma.InputJsonValue,
      expiresAt,
    };
    await prisma.oAuthToken
      .upsert({
        where: { id: tokenRecordId(id) },
        create: { id: tokenRecordId(id), ...data },
        update: data,
      })
      .catch((error: unknown) => {
        // The grant ended, say by a disconnect, while the token was issued.
        if (isForeignKeyViolation(error)) {
          throw new errors.InvalidGrant("grant is no longer valid");
        }
        throw error;
      });
    if (model !== "RefreshToken") return;
    // Each refresh drops the grant's expired tokens. Used refresh tokens stay
    // until they expire, so presenting one again ends the grant however late.
    await prisma.$transaction([
      prisma.oAuthGrant.updateMany({
        where: { id: data.grantId },
        data: { lastUsedAt: new Date() },
      }),
      prisma.oAuthToken.deleteMany({
        where: { grantId: data.grantId, expiresAt: { lt: new Date() } },
      }),
    ]);
  }

  private async upsertFlowState(
    id: string,
    payload: AdapterPayload,
    expiresAt: Date,
  ): Promise<void> {
    const data = {
      uid: payload.uid ?? null,
      payload: (this.model === "AuthorizationCode"
        ? withoutJti(payload)
        : payload) as Prisma.InputJsonValue,
      expiresAt,
    };
    if (this.model === "Interaction") await pruneExpiredFlowState();
    const key = { kind: this.model, id: this.flowStateId(id) };
    await prisma.oAuthFlowState.upsert({
      where: { kind_id: key },
      create: { ...key, ...data },
      update: data,
    });
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    if (this.model === "Client") return findClientMetadata(id);
    if (this.model === "Grant") {
      const grant = await prisma.oAuthGrant.findUnique({ where: { id } });
      return grant && isLive(grant)
        ? (grant.payload as AdapterPayload)
        : undefined;
    }
    if (isTokenModel(this.model)) {
      const token = await prisma.oAuthToken.findUnique({
        where: { id: tokenRecordId(id) },
      });
      if (!token || !isLive(token)) return undefined;
      const consumed =
        token.consumedAt && !mayRetry(token)
          ? { consumed: epochSeconds(token.consumedAt) }
          : {};
      return { ...(token.payload as AdapterPayload), ...consumed, jti: id };
    }
    const row = await prisma.oAuthFlowState.findUnique({
      where: { kind_id: { kind: this.model, id: this.flowStateId(id) } },
    });
    if (!row || !isLive(row)) return undefined;
    return {
      ...(row.payload as AdapterPayload),
      ...(row.consumedAt ? { consumed: epochSeconds(row.consumedAt) } : {}),
      ...(this.model === "AuthorizationCode" ? { jti: id } : {}),
    };
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    const row = await prisma.oAuthFlowState.findFirst({
      where: { kind: this.model, uid },
    });
    return row && isLive(row) ? (row.payload as AdapterPayload) : undefined;
  }

  async findByUserCode(): Promise<undefined> {
    return undefined;
  }

  /**
   * consume marks a code or refresh token used, conditionally, so that two
   * requests presenting it at once cannot both use it. A refresh token gets
   * one retry within the grace window, which ends what its first use issued;
   * any other reuse is replay, which ends
   * the grant (RFC 9700 §4.14.2), as the provider does when a used credential
   * comes back later.
   */
  async consume(id: string): Promise<void> {
    if (isTokenModel(this.model)) {
      const recordId = tokenRecordId(id);
      const { count } = await prisma.oAuthToken.updateMany({
        where: { id: recordId, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (count > 0) return;
      const retry = await prisma.$transaction(async (tx) => {
        const { count } = await tx.oAuthToken.updateMany({
          where: {
            id: recordId,
            retriedAt: null,
            consumedAt: { gt: retryGraceStart() },
          },
          data: { retriedAt: new Date() },
        });
        return count > 0 ? endFirstRotation(tx, recordId) : null;
      });
      if (retry?.replayed) {
        await revokeGrant(retry.grantId);
        throw new errors.InvalidGrant(`${this.model} was already used`);
      }
      if (retry) {
        for (const id of retry.endedAccessTokens) {
          await invalidateGatewayResolveCacheForApiKey(id);
        }
        return;
      }
      const token = await prisma.oAuthToken.findUnique({
        where: { id: recordId },
        select: { grantId: true },
      });
      if (token) await revokeGrant(token.grantId);
      throw new errors.InvalidGrant(`${this.model} was already used`);
    }
    const key = { kind: this.model, id: this.flowStateId(id) };
    const { count } = await prisma.oAuthFlowState.updateMany({
      where: { ...key, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (count > 0 || this.model !== "AuthorizationCode") return;
    const code = await prisma.oAuthFlowState.findUnique({
      where: { kind_id: key },
      select: { payload: true },
    });
    const { grantId } = (code?.payload ?? {}) as { grantId?: string };
    if (grantId) await revokeGrant(grantId);
    throw new errors.InvalidGrant(`${this.model} was already used`);
  }

  async destroy(id: string): Promise<void> {
    if (this.model === "Grant") {
      await revokeGrant(id);
      return;
    }
    if (isTokenModel(this.model)) {
      const recordId = tokenRecordId(id);
      await prisma.oAuthToken.deleteMany({ where: { id: recordId } });
      if (this.model === "AccessToken") {
        await invalidateGatewayResolveCacheForApiKey(recordId);
      }
      return;
    }
    await prisma.oAuthFlowState.deleteMany({
      where: { kind: this.model, id: this.flowStateId(id) },
    });
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    await revokeGrant(grantId);
  }
}
