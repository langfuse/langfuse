import type { PrismaClient } from "@langfuse/shared/src/db";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { z } from "zod/v4";

import {
  GATEWAY_MCP_DETAIL_TABS,
  type GatewayMcpDetailTab,
} from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import {
  requireGatewayMcpAdmin,
  requireGatewayMcpInvoke,
} from "@/src/features/ai-gateway/server/gatewayAccess";
import {
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpToolCatalogService";
import {
  invalidateGatewayMcpServerCache,
  invalidateGatewayMcpUserCredentialCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import type { GatewayMcpStoredOAuthConfig } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import {
  type GatewayMcpOAuthTokenPayload,
  GatewayMcpOAuthTokenPayloadSchema,
} from "./oauthClient";

const GatewayMcpOAuthServerSecretPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_server"),
  clientSecret: z.string().min(1).nullable(),
  token: GatewayMcpOAuthTokenPayloadSchema.nullable(),
});

export type GatewayMcpOAuthServerSecretPayload = z.infer<
  typeof GatewayMcpOAuthServerSecretPayloadSchema
>;

type LoadedOAuthTokenContext = {
  organizationId: string;
  server: GatewayMcpServerWithCredentialsRecord;
  oauthConfig: GatewayMcpStoredOAuthConfig;
  clientSecret: string | null;
  token: GatewayMcpOAuthTokenPayload | null;
  userId?: string;
};

type OAuthTokenStore = {
  returnTab: GatewayMcpDetailTab;
  assertAccess: (session: OrgAuthedContext["session"], orgId: string) => void;
  lockKey: (orgId: string, serverId: string, userId?: string) => string;
  readToken: (params: {
    serverEncryptedCredential: string | null;
    userEncryptedCredential?: string | null;
  }) => GatewayMcpOAuthTokenPayload | null;
  load: (
    prisma: PrismaClient,
    orgId: string,
    serverId: string,
    userId?: string,
  ) => Promise<LoadedOAuthTokenContext | null>;
  save: (
    prisma: PrismaClient,
    ctx: LoadedOAuthTokenContext,
    token: GatewayMcpOAuthTokenPayload,
    options?: { markConnected?: boolean },
  ) => Promise<{
    auditResourceType: "gatewayMcpServer" | "gatewayMcpUserCredential";
    auditResourceId: string;
  }>;
  clear: (prisma: PrismaClient, ctx: LoadedOAuthTokenContext) => Promise<void>;
};

export function defaultStoredOAuthConfig(
  registrationMode: "automatic" | "static",
): GatewayMcpStoredOAuthConfig {
  return {
    registrationMode,
    clientId: null,
    hasClientSecret: false,
    scopes: null,
    tokenEndpointAuthMethod: null,
    resolvedRegistrationType: null,
    issuer: null,
    authorizationEndpoint: null,
    tokenEndpoint: null,
    revocationEndpoint: null,
    resource: null,
    authorizationResponseIssParameterSupported: false,
    connectedAt: null,
    tokenExpiresAt: null,
    grantedScopes: null,
  };
}

export function encryptServerSecretPayload(
  payload: GatewayMcpOAuthServerSecretPayload,
): string {
  return encrypt(JSON.stringify(payload));
}

export function decryptServerSecretPayload(
  encrypted: string | null,
): GatewayMcpOAuthServerSecretPayload | null {
  return decryptJsonSchema(encrypted, GatewayMcpOAuthServerSecretPayloadSchema);
}

export function encryptUserTokenPayload(
  payload: GatewayMcpOAuthTokenPayload,
): string {
  return encrypt(JSON.stringify(payload));
}

export function decryptUserTokenPayload(
  encrypted: string | null,
): GatewayMcpOAuthTokenPayload | null {
  return decryptJsonSchema(encrypted, GatewayMcpOAuthTokenPayloadSchema);
}

