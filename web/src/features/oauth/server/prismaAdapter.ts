import { prisma, type Prisma } from "@langfuse/shared/src/db";
import { createShaHash } from "@langfuse/shared/src/server/auth/apiKeys";
import { type Adapter, type AdapterPayload, errors } from "oidc-provider";

import { env } from "@/src/env.mjs";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";

import { findOAuthApplicationMetadata } from "./applications";

/**
 * Models whose id is a bearer credential. They are stored under a hash of it,
 * so whoever reads the database or a backup gets no usable token.
 */
const CREDENTIAL_MODELS = new Set([
  "AccessToken",
  "RefreshToken",
  "AuthorizationCode",
]);

/**
 * tokenRecordId is the stored id of a credential: the salted hash API keys
 * use, which the AI gateway also derives from the token it is presented.
 */
export function tokenRecordId(token: string): string {
  return createShaHash(token, env.SALT);
}

function toPayload(row: {
  payload: Prisma.JsonValue;
  expiresAt: Date | null;
  consumedAt: Date | null;
}): AdapterPayload | undefined {
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return undefined;
  return {
    ...(row.payload as AdapterPayload),
    ...(row.consumedAt
      ? { consumed: Math.floor(row.consumedAt.getTime() / 1000) }
      : {}),
  };
}

/** evictGatewayContexts drops what the gateway cached for access tokens that stop being valid. */
async function evictGatewayContexts(recordIds: string[]): Promise<void> {
  await Promise.all(recordIds.map(invalidateGatewayResolveCacheForApiKey));
}

/** PrismaOidcAdapter stores oidc-provider's models in Postgres; clients come from oauth_applications. */
export class PrismaOidcAdapter implements Adapter {
  private readonly credential: boolean;

  constructor(private readonly model: string) {
    this.credential = CREDENTIAL_MODELS.has(model);
  }

  private recordId(id: string): string {
    return this.credential ? tokenRecordId(id) : id;
  }

  async upsert(
    id: string,
    payload: AdapterPayload,
    expiresIn: number,
  ): Promise<void> {
    if (this.model === "Client") {
      throw new Error("OAuth clients are registered through the admin API");
    }
    // The payload repeats the token as jti; find() puts it back.
    const { jti: _jti, ...rest } = payload;
    const data = {
      payload: (this.credential ? rest : payload) as Prisma.InputJsonValue,
      grantId: payload.grantId ?? null,
      userCode: payload.userCode ?? null,
      uid: payload.uid ?? null,
      expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    };
    const recordId = this.recordId(id);
    await prisma.oidcProviderRecord.upsert({
      where: { model_id: { model: this.model, id: recordId } },
      create: { model: this.model, id: recordId, ...data },
      update: data,
    });
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    if (this.model === "Client") return findOAuthApplicationMetadata(id);
    const row = await prisma.oidcProviderRecord.findUnique({
      where: { model_id: { model: this.model, id: this.recordId(id) } },
    });
    const payload = row ? toPayload(row) : undefined;
    return payload && this.credential ? { ...payload, jti: id } : payload;
  }

  async findByUserCode(userCode: string): Promise<AdapterPayload | undefined> {
    const row = await prisma.oidcProviderRecord.findFirst({
      where: { model: this.model, userCode },
    });
    return row ? toPayload(row) : undefined;
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    const row = await prisma.oidcProviderRecord.findFirst({
      where: { model: this.model, uid },
    });
    return row ? toPayload(row) : undefined;
  }

  async consume(id: string): Promise<void> {
    // Conditional, so two requests presenting the same code or refresh token
    // at once can't both use it: the second one finds it consumed.
    const { count } = await prisma.oidcProviderRecord.updateMany({
      where: { model: this.model, id: this.recordId(id), consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (count === 0 && this.credential) {
      throw new errors.InvalidGrant(`${this.model} was already used`);
    }
  }

  async destroy(id: string): Promise<void> {
    const recordId = this.recordId(id);
    await prisma.oidcProviderRecord.deleteMany({
      where: { model: this.model, id: recordId },
    });
    if (this.model === "Grant") {
      await prisma.oAuthGrantOrganization.deleteMany({
        where: { grantId: id },
      });
    }
    if (this.model === "AccessToken") await evictGatewayContexts([recordId]);
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    const accessTokens = await prisma.oidcProviderRecord.findMany({
      where: { grantId, model: "AccessToken" },
      select: { id: true },
    });
    await prisma.$transaction([
      prisma.oidcProviderRecord.deleteMany({
        where: { OR: [{ grantId }, { model: "Grant", id: grantId }] },
      }),
      prisma.oAuthGrantOrganization.deleteMany({ where: { grantId } }),
    ]);
    await evictGatewayContexts(accessTokens.map(({ id }) => id));
  }
}
