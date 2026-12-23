import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { encrypt } from "@langfuse/shared/encryption";
import { MAX_TIME_SERIES_BREAKDOWN_VALUES } from "@langfuse/shared/query";
import { Prisma, type PrismaClient } from "@langfuse/shared/src/db";
import {
  type GatewayGuardrailTimeBucket,
  getGatewayMcpCallsTimeSeriesFromEvents,
  validateLlmConnectionBaseURL,
} from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";
import {
  GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION,
  GATEWAY_MCP_SERVER_NAME_ERRORS,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { formatVirtualMcpToolName } from "@/src/features/ai-gateway/fns/formatVirtualMcpToolName";
import { filterGatewayPolicyForServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayPolicyForServer";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import { assertNotGatewayOrigin } from "@/src/features/ai-gateway/server/assertNotGatewayOrigin";
import { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import {
  assertSafeOAuthEndpointUrl,
  defaultStoredOAuthConfig,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import { GatewayMcpAccessPolicyService } from "@/src/features/ai-gateway/server/mcp/accessPolicies/gatewayMcpAccessPolicyService";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import {
  GatewayPolicyService,
  parseAssignedAccessPolicies,
} from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import {
  invalidateGatewayMcpServerCache,
  invalidateGatewayResolveCacheForOrganization,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GatewayMcpEffectivePolicySchema } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import {
  GatewayMcpAuthHeaderNameSchema,
  GatewayMcpAuthHeaderPrefixSchema,
  type GatewayMcpAuthType,
  type GatewayMcpCapability,
  GatewayMcpOAuthClientIdSchema,
  GatewayMcpOAuthClientSecretSchema,
  type GatewayMcpOAuthRegistrationMode,
  GatewayMcpOAuthScopesSchema,
  GatewayMcpOAuthTokenUrlSchema,
  type GatewayMcpServerAuthInput,
  type GatewayMcpServerRow,
  type GatewayMcpServerType,
  GatewayMcpServerUrlSchema,
  type GatewayMcpStoredOAuthConfig,
  GatewayMcpVirtualInstructionsSchema,
  GatewayMcpVirtualServerCreateSourcesInputSchema,
  type GatewayMcpVirtualServerSourceInput,
  GatewayMcpVirtualServerSourcesInputSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { getProductBaseUrl } from "@/src/utils/base-url";
import { GatewayMcpCredentialService } from "./gatewayMcpCredentialService";
import {
  type GatewayMcpServerRecord,
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
} from "./gatewayMcpServerRepository";

const DUPLICATE_NAME_MESSAGE = GATEWAY_MCP_SERVER_NAME_ERRORS.duplicate;

type GatewayMcpTimeSeriesSelection =
  | { type: "ids"; ids: string[] }
  | { type: "matching"; searchQuery?: string };

type ResolvedAuthWriteConfig = {
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  oauthConfig?: GatewayMcpStoredOAuthConfig | null;
  encryptedCredential?: string | null;
  clearUserCredentials: boolean;
  authChanged: boolean;
};

export class GatewayMcpServerService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly configService: GatewayConfigService;
  private readonly credentialService: GatewayMcpCredentialService;
  private readonly oauthService: GatewayMcpOAuthService;
  private readonly mcpAccessPolicies: GatewayMcpAccessPolicyService;
  private readonly policies: GatewayPolicyService;

  constructor(private readonly prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.configService = new GatewayConfigService(prisma);
    this.credentialService = new GatewayMcpCredentialService(prisma);
    this.oauthService = new GatewayMcpOAuthService(prisma);
    this.mcpAccessPolicies = new GatewayMcpAccessPolicyService(prisma);
    this.policies = new GatewayPolicyService(prisma);
  }

  private getGatewayBaseUrl(): string {
    return getGatewayBaseUrl(
      getProductBaseUrl(),
      env.LANGFUSE_AI_GATEWAY_PUBLIC_URL,
    );
  }

  async list(params: {
    organizationId: string;
    type?: GatewayMcpServerType;
    userId?: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<{
    servers: GatewayMcpServerRow[];
    totalCount: number;
    typeCount: number;
    organizationCount: number;
    gatewayBaseUrl: string;
    oauthCallbackUrl: string;
  }> {
    const [{ servers, totalCount }, typeCount, organizationCount] =
      await Promise.all([
        this.repo.list(params),
        params.searchQuery
          ? this.repo.countByOrganization(
              params.organizationId,
              undefined,
              params.type,
            )
          : Promise.resolve(null),
        params.type || params.searchQuery
          ? this.repo.countByOrganization(params.organizationId)
          : Promise.resolve(null),
      ]);
    return {
      servers: servers.map(toRow),
      totalCount,
      typeCount: typeCount ?? totalCount,
      organizationCount: organizationCount ?? totalCount,
      gatewayBaseUrl: this.getGatewayBaseUrl(),
      oauthCallbackUrl: GatewayMcpOAuthService.getCallbackUrl(),
    };
  }

  async getById(params: {
    organizationId: string;
    id: string;
    userId?: string;
  }): Promise<{
    server: GatewayMcpServerRow;
    gatewayBaseUrl: string;
    oauthCallbackUrl: string;
  }> {
    const existing = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.id,
      userId: params.userId,
    });
    if (!existing) throw new LangfuseNotFoundError("MCP server not found");
    return {
      server: toRow(existing),
      gatewayBaseUrl: this.getGatewayBaseUrl(),
      oauthCallbackUrl: GatewayMcpOAuthService.getCallbackUrl(),
    };
  }

  async listMatching(params: {
    organizationId: string;
    type?: GatewayMcpServerType;
    searchQuery?: string;
  }): Promise<{ id: string; name: string }[]> {
    return this.repo.listMatching(params);
  }

  /** Lists MCP server names in the organization allowed by the caller's or key's active MCP access policies. */
  async listAccessibleNames(params: {
    organizationId: string;
    apiKeyId?: string | null;
    userId: string | null;
    includeGroups: boolean;
  }): Promise<string[]> {
    const servers = await this.repo.listMatching({
      organizationId: params.organizationId,
    });
    if (servers.length === 0) return [];

    const assignedPolicies = await this.policies.resolveAssignedForKey({
      organizationId: params.organizationId,
      apiKeyId: params.apiKeyId,
      userId: params.userId,
      includeGroups: params.includeGroups,
      types: ["MCP_ACCESS"],
    });
    const mcpAccessPolicies = parseAssignedAccessPolicies(
      assignedPolicies,
      "MCP_ACCESS",
      GatewayMcpEffectivePolicySchema,
    );
    if (mcpAccessPolicies.length === 0) return [];

    return servers
      .filter((server) =>
        mcpAccessPolicies.some(
          (policy) =>
            filterGatewayPolicyForServer(policy, server.name) !== null,
        ),
      )
      .map((server) => server.name)
      .sort((a, b) => a.localeCompare(b));
  }

  async getCallsTimeSeries(params: {
    organizationId: string;
    fromTimestamp: Date;
    toTimestamp: Date;
    granularity: GatewayGuardrailTimeBucket;
    type?: GatewayMcpServerType;
    selection?: GatewayMcpTimeSeriesSelection;
  }) {
    const recordingProjectId = await this.configService.getRecordingProjectId(
      params.organizationId,
    );
    if (!recordingProjectId) {
      throw new InvalidRequestError("Gateway requests are not recorded");
    }

    const serverIds = await this.resolveTimeSeriesServerIds(
      params.organizationId,
      params.selection,
      params.type,
    );
    if (serverIds !== undefined && serverIds.length === 0) {
      return { groupByServer: false, points: [] };
    }
    const groupByServer =
      params.selection !== undefined &&
      serverIds !== undefined &&
      serverIds.length > 0 &&
      serverIds.length <= MAX_TIME_SERIES_BREAKDOWN_VALUES;

    const points = await getGatewayMcpCallsTimeSeriesFromEvents({
      projectId: recordingProjectId,
      fromTimestamp: params.fromTimestamp,
      toTimestamp: params.toTimestamp,
      granularity: params.granularity,
      selection:
        serverIds !== undefined
          ? {
              kind: "ids",
              serverIds,
              serverType: params.type,
              groupByServer,
            }
          : { kind: "all", serverType: params.type },
    });

    return { groupByServer, points };
  }

  private async resolveTimeSeriesServerIds(
    organizationId: string,
    selection: GatewayMcpTimeSeriesSelection | undefined,
    type?: GatewayMcpServerType,
  ): Promise<string[] | undefined> {
    if (!selection) return undefined;
    if (selection.type === "ids") return [...new Set(selection.ids)];
    const matching = await this.repo.listMatching({
      organizationId,
      type,
      searchQuery: selection.searchQuery,
    });
    return matching.map(({ id }) => id);
  }

  async create(params: {
    organizationId: string;
    name: string;
    url: string;
    auth?: GatewayMcpServerAuthInput;
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const normalizedName = validateServerName(params.name);
    const normalizedUrl = await validateMcpServerUrl(params.url);
    const authInput = params.auth ?? { type: "NONE" };
    const normalizedTokenUrl =
      authInput.type === "OAUTH_CLIENT_CREDENTIALS"
        ? await validateRequiredOAuthTokenUrl(authInput.tokenUrl)
        : undefined;
    const disabledCapabilities = dedupeCapabilities(
      params.disabledCapabilities ?? [],
    );
    const authConfig = this.resolveAuthWriteConfig({
      auth: authInput,
      normalizedTokenUrl,
    });

    if (
      authConfig.authType === "API_KEY_SHARED" &&
      authConfig.authHeaderName &&
      authInput.type === "API_KEY_SHARED" &&
      authInput.value !== undefined
    ) {
      await this.credentialService.verifyHeader({
        url: normalizedUrl,
        header: this.credentialService.buildHeader({
          headerName: authConfig.authHeaderName,
          headerPrefix: authConfig.authHeaderPrefix,
          secretValue: authInput.value,
        }),
      });
    }

    return this.createServerInOrg({
      organizationId: params.organizationId,
      name: normalizedName,
      session: params.session,
      insert: (tx) =>
        this.repo.create(
          {
            organizationId: params.organizationId,
            name: normalizedName,
            url: normalizedUrl,
            authType: authConfig.authType,
            authHeaderName: authConfig.authHeaderName,
            authHeaderPrefix: authConfig.authHeaderPrefix,
            oauthConfig: authConfig.oauthConfig,
            encryptedCredential: authConfig.encryptedCredential ?? null,
            disabledCapabilities,
            createdBy: params.session.user.id,
          },
          tx,
        ),
    });
  }

  async update(params: {
    organizationId: string;
    id: string;
    auth?: GatewayMcpServerAuthInput;
    disabledCapabilities?: GatewayMcpCapability[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const existing = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) throw new LangfuseNotFoundError("MCP server not found");
    if (existing.type !== "REMOTE" || !existing.url) {
      throw new InvalidRequestError(
        "Use the virtual server update endpoint to edit virtual MCP servers.",
      );
    }

    if (params.auth && params.auth.type !== existing.authType) {
      throw new InvalidRequestError(
        "Authentication method cannot be changed after creation. Delete and recreate the server instead.",
      );
    }
    if (
      params.auth?.type === "OAUTH_CLIENT_CREDENTIALS" &&
      params.auth.tokenUrl !== undefined &&
      (params.auth.tokenUrl?.trim() || null) !==
        (existing.oauthConfig?.tokenUrlOverride ?? null)
    ) {
      throw new InvalidRequestError(
        "Token URL cannot be changed after creation. Delete and recreate the server instead.",
      );
    }

    const disabledCapabilities =
      params.disabledCapabilities !== undefined
        ? dedupeCapabilities(params.disabledCapabilities)
        : undefined;
    const authConfig = this.resolveAuthWriteConfig({
      existing,
      auth: params.auth,
    });

    const newSharedApiKey =
      params.auth?.type === "API_KEY_SHARED" ? params.auth.value : undefined;
    if (
      authConfig.authType === "API_KEY_SHARED" &&
      authConfig.authHeaderName &&
      authConfig.authChanged
    ) {
      const headerToVerify =
        newSharedApiKey !== undefined
          ? this.credentialService.buildHeader({
              headerName: authConfig.authHeaderName,
              headerPrefix: authConfig.authHeaderPrefix,
              secretValue: newSharedApiKey,
            })
          : this.credentialService.decryptHeader({
              encryptedCredential: existing.encryptedCredential,
              headerName: authConfig.authHeaderName,
              headerPrefix: authConfig.authHeaderPrefix,
            });
      if (headerToVerify) {
        await this.credentialService.verifyHeader({
          url: existing.url,
          header: headerToVerify,
        });
      }
    }

    const { record: updated, removedUserCredentials } = await this.repo.update({
      organizationId: params.organizationId,
      id: params.id,
      authHeaderName: authConfig.authHeaderName,
      authHeaderPrefix: authConfig.authHeaderPrefix,
      oauthConfig: authConfig.oauthConfig,
      encryptedCredential: authConfig.encryptedCredential,
      disabledCapabilities,
      clearUserCredentials: authConfig.clearUserCredentials,
      userId: params.session.user.id,
    });
    const userCredentialsToRevoke =
      existing.authType === "OAUTH_USER" ? removedUserCredentials : [];

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: updated.id,
      action: "update",
      before: toAuditPayload(existing),
      after: toAuditPayload(updated),
    });

    if (userCredentialsToRevoke.length > 0) {
      this.oauthService.scheduleRemovedOAuthRevocation({
        oauthConfig: existing.oauthConfig,
        encryptedCredential: existing.encryptedCredential,
        userEncryptedCredentials: userCredentialsToRevoke,
      });
    }

    return toRow(updated);
  }

  async createVirtual(params: {
    organizationId: string;
    name: string;
    instructions?: string | null;
    sources: readonly GatewayMcpVirtualServerSourceInput[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const normalizedName = validateServerName(params.name);
    const normalizedInstructions = validateOptionalWithSchema(
      GatewayMcpVirtualInstructionsSchema,
      params.instructions,
      "Invalid virtual server instructions.",
    );
    const normalizedSources = normalizeVirtualSources(params.sources, {
      requireNonEmpty: true,
    });

    return this.createServerInOrg({
      organizationId: params.organizationId,
      name: normalizedName,
      session: params.session,
      insert: async (tx) => {
        await this.assertValidRemoteSources({
          organizationId: params.organizationId,
          sources: normalizedSources,
          currentSourceIds: [],
          tx,
        });
        return this.repo.createVirtual(
          {
            organizationId: params.organizationId,
            name: normalizedName,
            instructions: normalizedInstructions,
            sources: normalizedSources,
            createdBy: params.session.user.id,
            userId: params.session.user.id,
          },
          tx,
        );
      },
    });
  }

  private async createServerInOrg(params: {
    organizationId: string;
    name: string;
    session: OrgAuthedContext["session"];
    insert: (tx: Prisma.TransactionClient) => Promise<GatewayMcpServerRecord>;
  }): Promise<GatewayMcpServerRow> {
    let created: GatewayMcpServerRecord;
    let seededDefaultPolicy = false;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await this.repo.lockOrganizationForCreate(params.organizationId, tx);
        const existingCount = await this.repo.countByOrganization(
          params.organizationId,
          tx,
        );
        if (existingCount >= GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION) {
          throw new InvalidRequestError(
            `Organizations can have at most ${GATEWAY_MCP_SERVER_MAX_PER_ORGANIZATION} MCP servers`,
          );
        }
        if (await this.repo.hasServerNamedIgnoringCase(params, tx)) {
          throw new LangfuseConflictError(DUPLICATE_NAME_MESSAGE);
        }
        const record = await params.insert(tx);
        const seeded =
          await this.mcpAccessPolicies.ensureDefaultPolicyForNewServer(tx, {
            organizationId: params.organizationId,
            existingServerCount: existingCount,
            userId: params.session.user.id,
          });
        return { record, seeded };
      });
      created = result.record;
      seededDefaultPolicy = result.seeded;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new LangfuseConflictError(DUPLICATE_NAME_MESSAGE);
      }
      throw error;
    }

    await Promise.all([
      invalidateGatewayMcpServerCache(params.organizationId, [created.name]),
      seededDefaultPolicy
        ? invalidateGatewayResolveCacheForOrganization(params.organizationId)
        : Promise.resolve(),
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: created.id,
      action: "create",
      after: toAuditPayload(created),
    });

    return toRow(created);
  }

  async updateVirtual(params: {
    organizationId: string;
    id: string;
    instructions?: string | null;
    sources?: readonly GatewayMcpVirtualServerSourceInput[];
    session: OrgAuthedContext["session"];
  }): Promise<GatewayMcpServerRow> {
    const existing = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) throw new LangfuseNotFoundError("MCP server not found");
    if (existing.type !== "VIRTUAL") {
      throw new InvalidRequestError(
        "Only virtual MCP servers can be updated with virtual server configuration.",
      );
    }

    const normalizedInstructions =
      params.instructions !== undefined
        ? validateOptionalWithSchema(
            GatewayMcpVirtualInstructionsSchema,
            params.instructions,
            "Invalid virtual server instructions.",
          )
        : undefined;
    const normalizedSources =
      params.sources !== undefined
        ? normalizeVirtualSources(params.sources)
        : undefined;

    if (
      normalizedInstructions === undefined &&
      normalizedSources === undefined
    ) {
      throw new InvalidRequestError(
        "Provide instructions or sources to update a virtual MCP server.",
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (normalizedSources !== undefined) {
        await this.assertValidRemoteSources({
          organizationId: params.organizationId,
          sources: normalizedSources,
          currentSourceIds: existing.virtualSources.map(
            ({ serverId }) => serverId,
          ),
          tx,
        });
      }
      return this.repo.updateVirtual(
        {
          organizationId: params.organizationId,
          id: params.id,
          instructions: normalizedInstructions,
          sources: normalizedSources,
          userId: params.session.user.id,
        },
        tx,
      );
    });

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: updated.id,
      action: "update",
      before: toAuditPayload(existing),
      after: toAuditPayload(updated),
    });

    return toRow(updated);
  }

  async delete(params: {
    organizationId: string;
    id: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ id: string }> {
    const existing = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.id,
    });
    if (!existing) throw new LangfuseNotFoundError("MCP server not found");
    const auditBefore =
      existing.type === "VIRTUAL"
        ? ((await this.repo.findById({
            organizationId: params.organizationId,
            id: params.id,
          })) ?? existing)
        : existing;

    const { removedUserCredentials } = await this.repo.delete({
      organizationId: params.organizationId,
      id: params.id,
    });

    await invalidateGatewayMcpServerCache(params.organizationId, [
      existing.name,
    ]);
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpServer",
      resourceId: existing.id,
      action: "delete",
      before: toAuditPayload(auditBefore),
    });

    if (
      existing.authType === "OAUTH_USER" &&
      removedUserCredentials.length > 0
    ) {
      this.oauthService.scheduleRemovedOAuthRevocation({
        oauthConfig: existing.oauthConfig,
        encryptedCredential: existing.encryptedCredential,
        userEncryptedCredentials: removedUserCredentials,
      });
    }

    return { id: existing.id };
  }

  private async assertValidRemoteSources(params: {
    organizationId: string;
    sources: ReadonlyArray<{ serverId: string; tools: string[] }>;
    currentSourceIds: readonly string[];
    tx: Prisma.TransactionClient;
  }) {
    const requestedIds = params.sources.map(({ serverId }) => serverId);
    const remoteServers = await this.repo.findRemoteServerNamesByIds(
      params.organizationId,
      requestedIds,
      params.tx,
    );
    if (remoteServers.length !== requestedIds.length) {
      throw new InvalidRequestError(
        "Every included server must be an existing remote MCP server in this organization.",
      );
    }
    assertNoNewOverlappingServerNames(remoteServers, params.currentSourceIds);

    const nameById = new Map(
      remoteServers.map((server) => [server.id, server.name]),
    );
    // Access policies ignore case, so names differing only by case are ambiguous across servers.
    const ownerByLowerQualifiedName = new Map<
      string,
      { serverName: string; toolName: string }
    >();
    for (const source of params.sources) {
      const serverName = nameById.get(source.serverId);
      if (!serverName) continue;
      for (const toolName of source.tools) {
        const lowerQualifiedName = formatVirtualMcpToolName(
          serverName,
          toolName,
        ).toLowerCase();
        const owner = ownerByLowerQualifiedName.get(lowerQualifiedName);
        if (owner && owner.serverName !== serverName) {
          throw new InvalidRequestError(
            `Tool "${owner.toolName}" from "${owner.serverName}" and tool "${toolName}" from "${serverName}" produce the same virtual tool name "${lowerQualifiedName}" when case is ignored. Remove one of them.`,
          );
        }
        ownerByLowerQualifiedName.set(lowerQualifiedName, {
          serverName,
          toolName,
        });
      }
    }
  }

  private resolveAuthWriteConfig(params: {
    existing?: GatewayMcpServerWithCredentialsRecord;
    auth?: GatewayMcpServerAuthInput;
    normalizedTokenUrl?: string | null;
  }): ResolvedAuthWriteConfig {
    const existing = params.existing;
    const isCreate = !existing;
    const auth: GatewayMcpServerAuthInput =
      params.auth ??
      ({ type: existing?.authType ?? "NONE" } as GatewayMcpServerAuthInput);

    if (auth.type === "NONE") {
      return {
        authType: "NONE",
        authHeaderName: null,
        authHeaderPrefix: null,
        oauthConfig: null,
        encryptedCredential: null,
        clearUserCredentials: false,
        authChanged: isCreate,
      };
    }

    if (
      auth.type === "OAUTH_USER" ||
      auth.type === "OAUTH_CLIENT_CREDENTIALS"
    ) {
      const isShared = auth.type === "OAUTH_CLIENT_CREDENTIALS";
      const prev = existing?.oauthConfig ?? null;
      const nextMode: GatewayMcpOAuthRegistrationMode = isShared
        ? "static"
        : (auth.registrationMode ?? prev?.registrationMode ?? "automatic");
      const isStatic = nextMode === "static";
      const nextClientId = isStatic
        ? validateWithSchema(
            GatewayMcpOAuthClientIdSchema,
            auth.clientId !== undefined ? auth.clientId : prev?.clientId,
            "Enter an OAuth client ID.",
          )
        : null;
      const nextScopes =
        auth.scopes !== undefined
          ? validateOptionalWithSchema(
              GatewayMcpOAuthScopesSchema,
              auth.scopes,
              "Invalid OAuth scopes.",
            )
          : (prev?.scopes ?? null);
      const nextTokenUrl = isShared
        ? (params.normalizedTokenUrl ?? prev?.tokenUrlOverride ?? null)
        : null;
      if (isShared && !nextTokenUrl) {
        throw new InvalidRequestError(
          "Enter a Token URL for shared OAuth authentication.",
        );
      }
      const providedSecret =
        isStatic && auth.clientSecret?.trim()
          ? validateWithSchema(
              GatewayMcpOAuthClientSecretSchema,
              auth.clientSecret,
              "Invalid OAuth client secret.",
            )
          : undefined;
      if (isShared && !providedSecret) {
        if (!isCreate && prev?.clientId !== nextClientId) {
          throw new InvalidRequestError(
            "A new OAuth client secret is required when changing the client ID",
          );
        }
        if (!existing?.encryptedCredential) {
          throw new InvalidRequestError(
            "Enter an OAuth client secret for shared OAuth authentication",
          );
        }
      }
      const mustReset =
        isCreate ||
        prev?.registrationMode !== nextMode ||
        (isStatic && prev?.clientId !== nextClientId);
      const scopesChanged = !isCreate && nextScopes !== (prev?.scopes ?? null);
      const authChanged =
        mustReset || providedSecret !== undefined || scopesChanged;

      let encryptedCredential: string | null | undefined;
      if (providedSecret !== undefined) {
        encryptedCredential = encrypt(providedSecret);
      } else if (mustReset && !isShared) {
        encryptedCredential = null;
      }

      return {
        authType: auth.type,
        authHeaderName: null,
        authHeaderPrefix: null,
        clearUserCredentials:
          !isCreate && !isShared && (mustReset || scopesChanged),
        authChanged,
        ...(authChanged
          ? {
              oauthConfig: {
                ...(mustReset
                  ? defaultStoredOAuthConfig(nextMode)
                  : (prev ?? defaultStoredOAuthConfig(nextMode))),
                registrationMode: nextMode,
                ...(isShared
                  ? {
                      resolvedRegistrationType: "static",
                      tokenEndpoint: nextTokenUrl,
                    }
                  : {}),
                ...(isStatic ? { clientId: nextClientId } : {}),
                hasClientSecret:
                  isShared ||
                  Boolean(providedSecret) ||
                  (!mustReset && Boolean(prev?.hasClientSecret)),
                scopes: nextScopes,
                tokenUrlOverride: nextTokenUrl,
              },
            }
          : {}),
        ...(encryptedCredential !== undefined ? { encryptedCredential } : {}),
      };
    }

    const nextHeaderName = validateWithSchema(
      GatewayMcpAuthHeaderNameSchema,
      auth.headerName !== undefined
        ? auth.headerName
        : existing?.authHeaderName,
      "Invalid header name.",
    );
    const nextHeaderPrefix = validateOptionalWithSchema(
      GatewayMcpAuthHeaderPrefixSchema,
      auth.headerPrefix !== undefined
        ? auth.headerPrefix
        : existing?.authHeaderPrefix,
      "Invalid header prefix.",
    );
    const headersChanged =
      isCreate ||
      nextHeaderName !== existing.authHeaderName ||
      nextHeaderPrefix !== existing.authHeaderPrefix;

    if (auth.type === "API_KEY_SHARED") {
      let encryptedCredential: string | undefined;
      if (auth.value !== undefined) {
        encryptedCredential = this.credentialService.encryptCredential(
          auth.value,
        );
      } else if (!existing?.encryptedCredential) {
        throw new InvalidRequestError(
          "Enter an API key for shared authentication",
        );
      }
      return {
        authType: "API_KEY_SHARED",
        authHeaderName: nextHeaderName,
        authHeaderPrefix: nextHeaderPrefix,
        oauthConfig: null,
        encryptedCredential,
        clearUserCredentials: false,
        authChanged: headersChanged || encryptedCredential !== undefined,
      };
    }

    return {
      authType: "API_KEY_USER",
      authHeaderName: nextHeaderName,
      authHeaderPrefix: nextHeaderPrefix,
      oauthConfig: null,
      encryptedCredential: null,
      clearUserCredentials: false,
      authChanged: headersChanged,
    };
  }
}

