import { prisma, type Prisma } from "@langfuse/shared/src/db";
import { createShaHash } from "@langfuse/shared/src/server/auth/apiKeys";
import { type Adapter, type AdapterPayload } from "oidc-provider";

import { env } from "@/src/env.mjs";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";

import { findOAuthApplicationMetadata } from "./applications";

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

/** accessTokenHash is the hash the AI gateway derives from a credential, so it can find a token without receiving it. */
export function accessTokenHash(token: string): string {
  return createShaHash(token, env.SALT);
}

/** evictGatewayContexts drops what the gateway cached for tokens that stop being valid. */
async function evictGatewayContexts(
  rows: { tokenHash: string | null }[],
): Promise<void> {
  await Promise.all(
    rows.flatMap(({ tokenHash }) =>
      tokenHash ? [invalidateGatewayResolveCacheForApiKey(tokenHash)] : [],
    ),
  );
}

/** PrismaOidcAdapter stores oidc-provider's models in Postgres; clients come from oauth_applications. */
export class PrismaOidcAdapter implements Adapter {
  constructor(private readonly model: string) {}

  async upsert(
    id: string,
    payload: AdapterPayload,
    expiresIn: number,
  ): Promise<void> {
    if (this.model === "Client") {
      throw new Error("OAuth clients are registered through the admin API");
    }
    const data = {
      payload: payload as Prisma.InputJsonValue,
      grantId: payload.grantId ?? null,
      userCode: payload.userCode ?? null,
      uid: payload.uid ?? null,
      tokenHash: this.model === "AccessToken" ? accessTokenHash(id) : null,
      expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    };
    await prisma.oidcProviderRecord.upsert({
      where: { model_id: { model: this.model, id } },
      create: { model: this.model, id, ...data },
      update: data,
    });
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    if (this.model === "Client") return findOAuthApplicationMetadata(id);
    const row = await prisma.oidcProviderRecord.findUnique({
      where: { model_id: { model: this.model, id } },
    });
    return row ? toPayload(row) : undefined;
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
    await prisma.oidcProviderRecord.updateMany({
      where: { model: this.model, id },
      data: { consumedAt: new Date() },
    });
  }

  async destroy(id: string): Promise<void> {
    await prisma.oidcProviderRecord.deleteMany({
      where: { model: this.model, id },
    });
    if (this.model === "Grant") {
      await prisma.oAuthGrantOrganization.deleteMany({
        where: { grantId: id },
      });
    }
    if (this.model === "AccessToken") {
      await evictGatewayContexts([{ tokenHash: accessTokenHash(id) }]);
    }
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    const tokens = await prisma.oidcProviderRecord.findMany({
      where: { grantId, tokenHash: { not: null } },
      select: { tokenHash: true },
    });
    await prisma.$transaction([
      prisma.oidcProviderRecord.deleteMany({
        where: { OR: [{ grantId }, { model: "Grant", id: grantId }] },
      }),
      prisma.oAuthGrantOrganization.deleteMany({ where: { grantId } }),
    ]);
    await evictGatewayContexts(tokens);
  }
}
