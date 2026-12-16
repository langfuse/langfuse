import {
  Client,
  ProtocolError,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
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
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MCP_LEGACY_PROTOCOL_VERSION = "2025-11-25";
const SUPPORTED_MCP_PROTOCOL_VERSIONS = new Set([
  GATEWAY_MCP_PROTOCOL_VERSION,
  MCP_LEGACY_PROTOCOL_VERSION,
]);
const MCP_SESSION_ID_PATTERN = /^[\x21-\x7E]+$/;
const MCP_CLIENT_INFO = {
  name: "langfuse-ai-gateway",
  version: "1.0.0",
};

export type DecryptedMcpAuthHeader = {
  name: string;
  value: string;
};

export class McpResponseTooLargeError extends Error {
  constructor() {
    super("Upstream MCP server response exceeded size limit");
    this.name = "McpResponseTooLargeError";
  }
}

export class McpRedirectError extends Error {
  constructor() {
    super(
      "Configured MCP server URL returned a redirect; configure the final URL.",
    );
    this.name = "McpRedirectError";
  }
}

class McpClientHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "McpClientHttpError";
  }
}

export function extractMcpHttpStatus(error: unknown): number | null {
  if (error instanceof McpClientHttpError) return error.status;
  if (SdkHttpError.isInstance(error)) return error.status;
  return null;
}

export function extractMcpProtocolErrorMessage(error: unknown): string | null {
  if (ProtocolError.isInstance(error)) return error.message;
  return null;
}