function validateServerName(rawName: string): string {
  const trimmed = rawName.trim();
  const error = getGatewayMcpServerNameError(trimmed);
  if (error) throw new InvalidRequestError(error);
  return trimmed;
}

/**
 * Policies ignore case, so they cannot tell `Docs` from `docs`, and `docs_` can
 * produce the same `<source>__<tool>` names as `docs`. Pairs that are already in
 * the virtual server stay allowed so it remains editable.
 */
function assertNoNewOverlappingServerNames(
  servers: ReadonlyArray<{ id: string; name: string }>,
  currentSourceIds: readonly string[],
) {
  const toOverlapKey = (name: string) => name.toLowerCase().replace(/_$/, "");
  const addedServers = servers.filter(
    ({ id }) => !currentSourceIds.includes(id),
  );
  for (const added of addedServers) {
    const overlapping = servers.find(
      ({ id, name }) =>
        id !== added.id && toOverlapKey(name) === toOverlapKey(added.name),
    );
    if (overlapping) {
      throw new InvalidRequestError(
        `"${added.name}" and "${overlapping.name}" cannot be added to the same virtual server because access policies cannot tell their tools apart. Remove one of them.`,
      );
    }
  }
}

async function validateMcpServerUrl(rawUrl: string): Promise<string> {
  const parsed = GatewayMcpServerUrlSchema.safeParse(rawUrl);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "MCP server URL must be a valid URL",
    );
  }
  assertNotGatewayOrigin(
    parsed.data,
    "AI Gateway URL cannot be used as an MCP server URL",
  );
  try {
    await validateLlmConnectionBaseURL(parsed.data);
  } catch (error) {
    throw new InvalidRequestError(
      `Invalid MCP server URL: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }
  return parsed.data;
}

async function validateRequiredOAuthTokenUrl(
  rawUrl: string | null | undefined,
): Promise<string> {
  const parsed = GatewayMcpOAuthTokenUrlSchema.safeParse(rawUrl ?? "");
  if (!parsed.success || parsed.data.length === 0) {
    throw new InvalidRequestError(
      parsed.success
        ? "Enter a Token URL for shared OAuth authentication."
        : (parsed.error.issues[0]?.message ?? "Invalid OAuth token URL."),
    );
  }
  assertNotGatewayOrigin(
    parsed.data,
    "AI Gateway URL cannot be used as an OAuth token URL",
  );
  await assertSafeOAuthEndpointUrl(parsed.data, "Token URL", "OAuth");
  return parsed.data;
}

function validateWithSchema(
  schema: {
    safeParse: (v: unknown) => {
      success: boolean;
      data?: string;
      error?: { issues: Array<{ message: string }> };
    };
  },
  rawValue: string | null | undefined,
  fallbackMessage: string,
): string {
  const parsed = schema.safeParse(rawValue ?? "");
  if (!parsed.success || parsed.data === undefined) {
    throw new InvalidRequestError(
      parsed.error?.issues[0]?.message ?? fallbackMessage,
    );
  }
  return parsed.data;
}

function validateOptionalWithSchema(
  schema: {
    safeParse: (v: unknown) => {
      success: boolean;
      data?: string;
      error?: { issues: Array<{ message: string }> };
    };
  },
  rawValue: string | null | undefined,
  fallbackMessage: string,
): string | null {
  if (rawValue === undefined || rawValue === null) return null;
  const parsed = schema.safeParse(rawValue);
  if (!parsed.success || parsed.data === undefined) {
    throw new InvalidRequestError(
      parsed.error?.issues[0]?.message ?? fallbackMessage,
    );
  }
  return parsed.data.length > 0 ? parsed.data : null;
}

function dedupeCapabilities(
  capabilities: readonly GatewayMcpCapability[],
): GatewayMcpCapability[] {
  return [...new Set(capabilities)];
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function normalizeVirtualSources(
  rawSources: readonly GatewayMcpVirtualServerSourceInput[],
  options?: { requireNonEmpty?: boolean },
) {
  const schema = options?.requireNonEmpty
    ? GatewayMcpVirtualServerCreateSourcesInputSchema
    : GatewayMcpVirtualServerSourcesInputSchema;
  const parsed = schema.safeParse(rawSources);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid virtual server sources.",
    );
  }
  const seenServerIds = new Set<string>();
  return parsed.data.map((source) => {
    if (seenServerIds.has(source.serverId)) {
      throw new InvalidRequestError(
        "Each MCP server can only be included once in a virtual server.",
      );
    }
    seenServerIds.add(source.serverId);
    const dedupedTools = [...new Set(source.tools)];
    return {
      serverId: source.serverId,
      tools: dedupedTools,
    };
  });
}

function toRow(record: GatewayMcpServerRecord): GatewayMcpServerRow {
  return {
    id: record.id,
    type: record.type,
    name: record.name,
    url: record.url,
    authType: record.authType,
    authHeaderName: record.authHeaderName,
    authHeaderPrefix: record.authHeaderPrefix,
    oauthConfig: GatewayMcpOAuthService.toPublicOAuthConfig(record.oauthConfig),
    hasSharedCredential: record.hasSharedCredential,
    hasUserCredential: record.hasUserCredential,
    userCredentialDisplayKey: record.userCredentialDisplayKey,
    userCredentialExpiresAt: record.userCredentialExpiresAt,
    disabledCapabilities: record.disabledCapabilities,
    instructions: record.instructions,
    virtualSources: record.virtualSources,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toAuditPayload(record: GatewayMcpServerRecord) {
  return {
    id: record.id,
    type: record.type,
    name: record.name,
    url: record.url,
    authType: record.authType,
    authHeaderName: record.authHeaderName,
    authHeaderPrefix: record.authHeaderPrefix,
    oauthRegistrationMode: record.oauthConfig?.registrationMode ?? null,
    oauthClientId: record.oauthConfig?.clientId ?? null,
    oauthScopes: record.oauthConfig?.scopes ?? null,
    oauthTokenUrl: record.oauthConfig?.tokenUrlOverride ?? null,
    oauthHasClientSecret: record.oauthConfig?.hasClientSecret ?? false,
    hasSharedCredential: record.hasSharedCredential,
    disabledCapabilities: record.disabledCapabilities,
    instructions: record.instructions,
    virtualSources: record.virtualSources.map((source) => ({
      serverId: source.serverId,
      serverName: source.serverName,
      toolCount: source.tools.length,
    })),
  };
}
