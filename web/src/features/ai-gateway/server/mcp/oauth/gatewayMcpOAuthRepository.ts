import type { PrismaClient } from "@langfuse/shared/src/db";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { z } from "zod/v4";

import {
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
} from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import type { GatewayMcpStoredOAuthConfig } from "@/src/features/ai-gateway/types/gatewayMcpServer";

const GatewayMcpOAuthTokenPayloadSchema = z.object({
  v: z.literal(1),
  kind: z.literal("oauth_token"),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).nullable(),
  tokenType: z.string().min(1),
  expiresAt: z.number().int().positive().nullable(),
  scope: z.string().nullable(),
  issuer: z.string().min(1),
  resource: z.string().min(1).optional(),
});

export type GatewayMcpOAuthTokenPayload = z.infer<
  typeof GatewayMcpOAuthTokenPayloadSchema
>;

type LoadedUserOAuthContext = {
  server: GatewayMcpServerWithCredentialsRecord;
  oauthConfig: GatewayMcpStoredOAuthConfig;
  clientSecret: string | null;
  encryptedCredential: string | null;
  token: GatewayMcpOAuthTokenPayload | null;
};

export function defaultStoredOAuthConfig(
  registrationMode: "automatic" | "static",
): GatewayMcpStoredOAuthConfig {
  return {
    registrationMode,
    clientId: null,
    hasClientSecret: false,
    scopes: null,
    tokenUrlOverride: null,
    tokenEndpointAuthMethod: null,
    resolvedRegistrationType: null,
    issuer: null,
    authorizationEndpoint: null,
    tokenEndpoint: null,
    revocationEndpoint: null,
    resource: null,
    authorizationResponseIssParameterSupported: false,
  };
}

export function encryptOAuthClientSecret(secret: string): string {
  return encrypt(secret);
}

export function decryptOAuthClientSecret(
  encrypted: string | null,
): string | null {
  if (!encrypted) return null;
  try {
    return decrypt(encrypted);
  } catch {
    return null;
  }
}

export function encryptUserOAuthToken(
  payload: GatewayMcpOAuthTokenPayload,
): string {
  return encrypt(JSON.stringify(payload));
}

export function decryptUserOAuthToken(
  encrypted: string | null,
): GatewayMcpOAuthTokenPayload | null {
  if (!encrypted) return null;
  try {
    const parsed = GatewayMcpOAuthTokenPayloadSchema.safeParse(
      JSON.parse(decrypt(encrypted)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export class GatewayMcpOAuthRepository {
  private readonly serverRepo: GatewayMcpServerRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.serverRepo = new GatewayMcpServerRepository(prisma);
  }

  async findServerWithCredentials(params: {
    organizationId: string;
    serverId: string;
  }): Promise<GatewayMcpServerWithCredentialsRecord | null> {
    return this.serverRepo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
  }

  async loadUserTokenContext(params: {
    organizationId: string;
    serverId: string;
    userId: string;
  }): Promise<LoadedUserOAuthContext | null> {
    const server = await this.serverRepo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server || server.authType !== "OAUTH_USER" || !server.oauthConfig) {
      return null;
    }
    const encryptedUser = await this.serverRepo.findUserEncryptedCredential({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userId: params.userId,
    });
    return {
      server,
      oauthConfig: server.oauthConfig,
      clientSecret: decryptOAuthClientSecret(server.encryptedCredential),
      encryptedCredential: encryptedUser,
      token: decryptUserOAuthToken(encryptedUser),
    };
  }

  async saveUserToken(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    token: GatewayMcpOAuthTokenPayload;
  }): Promise<{ id: string }> {
    const encrypted = encryptUserOAuthToken(params.token);
    const expiresAt = params.token.expiresAt
      ? new Date(params.token.expiresAt)
      : null;
    return this.prisma.gatewayMcpUserCredential.upsert({
      where: {
        organizationId_serverId_userId: {
          organizationId: params.organizationId,
          serverId: params.serverId,
          userId: params.userId,
        },
      },
      create: {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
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
  }

  async updateUserTokenIfMatches(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    previousEncryptedCredential: string;
    token: GatewayMcpOAuthTokenPayload;
  }): Promise<boolean> {
    const encrypted = encryptUserOAuthToken(params.token);
    const expiresAt = params.token.expiresAt
      ? new Date(params.token.expiresAt)
      : null;
    const result = await this.prisma.gatewayMcpUserCredential.updateMany({
      where: {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
        encryptedCredential: params.previousEncryptedCredential,
      },
      data: {
        encryptedCredential: encrypted,
        displaySecretKey: null,
        expiresAt,
      },
    });
    return result.count > 0;
  }

  async deleteUserToken(params: {
    organizationId: string;
    serverId: string;
    userId: string;
  }): Promise<void> {
    await this.prisma.gatewayMcpUserCredential.deleteMany({
      where: {
        organizationId: params.organizationId,
        serverId: params.serverId,
        userId: params.userId,
      },
    });
  }

  async saveClientRegistration(params: {
    organizationId: string;
    serverId: string;
    oauthConfig: GatewayMcpStoredOAuthConfig;
    encryptedClientSecret?: string | null;
    clearUserCredentials?: boolean;
  }): Promise<{ removedUserCredentials: string[] }> {
    const removedUserCredentials = params.clearUserCredentials
      ? await this.serverRepo.listUserEncryptedCredentials({
          organizationId: params.organizationId,
          serverId: params.serverId,
        })
      : [];

    await this.prisma.gatewayMcpServer.update({
      where: { id: params.serverId, organizationId: params.organizationId },
      data: {
        oauthConfig: params.oauthConfig,
        ...(params.encryptedClientSecret !== undefined
          ? { encryptedCredential: params.encryptedClientSecret }
          : {}),
        ...(params.clearUserCredentials
          ? { userCredentials: { deleteMany: {} } }
          : {}),
      },
      select: { id: true },
    });

    return { removedUserCredentials };
  }
}
