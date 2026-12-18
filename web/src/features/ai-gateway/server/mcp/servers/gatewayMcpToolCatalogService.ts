import { LangfuseNotFoundError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import {
  LLMValidationError,
  logger,
  redis as defaultRedis,
  safeMultiDel,
} from "@langfuse/shared/src/server";
import type { Cluster, Redis } from "ioredis";
import { z } from "zod/v4";

import { formatVirtualMcpToolName } from "@/src/features/ai-gateway/fns/formatVirtualMcpToolName";
import {
  type GatewayMcpTool,
  type GatewayMcpToolParameter,
  type GatewayMcpToolsResult,
  type GatewayMcpToolType,
} from "@/src/features/ai-gateway/types/gatewayMcpTool";
import {
  type DecryptedMcpAuthHeader,
  GatewayMcpCredentialService,
  postGatewayMcpToolsListRequest,
} from "./gatewayMcpCredentialService";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import {
  GatewayMcpServerRepository,
  type GatewayMcpServerWithCredentialsRecord,
} from "./gatewayMcpServerRepository";

const MCP_TOOLS_CACHE_PREFIX = "ai-gateway:mcp-tools:v4";
const MCP_TOOLS_REFRESH_LOCK_PREFIX = `${MCP_TOOLS_CACHE_PREFIX}-refresh`;
const MCP_TOOLS_CACHE_TTL_SECONDS = 5 * 60;
const MCP_TOOLS_REFRESH_WINDOW_SECONDS = 30;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 10;
const MAX_TOOLS = 1000;
const MAX_PARAMS_PER_TOOL = 100;
const MAX_TOOL_NAME_LENGTH = 256;
const MAX_TOOL_DESCRIPTION_LENGTH = 2000;
const MAX_PARAM_TYPE_LENGTH = 64;
const MAX_PARAM_DESCRIPTION_LENGTH = 500;
const MAX_ERROR_MESSAGE_LENGTH = 240;

const MISSING_DISCOVERY_AUTH_MESSAGE = {
  API_KEY_SHARED:
    "Configure a shared API key in Settings to load tools from this server.",
  API_KEY_USER:
    "Add your API key in the Connect tab to load tools from this server.",
  OAUTH_USER:
    "Sign in with OAuth in the Connect tab to load tools from this server.",
  OAUTH_CLIENT_CREDENTIALS:
    "Configure OAuth client credentials in Settings to load tools from this server.",
} as const;

const cachedToolsEntrySchema = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string().nullable(),
      type: z.enum(["read_only", "write", "destructive", "unspecified"]),
      parameters: z.array(
        z.object({
          name: z.string(),
          type: z.string().nullable(),
          description: z.string().nullable(),
          required: z.boolean(),
        }),
      ),
    }),
  ),
  syncedAt: z.string(),
});

type CachedToolsEntry = z.infer<typeof cachedToolsEntrySchema>;

function toolsCacheScope(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId?: string,
): string {
  return userId
    ? `${organizationId}:${serverId}:${serverUpdatedAt}:u:${userId}`
    : `${organizationId}:${serverId}:${serverUpdatedAt}`;
}

function toolsCacheKey(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId?: string,
): string {
  return `${MCP_TOOLS_CACHE_PREFIX}:${toolsCacheScope(organizationId, serverId, serverUpdatedAt, userId)}`;
}

function toolsRefreshLockKey(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId?: string,
): string {
  return `${MCP_TOOLS_REFRESH_LOCK_PREFIX}:${toolsCacheScope(organizationId, serverId, serverUpdatedAt, userId)}`;
}

export async function invalidateGatewayMcpToolsCache(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  options?: { userId?: string; redis?: Redis | Cluster | null },
): Promise<void> {
  const redis = options?.redis !== undefined ? options.redis : defaultRedis;
  if (!redis) return;
  try {
    await safeMultiDel(redis, [
      toolsCacheKey(organizationId, serverId, serverUpdatedAt, options?.userId),
      toolsRefreshLockKey(
        organizationId,
        serverId,
        serverUpdatedAt,
        options?.userId,
      ),
    ]);
  } catch (error) {
    logger.warn("Failed to invalidate AI Gateway MCP tools cache", {
      organizationId,
      serverId,
      error,
    });
  }
}

