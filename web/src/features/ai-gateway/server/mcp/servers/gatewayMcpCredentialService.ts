import {
  InvalidRequestError,
  LangfuseNotFoundError,
  ServiceUnavailableError,
} from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import { LLMValidationError, logger } from "@langfuse/shared/src/server";
import { redactApiKey } from "@langfuse/shared/src/server/auth/apiKeys";

import { GATEWAY_MCP_PROTOCOL_VERSION } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { getGatewayFetch } from "@/src/features/ai-gateway/server/provider/getGatewayFetch";
import { invalidateGatewayMcpUserCredentialCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import {
  GatewayMcpAuthHeaderValueSchema,
  type GatewayMcpUserCredentialRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import type { OrgAuthedContext } from "@/src/server/api/trpc";
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
import { GatewayMcpServerRepository } from "./gatewayMcpServerRepository";
import { invalidateGatewayMcpToolsCache } from "./gatewayMcpToolCatalogService";

const MIN_KEY_LENGTH_FOR_SUFFIX = 9;
const VERIFY_TIMEOUT_MS = 10_000;
const DELETE_TIMEOUT_MS = 2_000;
const MAX_HANDSHAKE_RESPONSE_BYTES = 256 * 1024;
const MCP_LEGACY_PROTOCOL_VERSION = "2025-11-25";
const MCP_SESSION_ID_PATTERN = /^[\x21-\x7E]+$/;
const MCP_CLIENT_INFO = {
  name: "langfuse-ai-gateway",
  version: "1.0.0",
};

export type DecryptedMcpAuthHeader = {
  name: string;
  value: string;
};

export type GatewayMcpToolsListSession = {
  protocolVersion: string;
  sessionId: string | null;
};

export type GatewayMcpToolsListResult = {
  response: Response;
  session: GatewayMcpToolsListSession | null;
};

export async function postGatewayMcpToolsListRequest(params: {
  url: string;
  authHeader: DecryptedMcpAuthHeader | null;
  logContext: string;
  requestId?: number;
  cursor?: string;
  timeoutMs?: number;
  deadlineMs?: number;
  session?: GatewayMcpToolsListSession | null;
  customFetchFn?: typeof fetch;
}): Promise<GatewayMcpToolsListResult> {
  const fetchFn = resolveMcpFetch(params);
  const timeoutMs = params.timeoutMs ?? VERIFY_TIMEOUT_MS;
  const deadlineMs = params.deadlineMs ?? Date.now() + timeoutMs;
  const requestId = params.requestId ?? 1;

  if (params.session) {
    const response = await sendToolsList({
      fetchFn,
      url: params.url,
      authHeader: params.authHeader,
      session: params.session,
      requestId,
      cursor: params.cursor,
      timeoutMs: remainingTimeoutMs(deadlineMs, timeoutMs),
    });
    return { response, session: params.session };
  }

  const modernResponse = await sendToolsList({
    fetchFn,
    url: params.url,
    authHeader: params.authHeader,
    session: null,
    requestId,
    cursor: params.cursor,
    timeoutMs: remainingTimeoutMs(deadlineMs, timeoutMs),
  });

  if (modernResponse.status !== 400) {
    return { response: modernResponse, session: null };
  }

  const errorBody = await readBoundedMcpText(
    modernResponse,
    MAX_HANDSHAKE_RESPONSE_BYTES,
    { truncateOnOverflow: true },
  );
  if (!shouldFallbackFromModern400(errorBody)) {
    const contentType = modernResponse.headers.get("content-type");
    return {
      response: new Response(errorBody, {
        status: modernResponse.status,
        headers: contentType ? { "content-type": contentType } : undefined,
      }),
      session: null,
    };
  }

  return runLegacyToolsListHandshake({
    fetchFn,
    url: params.url,
    authHeader: params.authHeader,
    requestId,
    cursor: params.cursor,
    timeoutMs,
    deadlineMs,
  });
}

export async function closeGatewayMcpSession(params: {
  url: string;
  authHeader: DecryptedMcpAuthHeader | null;
  session: GatewayMcpToolsListSession | null;
  logContext: string;
  customFetchFn?: typeof fetch;
}): Promise<void> {
  const sessionId = params.session?.sessionId;
  if (!sessionId || !params.session) return;
  const fetchFn = resolveMcpFetch(params);
  try {
    const response = await fetchFn(params.url, {
      method: "DELETE",
      headers: {
        "mcp-protocol-version": params.session.protocolVersion,
        "mcp-session-id": sessionId,
        ...(params.authHeader
          ? { [params.authHeader.name]: params.authHeader.value }
          : {}),
      },
      signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
  } catch {
    // Session teardown is best-effort; upstream idle TTL cleans up if DELETE fails or is unsupported.
  }
}

export class GatewayMcpCredentialService {
  private readonly repo: GatewayMcpServerRepository;
  private readonly oauthService: GatewayMcpOAuthService;

  constructor(prisma: PrismaClient) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.oauthService = new GatewayMcpOAuthService(prisma);
  }

  encryptCredential(secretValue: string): string {
    return encrypt(parseSecretValue(secretValue));
  }

  buildHeader(params: {
    headerName: string;
    headerPrefix: string | null;
    secretValue: string;
  }): DecryptedMcpAuthHeader {
    return {
      name: params.headerName,
      value: formatHeaderValue(
        params.headerPrefix,
        parseSecretValue(params.secretValue),
      ),
    };
  }

  async verifyHeader(params: {
    url: string;
    header: DecryptedMcpAuthHeader;
  }): Promise<void> {
    let result: GatewayMcpToolsListResult;
    try {
      result = await postGatewayMcpToolsListRequest({
        url: params.url,
        authHeader: params.header,
        logContext: "GatewayMcpCredentialService",
      });
    } catch (error) {
      if (error instanceof LLMValidationError) {
        throw new InvalidRequestError(
          "Configured MCP server URL is blocked or unreachable.",
        );
      }
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw new ServiceUnavailableError(
          "Timed out reaching the upstream MCP server to verify this API key. Try again.",
        );
      }
      throw new ServiceUnavailableError(
        "Could not reach the upstream MCP server to verify this API key. Try again.",
      );
    }

    const { response, session } = result;
    try {
      await response.body?.cancel().catch(() => {});

      if (response.status >= 300 && response.status < 400) {
        throw new InvalidRequestError(
          "Configured MCP server URL returned a redirect; configure the final URL.",
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new InvalidRequestError(
          `Upstream MCP server rejected this API key (HTTP ${response.status}). Check your key and try again.`,
        );
      }
      if (response.status >= 500) {
        throw new ServiceUnavailableError(
          `Upstream MCP server returned HTTP ${response.status} while verifying this API key. Try again.`,
        );
      }
      if (!response.ok) {
        throw new InvalidRequestError(
          `Upstream MCP server returned HTTP ${response.status} while verifying this API key. Check the server URL and key, then try again.`,
        );
      }
    } finally {
      await closeGatewayMcpSession({
        url: params.url,
        authHeader: params.header,
        session,
        logContext: "GatewayMcpCredentialService",
      });
    }
  }

  decryptHeader(params: {
    encryptedCredential: string | null;
    headerName: string | null;
    headerPrefix: string | null;
  }): DecryptedMcpAuthHeader | null {
    if (!params.encryptedCredential || !params.headerName) return null;
    let rawSecret: string;
    try {
      rawSecret = decrypt(params.encryptedCredential);
    } catch (error) {
      logger.error("Failed to decrypt MCP credential", error);
      return null;
    }
    const trimmedSecret = rawSecret.trim();
    if (!trimmedSecret) return null;
    if (trimmedSecret.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmedSecret) as { kind?: unknown };
        if (parsed && parsed.kind === "oauth_token") return null;
      } catch {
        // Plain API key that happens to begin with `{`.
      }
    }
    return {
      name: params.headerName,
      value: formatHeaderValue(params.headerPrefix, trimmedSecret),
    };
  }

  async setUserCredential(params: {
    organizationId: string;
    serverId: string;
    apiKey: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ serverId: string; hasUserCredential: true }> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    if (server.authType !== "API_KEY_USER" || !server.authHeaderName) {
      throw new InvalidRequestError(
        "This MCP server does not accept per-user API keys",
      );
    }

    const validSecret = parseSecretValue(params.apiKey);
    await this.verifyHeader({
      url: server.url,
      header: this.buildHeader({
        headerName: server.authHeaderName,
        headerPrefix: server.authHeaderPrefix,
        secretValue: validSecret,
      }),
    });
    const encryptedCredential = encrypt(validSecret);
    const displaySecretKey =
      validSecret.length < MIN_KEY_LENGTH_FOR_SUFFIX
        ? "..."
        : redactApiKey(validSecret);
    const userId = params.session.user.id;
    const saved = await this.repo.upsertUserCredential({
      organizationId: params.organizationId,
      serverId: server.id,
      userId,
      encryptedCredential,
      displaySecretKey,
    });

    await invalidateUserCredentialCaches(
      params.organizationId,
      { id: server.id, updatedAt: saved.serverUpdatedAt },
      [userId],
    );
    await auditLog({
      session: params.session,
      orgId: params.organizationId,
      resourceType: "gatewayMcpUserCredential",
      resourceId: saved.id,
      action: "upsert",
      after: {
        serverId: server.id,
        serverName: server.name,
        userId,
      },
    });

    return { serverId: server.id, hasUserCredential: true };
  }

  async deleteUserCredential(params: {
    organizationId: string;
    serverId: string;
    session: OrgAuthedContext["session"];
  }): Promise<{ serverId: string; hasUserCredential: false }> {
    await this.removeUserCredentials({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userIds: [params.session.user.id],
      action: "delete",
      session: params.session,
    });
    return { serverId: params.serverId, hasUserCredential: false };
  }

  async listUserCredentials(params: {
    organizationId: string;
    serverId: string;
    searchQuery?: string;
    page: number;
    limit: number;
  }): Promise<{
    credentials: GatewayMcpUserCredentialRow[];
    totalCount: number;
  }> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }
    if (
      server.authType !== "API_KEY_USER" &&
      server.authType !== "OAUTH_USER"
    ) {
      return { credentials: [], totalCount: 0 };
    }
    const { credentials, totalCount } = await this.repo.listUserCredentials({
      organizationId: params.organizationId,
      serverId: server.id,
      searchQuery: params.searchQuery,
      page: params.page,
      limit: params.limit,
    });
    return {
      credentials: credentials.map((row) => ({
        id: row.id,
        userId: row.userId,
        user: {
          id: row.user.id,
          name: row.user.name,
          email: row.user.email,
          image: row.user.image,
        },
        displaySecretKey: row.displaySecretKey,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      totalCount,
    };
  }

  async revokeUserCredentials(params: {
    organizationId: string;
    serverId: string;
    userIds: readonly string[];
    session: OrgAuthedContext["session"];
  }): Promise<{ revokedCount: number }> {
    const revokedCount = await this.removeUserCredentials({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userIds: params.userIds,
      action: "revoke",
      session: params.session,
    });
    return { revokedCount };
  }

  private async removeUserCredentials(params: {
    organizationId: string;
    serverId: string;
    userIds: readonly string[];
    action: "delete" | "revoke";
    session: OrgAuthedContext["session"];
  }): Promise<number> {
    const server = await this.repo.findByIdWithCredentials({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }

    const uniqueUserIds = [...new Set(params.userIds)];
    const deletedRows = await this.repo.deleteUserCredentials({
      organizationId: params.organizationId,
      serverId: server.id,
      userIds: uniqueUserIds,
    });

    if (server.authType === "OAUTH_USER" && deletedRows.length > 0) {
      this.oauthService.scheduleRemovedOAuthRevocation({
        oauthConfig: server.oauthConfig,
        encryptedCredential: server.encryptedCredential,
        userEncryptedCredentials: deletedRows.map(
          (row) => row.encryptedCredential,
        ),
      });
    }

    await invalidateUserCredentialCaches(
      params.organizationId,
      server,
      uniqueUserIds,
    );

    for (const deleted of deletedRows) {
      await auditLog({
        session: params.session,
        orgId: params.organizationId,
        resourceType: "gatewayMcpUserCredential",
        resourceId: deleted.id,
        action: params.action,
        before: {
          serverId: server.id,
          serverName: server.name,
          userId: deleted.userId,
        },
      });
    }

    return deletedRows.length;
  }

  async getDecryptedUserHeader(params: {
    organizationId: string;
    serverId: string;
    userId: string;
    headerName: string | null;
    headerPrefix: string | null;
  }): Promise<DecryptedMcpAuthHeader | null> {
    const encryptedCredential = await this.repo.findUserEncryptedCredential({
      organizationId: params.organizationId,
      serverId: params.serverId,
      userId: params.userId,
    });
    return this.decryptHeader({
      encryptedCredential,
      headerName: params.headerName,
      headerPrefix: params.headerPrefix,
    });
  }
}

function formatHeaderValue(
  headerPrefix: string | null,
  secret: string,
): string {
  const trimmedPrefix = headerPrefix?.trim() ?? "";
  return trimmedPrefix ? `${trimmedPrefix} ${secret}` : secret;
}

async function invalidateUserCredentialCaches(
  organizationId: string,
  server: { id: string; updatedAt: Date },
  userIds: readonly string[],
): Promise<void> {
  const serverUpdatedAt = server.updatedAt.getTime();
  await Promise.all([
    invalidateGatewayMcpUserCredentialCache(
      organizationId,
      server.id,
      serverUpdatedAt,
      userIds,
    ),
    ...userIds.map((userId) =>
      invalidateGatewayMcpToolsCache(
        organizationId,
        server.id,
        serverUpdatedAt,
        { userId },
      ),
    ),
  ]);
}

function parseSecretValue(rawValue: string): string {
  const parsed = GatewayMcpAuthHeaderValueSchema.safeParse(rawValue);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid API key.",
    );
  }
  return parsed.data;
}

function resolveMcpFetch(params: {
  url: string;
  authHeader: DecryptedMcpAuthHeader | null;
  logContext: string;
  customFetchFn?: typeof fetch;
}): typeof fetch {
  return (
    params.customFetchFn ??
    getGatewayFetch({
      baseURL: params.url,
      extraHeaders: params.authHeader
        ? { [params.authHeader.name]: params.authHeader.value }
        : {},
      logContext: params.logContext,
      followRedirects: false,
    })
  );
}

function remainingTimeoutMs(deadlineMs: number, maxMs: number): number {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 0) {
    const error = new Error("Upstream MCP request timed out");
    error.name = "TimeoutError";
    throw error;
  }
  return Math.min(maxMs, remaining);
}

