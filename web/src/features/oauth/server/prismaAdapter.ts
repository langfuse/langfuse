import { prisma, type Prisma } from "@langfuse/shared/src/db";
import { type Adapter, type AdapterPayload } from "oidc-provider";

import { findOAuthApplicationMetadata } from "./applications";

/** GRANT_SCOPED_MODELS are the models revoked together when their grant ends. */
const GRANT_SCOPED_MODELS = [
  "AccessToken",
  "AuthorizationCode",
  "RefreshToken",
  "DeviceCode",
  "BackchannelAuthenticationRequest",
];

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

/**
 * PrismaOidcAdapter stores oidc-provider's models in Postgres. Clients are
 * read from registered OAuth applications and cannot be written through it.
 */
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
      await prisma.oAuthGrantProject.deleteMany({ where: { grantId: id } });
    }
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    await prisma.$transaction([
      prisma.oidcProviderRecord.deleteMany({
        where: {
          grantId,
          model: { in: [...GRANT_SCOPED_MODELS, "Grant"] },
        },
      }),
      prisma.oAuthGrantProject.deleteMany({ where: { grantId } }),
    ]);
  }
}