export class GatewayMcpToolCatalogService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly credentialService: GatewayMcpCredentialService;
  private readonly oauthService: GatewayMcpOAuthService;
  private readonly customFetchFn?: typeof fetch;

  constructor(
    prisma: PrismaClient,
    private readonly redis: Redis | Cluster | null = defaultRedis,
    fetchFn?: typeof fetch,
  ) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.credentialService = new GatewayMcpCredentialService(prisma);
    this.oauthService = new GatewayMcpOAuthService(prisma);
    this.customFetchFn = fetchFn;
  }

  /**
   * Reads already-cached tool names for a server from Redis without hitting the
   * upstream MCP server. Returns `null` on cache miss.
   */
  async readCachedToolNames(params: {
    organizationId: string;
    userId: string;
    server: {
      id: string;
      authType: GatewayMcpServerWithCredentialsRecord["authType"];
      updatedAt: Date;
    };
  }): Promise<string[] | null> {
    const isUserScoped =
      params.server.authType === "API_KEY_USER" ||
      params.server.authType === "OAUTH_USER";
    const cached = await this.readCache(
      params.organizationId,
      params.server.id,
      params.server.updatedAt.getTime(),
      isUserScoped ? params.userId : undefined,
    );
    return cached ? cached.tools.map(({ name }) => name) : null;
  }

  async listTools(params: {
    organizationId: string;
    serverId: string;
    userId?: string;
    forceRefresh?: boolean;
    canManage?: boolean;
    canInvoke?: boolean;
    authorize?: (server: GatewayMcpServerWithCredentialsRecord) => void;
  }): Promise<GatewayMcpToolsResult> {
    const server = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    params.authorize?.(server);

    if (server.type === "VIRTUAL") {
      return this.listVirtualServerTools({
        organizationId: params.organizationId,
        server,
        userId: params.userId,
        forceRefresh: params.forceRefresh,
        canManage: params.canManage,
        canInvoke: params.canInvoke,
      });
    }

    if (!server.url) {
      return {
        tools: [],
        syncedAt: null,
        error: "MCP server URL is not configured.",
      };
    }

    const serverUpdatedAt = server.updatedAt.getTime();
    const isUserScoped =
      server.authType === "API_KEY_USER" || server.authType === "OAUTH_USER";
    const cacheUserId = isUserScoped ? params.userId : undefined;
    const canInvoke = params.canInvoke ?? true;
    const canManage = params.canManage ?? false;

    // Prevent downgraded VIEWER users from using/refreshing leftover user credentials.
    if (
      (server.authType === "API_KEY_USER" ||
        server.authType === "OAUTH_USER") &&
      !canInvoke
    ) {
      return {
        tools: [],
        syncedAt: null,
        error: MISSING_DISCOVERY_AUTH_MESSAGE[server.authType],
      };
    }

    if (!params.forceRefresh) {
      const hasConfiguredAuth = await this.hasConfiguredDiscoveryAuth(
        server,
        params.organizationId,
        params.userId,
      );
      if (!hasConfiguredAuth) {
        return {
          tools: [],
          syncedAt: null,
          error:
            server.authType === "NONE"
              ? null
              : MISSING_DISCOVERY_AUTH_MESSAGE[server.authType],
        };
      }
      const cached = await this.readCache(
        params.organizationId,
        server.id,
        serverUpdatedAt,
        cacheUserId,
      );
      if (cached) {
        return {
          tools: cached.tools,
          syncedAt: cached.syncedAt,
          error: null,
        };
      }
      if (server.authType === "OAUTH_CLIENT_CREDENTIALS" && !canManage) {
        return {
          tools: [],
          syncedAt: null,
          error:
            "Tools for this server load after an organization admin refreshes them.",
        };
      }
    }

    const authResolution = await this.resolveDiscoveryAuth(
      server,
      params.organizationId,
      params.userId,
      Boolean(params.forceRefresh),
    );
    if (authResolution.status === "missing") {
      return {
        tools: [],
        syncedAt: null,
        error: authResolution.message,
      };
    }

    const cached = params.forceRefresh
      ? await this.readCache(
          params.organizationId,
          server.id,
          serverUpdatedAt,
          cacheUserId,
        )
      : null;

    if (!params.forceRefresh) {
      const claimed = await this.claimRefresh(
        params.organizationId,
        server.id,
        serverUpdatedAt,
        cacheUserId,
      );
      if (!claimed) {
        return {
          tools: [],
          syncedAt: null,
          error:
            "Upstream tool discovery recently ran. Try refreshing in a moment.",
        };
      }
    }

    try {
      const tools = await this.fetchUpstreamTools(
        server.url,
        authResolution.header,
        server.authType,
      );
      const syncedAt = new Date().toISOString();

      await this.writeCache(
        params.organizationId,
        server.id,
        serverUpdatedAt,
        { tools, syncedAt },
        cacheUserId,
      );

      return {
        tools,
        syncedAt,
        error: null,
      };
    } catch (error) {
      logger.warn("Failed to discover upstream MCP tools", {
        organizationId: params.organizationId,
        serverId: server.id,
        error,
      });
      if (error instanceof McpToolDiscoveryError && error.isAuthError) {
        // Drop cached tools (and any cached M2M token) so stale tokens/tools are evicted
        // while the refresh lock continues throttling upstream retries for the window.
        if (this.redis) {
          try {
            await this.redis.del(
              toolsCacheKey(
                params.organizationId,
                server.id,
                serverUpdatedAt,
                cacheUserId,
              ),
            );
          } catch {
            // Redis is optional; still surface the auth error.
          }
        }
        if (server.authType === "OAUTH_CLIENT_CREDENTIALS") {
          await GatewayMcpOAuthService.invalidateClientCredentialsTokenCache(
            params.organizationId,
            server.id,
            serverUpdatedAt,
          );
        }
        return {
          tools: [],
          syncedAt: null,
          error: formatDiscoveryError(error),
        };
      }
      return {
        tools: cached?.tools ?? [],
        syncedAt: cached?.syncedAt ?? null,
        error: formatDiscoveryError(error),
      };
    }
  }

  private async listVirtualServerTools(params: {
    organizationId: string;
    server: GatewayMcpServerWithCredentialsRecord;
    userId?: string;
    forceRefresh?: boolean;
    canManage?: boolean;
    canInvoke?: boolean;
  }): Promise<GatewayMcpToolsResult> {
    if (params.server.virtualSources.length === 0) {
      return { tools: [], syncedAt: null, error: null };
    }

    const results = await Promise.all(
      params.server.virtualSources.map(async (source) => {
        try {
          const catalog = await this.listTools({
            organizationId: params.organizationId,
            serverId: source.serverId,
            userId: params.userId,
            forceRefresh: params.forceRefresh,
            canManage: params.canManage,
            canInvoke: params.canInvoke,
          });
          return { source, catalog };
        } catch {
          return {
            source,
            catalog: { tools: [], syncedAt: null, error: null },
          };
        }
      }),
    );

    const tools: GatewayMcpTool[] = [];
    let latestSyncedAt: string | null = null;
    const sourceErrors: string[] = [];

    for (const { source, catalog } of results) {
      if (
        catalog.syncedAt &&
        (!latestSyncedAt || catalog.syncedAt > latestSyncedAt)
      ) {
        latestSyncedAt = catalog.syncedAt;
      }
      if (catalog.error) {
        sourceErrors.push(`${source.serverName}: ${catalog.error}`);
      }
      const catalogByName = new Map(
        catalog.tools.map((tool) => [tool.name, tool]),
      );
      for (const toolName of source.tools) {
        const matched = catalogByName.get(toolName);
        tools.push({
          name: formatVirtualMcpToolName(source.serverName, toolName),
          description: matched?.description ?? null,
          type: matched?.type ?? "unspecified",
          parameters: matched?.parameters ?? [],
        });
      }
    }

    return {
      tools,
      syncedAt: latestSyncedAt,
      error: sourceErrors.length > 0 ? sourceErrors.join(" ") : null,
    };
  }

  private async hasConfiguredDiscoveryAuth(
    server: GatewayMcpServerWithCredentialsRecord,
    organizationId: string,
    userId?: string,
  ): Promise<boolean> {
    if (server.authType === "NONE") return true;
    if (
      server.authType === "API_KEY_USER" ||
      server.authType === "OAUTH_USER"
    ) {
      if (!userId) return false;
      const encrypted = await this.repo.findUserEncryptedCredential({
        organizationId,
        serverId: server.id,
        userId,
      });
      return Boolean(encrypted);
    }
    return Boolean(server.encryptedCredential);
  }

  private async resolveDiscoveryAuth(
    server: GatewayMcpServerWithCredentialsRecord,
    organizationId: string,
    userId?: string,
    forceRefresh = false,
  ): Promise<
    | { status: "ready"; header: DecryptedMcpAuthHeader | null }
    | { status: "missing"; message: string }
  > {
    if (server.authType === "NONE") {
      return { status: "ready", header: null };
    }

    const missing = {
      status: "missing" as const,
      message: MISSING_DISCOVERY_AUTH_MESSAGE[server.authType],
    };
    const isUserScoped =
      server.authType === "API_KEY_USER" || server.authType === "OAUTH_USER";
    if (isUserScoped && !userId) return missing;

    const userEncryptedCredential =
      isUserScoped && userId
        ? await this.repo.findUserEncryptedCredential({
            organizationId,
            serverId: server.id,
            userId,
          })
        : null;

    let header: DecryptedMcpAuthHeader | null;
    if (server.authType === "OAUTH_USER" && userId) {
      header = await this.oauthService.resolveBearerHeader({
        organizationId,
        server: {
          id: server.id,
          url: server.url!,
          oauthConfig: server.oauthConfig,
        },
        userId,
        userEncryptedCredential,
        isResolvePath: false,
      });
    } else if (server.authType === "OAUTH_CLIENT_CREDENTIALS") {
      const m2m = await this.oauthService.resolveClientCredentialsBearerHeader({
        organizationId,
        server: {
          id: server.id,
          url: server.url!,
          oauthConfig: server.oauthConfig,
          encryptedCredential: server.encryptedCredential,
          updatedAt: server.updatedAt.getTime(),
        },
        isResolvePath: false,
        forceRefresh,
      });
      if (m2m.status === "error") {
        return { status: "missing", message: m2m.message };
      }
      header = m2m.status === "ready" ? m2m.header : null;
    } else {
      header = this.credentialService.decryptHeader({
        encryptedCredential: isUserScoped
          ? userEncryptedCredential
          : server.encryptedCredential,
        headerName: server.authHeaderName,
        headerPrefix: server.authHeaderPrefix,
      });
    }

    return header ? { status: "ready", header } : missing;
  }

  private async fetchUpstreamTools(
    url: string,
    authHeader: DecryptedMcpAuthHeader | null,
    authType: GatewayMcpServerWithCredentialsRecord["authType"],
  ): Promise<GatewayMcpTool[]> {
    const tools: GatewayMcpTool[] = [];
    const seenToolNames = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const response = await postGatewayMcpToolsListRequest({
        url,
        authHeader,
        logContext: "GatewayMcpToolCatalogService",
        requestId: page,
        cursor,
        timeoutMs: REQUEST_TIMEOUT_MS,
        customFetchFn: this.customFetchFn,
      });

      if (!response.ok) {
        if (
          (response.status === 401 || response.status === 403) &&
          authHeader
        ) {
          let authErrorMessage = `Upstream MCP server rejected the configured API key (HTTP ${response.status})`;
          if (authType === "OAUTH_USER") {
            authErrorMessage = `Upstream MCP server rejected the OAuth token (HTTP ${response.status}). Reconnect in Langfuse.`;
          } else if (authType === "OAUTH_CLIENT_CREDENTIALS") {
            authErrorMessage = `Upstream MCP server rejected the organization's OAuth token (HTTP ${response.status}). Check OAuth client credentials in Settings.`;
          }
          throw new McpToolDiscoveryError(authErrorMessage, {
            isAuthError: true,
          });
        }
        throw new McpToolDiscoveryError(
          `Upstream MCP server returned HTTP ${response.status}`,
        );
      }

      const contentType = response.headers.get("content-type") ?? "";
      const payload = isSseContentType(contentType)
        ? await readSseJsonRpcPayload(response, MAX_RESPONSE_BYTES, page)
        : parseJsonPayload(await readBoundedText(response, MAX_RESPONSE_BYTES));

      if (payload.error !== undefined) {
        const message = extractJsonRpcErrorMessage(payload.error);
        throw new McpToolDiscoveryError(
          message
            ? `Upstream MCP server returned error: ${message}`
            : "Upstream MCP server returned a JSON-RPC error",
        );
      }

      const result = isPlainObject(payload.result) ? payload.result : null;
      if (!result || !Array.isArray(result.tools)) {
        throw new McpToolDiscoveryError(
          "Upstream MCP server returned an invalid tools/list response",
        );
      }

      for (const rawTool of result.tools) {
        if (tools.length >= MAX_TOOLS) {
          return tools;
        }
        const normalized = normalizeTool(rawTool);
        if (!normalized || seenToolNames.has(normalized.name)) {
          continue;
        }
        seenToolNames.add(normalized.name);
        tools.push(normalized);
      }

      const nextCursor =
        typeof result.nextCursor === "string" && result.nextCursor.length > 0
          ? result.nextCursor
          : undefined;
      if (!nextCursor || seenCursors.has(nextCursor)) {
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    return tools;
  }

  private async readCache(
    organizationId: string,
    serverId: string,
    serverUpdatedAt: number,
    userId?: string,
  ): Promise<CachedToolsEntry | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(
        toolsCacheKey(organizationId, serverId, serverUpdatedAt, userId),
      );
      if (!raw) return null;
      const parsed = cachedToolsEntrySchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private async writeCache(
    organizationId: string,
    serverId: string,
    serverUpdatedAt: number,
    entry: CachedToolsEntry,
    userId?: string,
  ): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.setex(
        toolsCacheKey(organizationId, serverId, serverUpdatedAt, userId),
        MCP_TOOLS_CACHE_TTL_SECONDS,
        JSON.stringify(entry),
      );
    } catch {
      // Redis is optional; tool discovery still succeeds when caching fails.
    }
  }

  /** Cross-instance guard so read-only cache misses trigger at most one upstream call per refresh window. */
  private async claimRefresh(
    organizationId: string,
    serverId: string,
    serverUpdatedAt: number,
    userId?: string,
  ): Promise<boolean> {
    if (!this.redis) return true;
    try {
      const claimed = await this.redis.set(
        toolsRefreshLockKey(organizationId, serverId, serverUpdatedAt, userId),
        "1",
        "EX",
        MCP_TOOLS_REFRESH_WINDOW_SECONDS,
        "NX",
      );
      return claimed === "OK";
    } catch {
      return true;
    }
  }
}

