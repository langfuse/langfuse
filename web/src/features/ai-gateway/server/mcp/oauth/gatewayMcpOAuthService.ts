import type { PrismaClient } from "@langfuse/shared/src/db";

import type { RemovedOAuthCredentialsSnapshot } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerRepository";
import type {
  GatewayMcpPublicOAuthConfig,
  GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { GatewayMcpOAuthFlowService } from "./gatewayMcpOAuthFlowService";
import {
  buildBaseClientMetadata,
  decryptUserOAuthToken,
  encryptUserOAuthToken,
  getClientMetadataUrl,
} from "./gatewayMcpOAuthProtocol";
import {
  GatewayMcpOAuthTokenService,
  type ResolvedOAuthAccessToken,
  type ResolveOAuthTokenParams,
  scheduleRemovedOAuthRevocation,
} from "./gatewayMcpOAuthTokenService";

/**
 * Facade coordinating interactive MCP OAuth flows (`GatewayMcpOAuthFlowService`)
 * and runtime token resolution/refresh (`GatewayMcpOAuthTokenService`).
 */
export class GatewayMcpOAuthService {
  private readonly flowService: GatewayMcpOAuthFlowService;
  private readonly tokenService: GatewayMcpOAuthTokenService;

  constructor(prisma: PrismaClient) {
    this.flowService = new GatewayMcpOAuthFlowService(prisma);
    this.tokenService = new GatewayMcpOAuthTokenService(prisma);
  }

  static getCallbackUrl(): string {
    return GatewayMcpOAuthFlowService.getCallbackUrl();
  }

  static buildClientMetadataDocument() {
    return {
      client_id: getClientMetadataUrl(),
      ...buildBaseClientMetadata(GatewayMcpOAuthService.getCallbackUrl()),
      token_endpoint_auth_method: "none",
    };
  }

  static toPublicOAuthConfig(
    config: GatewayMcpStoredOAuthConfig | null,
  ): GatewayMcpPublicOAuthConfig | null {
    if (!config) return null;
    return {
      registrationMode: config.registrationMode,
      clientId: config.clientId,
      hasClientSecret: config.hasClientSecret,
      scopes: config.scopes,
      tokenUrlOverride: config.tokenUrlOverride,
    };
  }

  static encryptUserTokenPayload = encryptUserOAuthToken;
  static decryptUserTokenPayload = decryptUserOAuthToken;

  startAuthorization(params: {
    organizationId: string;
    serverId: string;
    session: OrgAuthedContext["session"];
  }) {
    return this.flowService.startAuthorization(params);
  }

  completeCallback(params: {
    stateParam: string | null;
    codeParam: string | null;
    errorParam: string | null;
    issParam: string | undefined;
    browserNonce: string | null;
    session: OrgAuthedContext["session"];
  }) {
    return this.flowService.completeCallback(params);
  }

  resolveBearerHeader(params: ResolveOAuthTokenParams) {
    return this.tokenService.resolveBearerHeader(params);
  }

  resolveClientCredentialsBearerHeader(params: {
    organizationId: string;
    server: {
      id: string;
      url: string;
      oauthConfig: GatewayMcpStoredOAuthConfig | null;
      encryptedCredential: string | null;
      updatedAt: number;
    };
    isResolvePath: boolean;
  }) {
    return this.tokenService.resolveClientCredentialsBearerHeader(params);
  }

  resolveAccessToken(
    params: ResolveOAuthTokenParams,
  ): Promise<ResolvedOAuthAccessToken> {
    return this.tokenService.resolveAccessToken(params);
  }

  scheduleRemovedOAuthRevocation(
    removedOAuth: RemovedOAuthCredentialsSnapshot | null,
  ): void {
    scheduleRemovedOAuthRevocation(removedOAuth);
  }
}