function postMcpJsonRpc(params: {
  fetchFn: typeof fetch;
  url: string;
  authHeader: DecryptedMcpAuthHeader | null;
  extraHeaders?: Record<string, string>;
  body: Record<string, unknown>;
  timeoutMs: number;
}): Promise<Response> {
  return params.fetchFn(params.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...params.extraHeaders,
      ...(params.authHeader
        ? { [params.authHeader.name]: params.authHeader.value }
        : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...params.body }),
    signal: AbortSignal.timeout(params.timeoutMs),
  });
}

function sendToolsList(params: {
  fetchFn: typeof fetch;
  url: string;
  authHeader: DecryptedMcpAuthHeader | null;
  session: GatewayMcpToolsListSession | null;
  requestId: number;
  cursor?: string;
  timeoutMs: number;
}): Promise<Response> {
  const isLegacy = Boolean(params.session);
  const extraHeaders: Record<string, string> = isLegacy
    ? {
        "mcp-protocol-version": params.session!.protocolVersion,
        ...(params.session!.sessionId
          ? { "mcp-session-id": params.session!.sessionId }
          : {}),
      }
    : {
        "mcp-protocol-version": GATEWAY_MCP_PROTOCOL_VERSION,
        "mcp-method": "tools/list",
      };
  const rpcParams: Record<string, unknown> = params.cursor
    ? { cursor: params.cursor }
    : {};
  if (!isLegacy) {
    rpcParams._meta = {
      "io.modelcontextprotocol/protocolVersion": GATEWAY_MCP_PROTOCOL_VERSION,
      "io.modelcontextprotocol/clientInfo": MCP_CLIENT_INFO,
      "io.modelcontextprotocol/clientCapabilities": {},
    };
  }
  return postMcpJsonRpc({
    fetchFn: params.fetchFn,
    url: params.url,
    authHeader: params.authHeader,
    extraHeaders,
    body: { id: params.requestId, method: "tools/list", params: rpcParams },
    timeoutMs: params.timeoutMs,
  });
}