class McpToolDiscoveryError extends Error {
  readonly isAuthError: boolean;

  constructor(message: string, options?: { isAuthError?: boolean }) {
    super(message);
    this.name = "McpToolDiscoveryError";
    this.isAuthError = options?.isAuthError ?? false;
  }
}

const RESPONSE_TOO_LARGE_ERROR =
  "Upstream MCP server response exceeded the 2 MB size limit";

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new McpToolDiscoveryError(RESPONSE_TOO_LARGE_ERROR);
    }
    return new TextDecoder().decode(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new McpToolDiscoveryError(RESPONSE_TOO_LARGE_ERROR);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function isSseContentType(contentType: string): boolean {
  return (
    contentType
      .split(";")[0]
      ?.trim()
      .toLowerCase()
      .startsWith("text/event-stream") ?? false
  );
}

function parseJsonPayload(rawText: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new McpToolDiscoveryError(
      "Upstream MCP server returned a non-JSON response",
    );
  }
  if (!isPlainObject(parsed)) {
    throw new McpToolDiscoveryError(
      "Upstream MCP server returned an invalid JSON-RPC payload",
    );
  }
  return parsed;
}

/**
 * Streams SSE events incrementally and cancels the upstream body as soon as the
 * matching JSON-RPC response arrives, so keep-alive streams do not stall until timeout.
 */