const sharedTokenStore: OAuthTokenStore = {
  returnTab: GATEWAY_MCP_DETAIL_TABS.settings,
  assertAccess: (session, orgId) => requireGatewayMcpAdmin({ session, orgId }),
  lockKey: (orgId, serverId) =>
    `ai-gateway:mcp-oauth:refresh-lock:${orgId}:${serverId}`,
  readToken: ({ serverEncryptedCredential }) =>
    decryptServerSecretPayload(serverEncryptedCredential)?.token ?? null,
  load: async (prisma, orgId, serverId) => {
    const server = await new GatewayMcpServerRepository(
      prisma,
    ).findByIdWithCredentials({ organizationId: orgId, id: serverId });
    if (!server || server.authType !== "OAUTH_SHARED" || !server.oauthConfig) {
      return null;
    }
    const secrets = decryptServerSecretPayload(server.encryptedCredential);
    return {
      organizationId: orgId,
      server,
      oauthConfig: server.oauthConfig,
      clientSecret: secrets?.clientSecret ?? null,
      token: secrets?.token ?? null,
    };
  },
  save: async (prisma, ctx, token, options) => {
    const updated = await prisma.gatewayMcpServer.update({
      where: { id: ctx.server.id, organizationId: ctx.organizationId },
      data: {
        encryptedCredential: encryptServerSecretPayload({
          v: 1,
          kind: "oauth_server",
          clientSecret: ctx.clientSecret,
          token,
        }),
        oauthConfig: {
          ...ctx.oauthConfig,
          ...(options?.markConnected
            ? { connectedAt: new Date().toISOString() }
            : {}),
          tokenExpiresAt: token.expiresAt
            ? new Date(token.expiresAt).toISOString()
            : null,
          grantedScopes: token.scope ?? ctx.oauthConfig.grantedScopes,
        },
      },
      select: { id: true, updatedAt: true },
    });
    await Promise.all([
      invalidateGatewayMcpServerCache(ctx.organizationId, [ctx.server.name]),
      invalidateGatewayMcpToolsCache(
        ctx.organizationId,
        ctx.server.id,
        updated.updatedAt.getTime(),
      ),
    ]);
    return {
      auditResourceType: "gatewayMcpServer",
      auditResourceId: ctx.server.id,
    };
  },
  clear: async (prisma, ctx) => {
    const updated = await prisma.gatewayMcpServer.update({
      where: { id: ctx.server.id, organizationId: ctx.organizationId },
      data: {
        encryptedCredential: encryptServerSecretPayload({
          v: 1,
          kind: "oauth_server",
          clientSecret: ctx.clientSecret,
          token: null,
        }),
        oauthConfig: {
          ...ctx.oauthConfig,
          connectedAt: null,
          tokenExpiresAt: null,
          grantedScopes: null,
        },
      },
      select: { updatedAt: true },
    });
    await Promise.all([
      invalidateGatewayMcpServerCache(ctx.organizationId, [ctx.server.name]),
      invalidateGatewayMcpToolsCache(
        ctx.organizationId,
        ctx.server.id,
        updated.updatedAt.getTime(),
      ),
    ]);
  },
};

const userTokenStore: OAuthTokenStore = {
  returnTab: GATEWAY_MCP_DETAIL_TABS.connect,
  assertAccess: (session, orgId) => requireGatewayMcpInvoke({ session, orgId }),
  lockKey: (orgId, serverId, userId) =>
    `ai-gateway:mcp-oauth:refresh-lock:${orgId}:${serverId}:u:${userId ?? ""}`,
  readToken: ({ userEncryptedCredential }) =>
    decryptUserTokenPayload(userEncryptedCredential ?? null),
  load: async (prisma, orgId, serverId, userId) => {
    if (!userId) return null;
    const repo = new GatewayMcpServerRepository(prisma);
    const server = await repo.findByIdWithCredentials({
      organizationId: orgId,
      id: serverId,
    });
    if (!server || server.authType !== "OAUTH_USER" || !server.oauthConfig) {
      return null;
    }
    const secrets = decryptServerSecretPayload(server.encryptedCredential);
    const encryptedUser = await repo.findUserEncryptedCredential({
      organizationId: orgId,
      serverId,
      userId,
    });
    return {
      organizationId: orgId,
      server,
      oauthConfig: server.oauthConfig,
      clientSecret: secrets?.clientSecret ?? null,
      token: decryptUserTokenPayload(encryptedUser),
      userId,
    };
  },
  save: async (prisma, ctx, token) => {
    if (!ctx.userId) {
      throw new Error("userId is required for per-user OAuth token storage");
    }
    const encrypted = encryptUserTokenPayload(token);
    const expiresAt = token.expiresAt ? new Date(token.expiresAt) : null;
    const row = await prisma.gatewayMcpUserCredential.upsert({
      where: {
        organizationId_serverId_userId: {
          organizationId: ctx.organizationId,
          serverId: ctx.server.id,
          userId: ctx.userId,
        },
      },
      create: {
        organizationId: ctx.organizationId,
        serverId: ctx.server.id,
        userId: ctx.userId,
        encryptedCredential: encrypted,
        displaySecretKey: null,
        expiresAt,
      },
      update: {
        encryptedCredential: encrypted,
        displaySecretKey: null,
        expiresAt,
      },
      select: { id: true },
    });
    const updatedAt = ctx.server.updatedAt.getTime();
    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        ctx.organizationId,
        ctx.server.id,
        updatedAt,
        [ctx.userId],
      ),
      invalidateGatewayMcpToolsCache(
        ctx.organizationId,
        ctx.server.id,
        updatedAt,
        { userId: ctx.userId },
      ),
    ]);
    return {
      auditResourceType: "gatewayMcpUserCredential",
      auditResourceId: row.id,
    };
  },
  clear: async (prisma, ctx) => {
    if (!ctx.userId) return;
    await prisma.gatewayMcpUserCredential.deleteMany({
      where: {
        organizationId: ctx.organizationId,
        serverId: ctx.server.id,
        userId: ctx.userId,
      },
    });
    const updatedAt = ctx.server.updatedAt.getTime();
    await Promise.all([
      invalidateGatewayMcpUserCredentialCache(
        ctx.organizationId,
        ctx.server.id,
        updatedAt,
        [ctx.userId],
      ),
      invalidateGatewayMcpToolsCache(
        ctx.organizationId,
        ctx.server.id,
        updatedAt,
        { userId: ctx.userId },
      ),
    ]);
  },
};

export function getOAuthTokenStore(
  authType: "OAUTH_SHARED" | "OAUTH_USER",
): OAuthTokenStore {
  return authType === "OAUTH_SHARED" ? sharedTokenStore : userTokenStore;
}

function decryptJsonSchema<T>(
  encrypted: string | null,
  schema: z.ZodType<T>,
): T | null {
  if (!encrypted) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(decrypt(encrypted)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