async function runLegacyToolsListHandshake(params: {
  fetchFn: typeof fetch;
  url: string;
  authHeader: DecryptedMcpAuthHeader | null;
  requestId: number;
  cursor?: string;
  timeoutMs: number;
  deadlineMs: number;
}): Promise<GatewayMcpToolsListResult> {
  const closeSession = (session: GatewayMcpToolsListSession) =>
    closeGatewayMcpSession({
      url: params.url,
      authHeader: params.authHeader,
      session,
      logContext: "GatewayMcpCredentialService",
      customFetchFn: params.fetchFn,
    });

  const initResponse = await postMcpJsonRpc({
    fetchFn: params.fetchFn,
    url: params.url,
    authHeader: params.authHeader,
    body: {
      id: "init",
      method: "initialize",
      params: {
        protocolVersion: MCP_LEGACY_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
      },
    },
    timeoutMs: remainingTimeoutMs(params.deadlineMs, params.timeoutMs),
  });

  if (!initResponse.ok) {
    return { response: initResponse, session: null };
  }

  const trimmedSessionId =
    initResponse.headers.get("mcp-session-id")?.trim() ?? "";
  if (
    trimmedSessionId.length > 0 &&
    !MCP_SESSION_ID_PATTERN.test(trimmedSessionId)
  ) {
    await initResponse.body?.cancel().catch(() => {});
    return {
      response: Response.json(
        {
          error: {
            message: "Upstream MCP server returned an invalid Mcp-Session-Id",
          },
        },
        { status: 400 },
      ),
      session: null,
    };
  }
  const sessionId = trimmedSessionId.length > 0 ? trimmedSessionId : null;
  const session: GatewayMcpToolsListSession = {
    protocolVersion: MCP_LEGACY_PROTOCOL_VERSION,
    sessionId,
  };
  let initPayload: Record<string, unknown> | null;
  try {
    initPayload = await readInitializePayload(initResponse);
  } catch (error) {
    if (sessionId) await closeSession(session);
    throw error;
  }
  const rawNegotiated =
    initPayload && isPlainRecord(initPayload.result)
      ? initPayload.result.protocolVersion
      : null;
  const hasError =
    initPayload?.error !== undefined && initPayload?.error !== null;
  if (
    !initPayload ||
    hasError ||
    !isPlainRecord(initPayload.result) ||
    typeof rawNegotiated !== "string" ||
    rawNegotiated.trim() !== MCP_LEGACY_PROTOCOL_VERSION
  ) {
    if (sessionId) await closeSession(session);
    return {
      response: Response.json(
        initPayload ?? {
          error: {
            message:
              "Upstream MCP server returned an invalid or unsupported initialize response",
          },
        },
        { status: 400 },
      ),
      session: null,
    };
  }

  try {
    const notifResponse = await postMcpJsonRpc({
      fetchFn: params.fetchFn,
      url: params.url,
      authHeader: params.authHeader,
      extraHeaders: {
        "mcp-protocol-version": session.protocolVersion,
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: { method: "notifications/initialized" },
      timeoutMs: remainingTimeoutMs(params.deadlineMs, params.timeoutMs),
    });

    if (
      notifResponse.status === 401 ||
      notifResponse.status === 403 ||
      (notifResponse.status >= 300 && notifResponse.status < 400)
    ) {
      return { response: notifResponse, session };
    }
    await notifResponse.body?.cancel().catch(() => {});

    const response = await sendToolsList({
      fetchFn: params.fetchFn,
      url: params.url,
      authHeader: params.authHeader,
      session,
      requestId: params.requestId,
      cursor: params.cursor,
      timeoutMs: remainingTimeoutMs(params.deadlineMs, params.timeoutMs),
    });
    return { response, session };
  } catch (error) {
    await closeSession(session);
    throw error;
  }
}

function shouldFallbackFromModern400(rawBody: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return true;
  }
  if (!isPlainRecord(parsed) || !isPlainRecord(parsed.error)) {
    return true;
  }
  const code = parsed.error.code;
  if (typeof code === "string" || code === -32020 || code === -32021) {
    return false;
  }
  if (code === -32022 && isPlainRecord(parsed.error.data)) {
    const supported = parsed.error.data.supported;
    if (
      Array.isArray(supported) &&
      supported.includes(GATEWAY_MCP_PROTOCOL_VERSION)
    ) {
      return false;
    }
  }
  return true;
}