async function readSseJsonRpcPayload(
  response: Response,
  maxBytes: number,
  expectedId: number,
): Promise<Record<string, unknown>> {
  let fallback: Record<string, unknown> | null = null;
  const consumeEvents = (
    events: readonly string[],
  ): Record<string, unknown> | null => {
    for (const event of events) {
      const candidate = parseSingleSseEvent(event);
      if (!candidate) continue;
      if (candidate.id === expectedId) return candidate;
      if (!fallback) fallback = candidate;
    }
    return null;
  };

  if (!response.body) {
    const rawText = await readBoundedText(response, maxBytes);
    const matched = consumeEvents(normalizeLineEndings(rawText).split("\n\n"));
    if (matched) return matched;
    if (fallback) return fallback;
    throw new McpToolDiscoveryError(
      "Upstream MCP SSE stream ended without a tools/list response",
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let pending = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new McpToolDiscoveryError(RESPONSE_TOO_LARGE_ERROR);
      }

      pending += decoder.decode(value, { stream: true });
      const hasTrailingCr = pending.endsWith("\r");
      const toProcess = hasTrailingCr ? pending.slice(0, -1) : pending;
      const parts = normalizeLineEndings(toProcess).split("\n\n");
      pending = (parts.pop() ?? "") + (hasTrailingCr ? "\r" : "");

      const matched = consumeEvents(parts);
      if (matched) {
        await reader.cancel();
        return matched;
      }
    }

    pending += decoder.decode();
    if (pending.trim().length > 0) {
      const matched = consumeEvents([normalizeLineEndings(pending)]);
      if (matched) return matched;
    }
  } finally {
    reader.releaseLock();
  }

  if (fallback) return fallback;

  throw new McpToolDiscoveryError(
    "Upstream MCP SSE stream ended without a tools/list response",
  );
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function parseSingleSseEvent(event: string): Record<string, unknown> | null {
  const dataLines: string[] = [];
  for (const line of event.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const value = line.slice(5);
    dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
  }
  if (dataLines.length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(dataLines.join("\n"));
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  if (parsed.result === undefined && parsed.error === undefined) return null;
  return parsed;
}

function normalizeTool(raw: unknown): GatewayMcpTool | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.name !== "string") return null;
  const name = raw.name.trim().slice(0, MAX_TOOL_NAME_LENGTH);
  if (name.length === 0) return null;

  const description =
    typeof raw.description === "string" && raw.description.trim().length > 0
      ? raw.description.trim().slice(0, MAX_TOOL_DESCRIPTION_LENGTH)
      : null;

  return {
    name,
    description,
    type: classifyToolType(raw.annotations),
    parameters: extractParameters(raw.inputSchema),
  };
}