export function isMcpTimeoutError(error: unknown): boolean {
  if (
    SdkError.isInstance(error) &&
    error.code === SdkErrorCode.RequestTimeout
  ) {
    return true;
  }
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

/**
 * Opens a short-lived dual-era (`2026-07-28` with automatic `2025-11-25`
 * fallback) MCP client via `@modelcontextprotocol/client` over `getGatewayFetch`
 * with SSRF protection, manual redirect rejection, bounded response bodies,
 * strict version checking, and best-effort `DELETE` session teardown.
 */
export async function withGatewayMcpClient<T>(
  params: {
    url: string;
    authHeader: DecryptedMcpAuthHeader | null;
    logContext: string;
    timeoutMs?: number;
    totalTimeoutMs?: number;
    maxResponseBytes?: number;
    customFetchFn?: typeof fetch;
  },
  run: (
    client: Client,
    requestOptions: { signal: AbortSignal; timeout: number },
  ) => Promise<T>,
): Promise<T> {
  const baseFetch =
    params.customFetchFn ??
    getGatewayFetch({
      baseURL: params.url,
      extraHeaders: params.authHeader
        ? { [params.authHeader.name]: params.authHeader.value }
        : {},
      logContext: params.logContext,
      followRedirects: false,
    });
  const timeoutMs = params.timeoutMs ?? VERIFY_TIMEOUT_MS;
  const totalTimeoutMs = params.totalTimeoutMs ?? timeoutMs;
  const maxResponseBytes =
    params.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const deadlineMs = Date.now() + totalTimeoutMs;
  const controller = new AbortController();
  const abortTimer = setTimeout(() => {
    const err = new Error("Upstream MCP request timed out");
    err.name = "TimeoutError";
    controller.abort(err);
  }, totalTimeoutMs);

  const fatal: { error: Error | null } = { error: null };
  const recordFatal = (err: Error) => {
    if (!fatal.error) fatal.error = err;
    controller.abort(err);
  };
  const failFatal = (err: Error): never => {
    recordFatal(err);
    throw err;
  };

  const wrappedFetch: typeof fetch = async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    // Skip idle standalone GET SSE streams during short-lived discovery/verification.
    if (method === "GET") return new Response(null, { status: 405 });

    const callBudget =
      method === "DELETE"
        ? DELETE_TIMEOUT_MS
        : remainingTimeoutMs(deadlineMs, timeoutMs);
    const timeoutSignal = AbortSignal.timeout(callBudget);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await baseFetch(input, {
        ...init,
        redirect: "manual",
        signal,
      });
    } catch (error) {
      if (error instanceof LLMValidationError) failFatal(error);
      throw error;
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      failFatal(new McpRedirectError());
    }

    const rawSid = response.headers.get("mcp-session-id")?.trim() ?? "";
    if (rawSid.length > 0 && !MCP_SESSION_ID_PATTERN.test(rawSid)) {
      await response.body?.cancel().catch(() => {});
      failFatal(
        new McpClientHttpError(
          400,
          "Upstream MCP server returned an invalid Mcp-Session-Id",
        ),
      );
    }

    // Never fall back to legacy initialize on gateway self-loops or modern metadata rejections.
    if (response.status === 400) {
      const text = await readLimited400Text(response, 64 * 1024);
      if (isNonFallback400(text)) {
        failFatal(
          new McpClientHttpError(400, "Upstream MCP server returned HTTP 400"),
        );
      }
      const contentType = response.headers.get("content-type");
      return new Response(text, {
        status: 400,
        headers: contentType ? { "content-type": contentType } : undefined,
      });
    }

    return wrapResponseWithByteLimit(
      response,
      maxResponseBytes,
      controller.signal,
      recordFatal,
    );
  };

  const authHeaders: Record<string, string> = params.authHeader
    ? { [params.authHeader.name]: params.authHeader.value }
    : {};
  const transport = new StreamableHTTPClientTransport(new URL(params.url), {
    fetch: wrappedFetch,
    redirectPolicy: "follow",
    requestInit: { headers: authHeaders, redirect: "manual" },
  });
  const client = new Client(MCP_CLIENT_INFO, {
    versionNegotiation: { mode: "auto" },
  });

  try {
    await client.connect(transport, {
      signal: controller.signal,
      timeout: timeoutMs,
    });
    const negotiated = client.getNegotiatedProtocolVersion();
    if (!negotiated || !SUPPORTED_MCP_PROTOCOL_VERSIONS.has(negotiated)) {
      throw new McpClientHttpError(
        400,
        `Upstream MCP server negotiated unsupported protocol version: ${negotiated ?? "unknown"}`,
      );
    }
    return await run(client, { signal: controller.signal, timeout: timeoutMs });
  } catch (error) {
    if (fatal.error) throw fatal.error;
    throw error;
  } finally {
    clearTimeout(abortTimer);
    if (transport.sessionId) {
      await transport.terminateSession().catch(() => {});
    }
    controller.abort();
    await client.close().catch(() => {});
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
    try {
      await withGatewayMcpClient(
        {
          url: params.url,
          authHeader: params.header,
          logContext: "GatewayMcpCredentialService",
        },
        async (client, requestOptions) => {
          if (client.getServerCapabilities()?.tools === undefined) {
            return;
          }
          try {
            await client.request({ method: "tools/list" }, requestOptions);
          } catch (error) {
            // An HTTP 2xx JSON-RPC error or non-conforming tools/list payload
            // still proves the credential was accepted; only reject on HTTP,
            // timeout, or transport errors.
            if (
              ProtocolError.isInstance(error) ||
              (SdkError.isInstance(error) &&
                (error.code === SdkErrorCode.InvalidResult ||
                  error.code === SdkErrorCode.UnsupportedResultType))
            ) {
              return;
            }
            throw error;
          }
        },
      );
    } catch (error) {
      if (error instanceof LLMValidationError) {
        throw new InvalidRequestError(
          "Configured MCP server URL is blocked or unreachable.",
        );
      }
      if (error instanceof McpRedirectError) {
        throw new InvalidRequestError(error.message);
      }
      if (isMcpTimeoutError(error)) {
        throw new ServiceUnavailableError(
          "Timed out reaching the upstream MCP server to verify this API key. Try again.",
        );
      }
      const status = extractMcpHttpStatus(error);
      if (status === 401 || status === 403) {
        throw new InvalidRequestError(
          `Upstream MCP server rejected this API key (HTTP ${status}). Check your key and try again.`,
        );
      }
      if (status !== null && status >= 500) {
        throw new ServiceUnavailableError(
          `Upstream MCP server returned HTTP ${status} while verifying this API key. Try again.`,
        );
      }
      if (status !== null) {
        throw new InvalidRequestError(
          `Upstream MCP server returned HTTP ${status} while verifying this API key. Check the server URL and key, then try again.`,
        );
      }
      if (
        error instanceof McpResponseTooLargeError ||
        ProtocolError.isInstance(error) ||
        SdkError.isInstance(error)
      ) {
        throw new InvalidRequestError(
          "Upstream MCP server returned an invalid response while verifying this API key. Check the server URL and key, then try again.",
        );
      }
      throw new ServiceUnavailableError(
        "Could not reach the upstream MCP server to verify this API key. Try again.",
      );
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

function remainingTimeoutMs(deadlineMs: number, maxMs: number): number {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 0) {
    const error = new Error("Upstream MCP request timed out");
    error.name = "TimeoutError";
    throw error;
  }
  return Math.min(maxMs, remaining);
}

function isNonFallback400(rawBody: string): boolean {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("error" in parsed) ||
      typeof parsed.error !== "object" ||
      parsed.error === null ||
      !("code" in parsed.error)
    ) {
      return false;
    }
    const { code } = parsed.error;
    if (typeof code === "string" || code === -32020 || code === -32021) {
      return true;
    }
    if (
      code === -32022 &&
      "data" in parsed.error &&
      typeof parsed.error.data === "object" &&
      parsed.error.data !== null &&
      "supported" in parsed.error.data &&
      Array.isArray(parsed.error.data.supported)
    ) {
      return parsed.error.data.supported.includes(GATEWAY_MCP_PROTOCOL_VERSION);
    }
    return false;
  } catch {
    return false;
  }
}

async function readLimited400Text(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    const buf = await response.arrayBuffer().catch(() => new ArrayBuffer(0));
    return new TextDecoder().decode(buf.slice(0, maxBytes));
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const slice = value.subarray(0, maxBytes - total);
      chunks.push(slice);
      total += slice.byteLength;
      if (slice.byteLength < value.byteLength) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } catch {
    // Return partial body read before abort/cancel.
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(out);
}

function wrapResponseWithByteLimit(
  response: Response,
  maxBytes: number,
  abortSignal: AbortSignal,
  onOverflow: (err: McpResponseTooLargeError) => void,
): Response {
  if (!response.body) return response;
  const reader = response.body.getReader();
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  if (abortSignal.aborted) {
    onAbort();
  } else {
    abortSignal.addEventListener("abort", onAbort, { once: true });
  }
  let totalBytes = 0;
  const bounded = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          abortSignal.removeEventListener("abort", onAbort);
          controller.close();
          return;
        }
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          abortSignal.removeEventListener("abort", onAbort);
          const err = new McpResponseTooLargeError();
          onOverflow(err);
          await reader.cancel().catch(() => {});
          controller.error(err);
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        abortSignal.removeEventListener("abort", onAbort);
        controller.error(error);
      }
    },
    cancel() {
      abortSignal.removeEventListener("abort", onAbort);
      return reader.cancel().catch(() => {});
    },
  });
  return new Response(bounded, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