export class McpResponseTooLargeError extends Error {
  constructor() {
    super("Upstream MCP server response exceeded size limit");
    this.name = "McpResponseTooLargeError";
  }
}

export function isMcpSseContentType(contentType: string): boolean {
  return (
    contentType
      .split(";")[0]
      ?.trim()
      .toLowerCase()
      .startsWith("text/event-stream") ?? false
  );
}

/**
 * Streams SSE events incrementally and cancels the upstream body as soon as the
 * matching JSON-RPC response arrives, so keep-alive streams do not stall until timeout.
 */
export async function readMcpSseJsonRpcPayload(
  response: Response,
  maxBytes: number,
  expectedId: number | string,
): Promise<Record<string, unknown> | null> {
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
    const rawText = await readBoundedMcpText(response, maxBytes);
    return (
      consumeEvents(normalizeLineEndings(rawText).split("\n\n")) ?? fallback
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let eventParts: string[] = [];
  let endedWithNewline = false;
  let skipLeadingLf = false;

  const consumeEvent = (event: string): Record<string, unknown> | null => {
    const candidate = parseSingleSseEvent(event);
    if (!candidate) return null;
    if (candidate.id === expectedId) return candidate;
    if (!fallback) fallback = candidate;
    return null;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new McpResponseTooLargeError();
      }

      let chunk = decoder.decode(value, { stream: true });
      if (skipLeadingLf) {
        skipLeadingLf = false;
        if (chunk.startsWith("\n")) {
          chunk = chunk.slice(1);
        }
      }
      if (chunk.endsWith("\r")) {
        skipLeadingLf = true;
      }
      const normalized = normalizeLineEndings(chunk);
      if (normalized.length === 0) continue;

      let offset = 0;
      if (endedWithNewline && normalized.startsWith("\n")) {
        const joined = eventParts.join("");
        eventParts = [];
        endedWithNewline = false;
        offset = 1;
        const matched = consumeEvent(joined.slice(0, -1));
        if (matched) {
          await reader.cancel().catch(() => {});
          return matched;
        }
      }

      let sepIdx = normalized.indexOf("\n\n", offset);
      while (sepIdx !== -1) {
        const tail = normalized.slice(offset, sepIdx);
        const event = eventParts.length > 0 ? eventParts.join("") + tail : tail;
        eventParts = [];
        endedWithNewline = false;
        offset = sepIdx + 2;
        const matched = consumeEvent(event);
        if (matched) {
          await reader.cancel().catch(() => {});
          return matched;
        }
        sepIdx = normalized.indexOf("\n\n", offset);
      }

      if (offset < normalized.length) {
        const rem = normalized.slice(offset);
        eventParts.push(rem);
        endedWithNewline = rem.endsWith("\n");
      }
    }

    const tail = decoder.decode();
    if (tail.length > 0) {
      const adjustedTail =
        skipLeadingLf && tail.startsWith("\n") ? tail.slice(1) : tail;
      eventParts.push(normalizeLineEndings(adjustedTail));
    }
    if (eventParts.length > 0) {
      const remaining = eventParts.join("");
      if (remaining.trim().length > 0) {
        const matched = consumeEvents(remaining.split("\n\n"));
        if (matched) return matched;
      }
    }
  } finally {
    reader.releaseLock();
  }

  return fallback;
}