function classifyToolType(annotations: unknown): GatewayMcpToolType {
  if (!isPlainObject(annotations)) return "unspecified";
  if (annotations.readOnlyHint === true) return "read_only";
  if (annotations.destructiveHint === false) return "write";
  if (
    annotations.destructiveHint === true ||
    annotations.readOnlyHint === false ||
    typeof annotations.idempotentHint === "boolean"
  ) {
    return "destructive";
  }
  return "unspecified";
}

function extractParameters(inputSchema: unknown): GatewayMcpToolParameter[] {
  if (!isPlainObject(inputSchema)) return [];
  const properties = isPlainObject(inputSchema.properties)
    ? inputSchema.properties
    : null;
  if (!properties) return [];

  const requiredSet = new Set<string>(
    Array.isArray(inputSchema.required)
      ? inputSchema.required.filter(
          (entry): entry is string => typeof entry === "string",
        )
      : [],
  );

  const requiredParams: GatewayMcpToolParameter[] = [];
  const optionalParams: GatewayMcpToolParameter[] = [];

  for (const [name, rawProp] of Object.entries(properties)) {
    if (requiredParams.length + optionalParams.length >= MAX_PARAMS_PER_TOOL) {
      break;
    }
    const param: GatewayMcpToolParameter = {
      name,
      type: extractParameterType(rawProp),
      description: extractParameterDescription(rawProp),
      required: requiredSet.has(name),
    };
    if (param.required) {
      requiredParams.push(param);
    } else {
      optionalParams.push(param);
    }
  }

  return [...requiredParams, ...optionalParams];
}