export async function readBoundedMcpText(
  response: Response,
  maxBytes: number,
  options?: { truncateOnOverflow?: boolean },
): Promise<string> {
  const truncate = options?.truncateOnOverflow ?? false;
  if (!response.body) {
    let buffer: ArrayBuffer;
    try {
      buffer = await response.arrayBuffer();
    } catch (error) {
      if (truncate) return "";
      throw error;
    }
    if (buffer.byteLength > maxBytes) {
      if (!truncate) throw new McpResponseTooLargeError();
      return new TextDecoder().decode(buffer.slice(0, maxBytes));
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
      if (totalBytes + value.byteLength > maxBytes) {
        if (truncate) {
          const remaining = maxBytes - totalBytes;
          if (remaining > 0) {
            chunks.push(value.subarray(0, remaining));
            totalBytes += remaining;
          }
          await reader.cancel().catch(() => {});
          break;
        }
        await reader.cancel().catch(() => {});
        throw new McpResponseTooLargeError();
      }
      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } catch (error) {
    if (!truncate) throw error;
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

async function readInitializePayload(
  response: Response,
): Promise<Record<string, unknown> | null> {
  const contentType = response.headers.get("content-type") ?? "";
  try {
    if (isMcpSseContentType(contentType)) {
      return await readMcpSseJsonRpcPayload(
        response,
        MAX_HANDSHAKE_RESPONSE_BYTES,
        "init",
      );
    }
    const rawBody = await readBoundedMcpText(
      response,
      MAX_HANDSHAKE_RESPONSE_BYTES,
    );
    return tryParseJsonRecord(rawBody);
  } catch (error) {
    if (error instanceof McpResponseTooLargeError) {
      return null;
    }
    throw error;
  }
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

  const parsed = tryParseJsonRecord(dataLines.join("\n"));
  if (!parsed) return null;
  if (parsed.result === undefined && parsed.error === undefined) return null;
  return parsed;
}

function tryParseJsonRecord(rawText: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(rawText);
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