function extractParameterType(rawProp: unknown): string | null {
  if (!isPlainObject(rawProp)) return null;
  if (typeof rawProp.type === "string" && rawProp.type.trim().length > 0) {
    return rawProp.type.trim().slice(0, MAX_PARAM_TYPE_LENGTH);
  }
  if (Array.isArray(rawProp.type)) {
    const types = rawProp.type
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (types.length > 0) {
      return types.join(" | ").slice(0, MAX_PARAM_TYPE_LENGTH);
    }
  }
  if (Array.isArray(rawProp.enum)) {
    return "enum";
  }
  return null;
}

function extractParameterDescription(rawProp: unknown): string | null {
  if (!isPlainObject(rawProp) || typeof rawProp.description !== "string") {
    return null;
  }
  const trimmed = rawProp.description.trim();
  return trimmed.length > 0
    ? trimmed.slice(0, MAX_PARAM_DESCRIPTION_LENGTH)
    : null;
}

function extractJsonRpcErrorMessage(error: unknown): string | null {
  if (!isPlainObject(error) || typeof error.message !== "string") {
    return null;
  }
  const trimmed = error.message.trim();
  return trimmed.length > 0 ? trimmed.slice(0, MAX_ERROR_MESSAGE_LENGTH) : null;
}

function formatDiscoveryError(error: unknown): string {
  if (error instanceof McpToolDiscoveryError) {
    return error.message;
  }
  if (error instanceof LLMValidationError) {
    return "Configured MCP server URL is blocked or unreachable";
  }
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  ) {
    return "Timed out waiting for upstream MCP server";
  }
  return "Failed to fetch tools from upstream MCP server";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
