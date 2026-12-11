import { LangfuseNotFoundError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import {
  createSecureLlmFetch,
  LLMValidationError,
  logger,
  redis as defaultRedis,
  safeMultiDel,
} from "@langfuse/shared/src/server";
import type { Cluster, Redis } from "ioredis";
import { z } from "zod/v4";

import {
  type GatewayMcpTool,
  type GatewayMcpToolParameter,
  type GatewayMcpToolsResult,
  type GatewayMcpToolType,
} from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { GatewayMcpServerRepository } from "./gatewayMcpServerRepository";

const MCP_TOOLS_CACHE_PREFIX = "ai-gateway:mcp-tools:v3";
const MCP_TOOLS_REFRESH_LOCK_PREFIX = `${MCP_TOOLS_CACHE_PREFIX}-refresh`;
const MCP_TOOLS_CACHE_TTL_SECONDS = 5 * 60;
const MCP_TOOLS_REFRESH_WINDOW_SECONDS = 30;
const MCP_PROTOCOL_VERSION = "2026-07-28";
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
  serverUrl: z.string(),
});

type CachedToolsEntry = z.infer<typeof cachedToolsEntrySchema>;

function toolsCacheKey(organizationId: string, serverId: string): string {
  return `${MCP_TOOLS_CACHE_PREFIX}:${organizationId}:${serverId}`;
}

export async function invalidateGatewayMcpToolsCache(
  organizationId: string,
  serverId: string,
  redis: Redis | Cluster | null = defaultRedis,
): Promise<void> {
  if (!redis) return;
  try {
    await safeMultiDel(redis, [
      toolsCacheKey(organizationId, serverId),
      `${MCP_TOOLS_REFRESH_LOCK_PREFIX}:${organizationId}:${serverId}`,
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
  private readonly fetchFn: typeof fetch;

  constructor(
    prisma: PrismaClient,
    private readonly redis: Redis | Cluster | null = defaultRedis,
    fetchFn?: typeof fetch,
  ) {
    this.repo = new GatewayMcpServerRepository(prisma);
    this.fetchFn =
      fetchFn ??
      createSecureLlmFetch({
        logContext: "GatewayMcpToolCatalogService",
      });
  }

  async listTools(params: {
    organizationId: string;
    serverId: string;
    forceRefresh?: boolean;
  }): Promise<GatewayMcpToolsResult> {
    const server = await this.repo.findById({
      organizationId: params.organizationId,
      id: params.serverId,
    });
    if (!server) {
      throw new LangfuseNotFoundError("MCP server not found");
    }

    const cached = await this.readCache(
      params.organizationId,
      server.id,
      server.url,
    );

    if (cached && !params.forceRefresh) {
      return {
        tools: cached.tools,
        syncedAt: cached.syncedAt,
        error: null,
      };
    }

    if (!params.forceRefresh) {
      const claimed = await this.claimRefresh(params.organizationId, server.id);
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
      const tools = await this.fetchUpstreamTools(server.url);
      const syncedAt = new Date().toISOString();

      const latest = await this.repo.findById({
        organizationId: params.organizationId,
        id: server.id,
      });
      if (latest && latest.url === server.url) {
        await this.writeCache(params.organizationId, server.id, {
          tools,
          syncedAt,
          serverUrl: server.url,
        });
      }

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
      return {
        tools: cached?.tools ?? [],
        syncedAt: cached?.syncedAt ?? null,
        error: formatDiscoveryError(error),
      };
    }
  }

  private async fetchUpstreamTools(url: string): Promise<GatewayMcpTool[]> {
    const tools: GatewayMcpTool[] = [];
    const seenToolNames = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    for (let page = 1; page <= MAX_PAGES; page++) {
      const rpcParams = {
        ...(cursor ? { cursor } : {}),
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": {
            name: "langfuse-ai-gateway",
            version: "1.0.0",
          },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      };
      const response = await this.fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": MCP_PROTOCOL_VERSION,
          "mcp-method": "tools/list",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: page,
          method: "tools/list",
          params: rpcParams,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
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
    expectedServerUrl: string,
  ): Promise<CachedToolsEntry | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(toolsCacheKey(organizationId, serverId));
      if (!raw) return null;
      const parsed = cachedToolsEntrySchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return null;
      if (parsed.data.serverUrl !== expectedServerUrl) {
        return null;
      }
      return parsed.data;
    } catch {
      return null;
    }
  }

  private async writeCache(
    organizationId: string,
    serverId: string,
    entry: CachedToolsEntry,
  ): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.setex(
        toolsCacheKey(organizationId, serverId),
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
  ): Promise<boolean> {
    if (!this.redis) return true;
    try {
      const claimed = await this.redis.set(
        `${MCP_TOOLS_REFRESH_LOCK_PREFIX}:${organizationId}:${serverId}`,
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
  constructor(message: string) {
    super(message);
    this.name = "McpToolDiscoveryError";
  }
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new McpToolDiscoveryError(
        "Upstream MCP server response exceeded the 2 MB size limit",
      );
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
        throw new McpToolDiscoveryError(
          "Upstream MCP server response exceeded the 2 MB size limit",
        );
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
  if (!response.body) {
    const rawText = await readBoundedText(response, maxBytes);
    return parseSseJsonRpcPayload(rawText, expectedId);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let pending = "";
  let fallback: Record<string, unknown> | null = null;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new McpToolDiscoveryError(
          "Upstream MCP server response exceeded the 2 MB size limit",
        );
      }

      pending += decoder.decode(value, { stream: true });
      const hasTrailingCr = pending.endsWith("\r");
      const toProcess = hasTrailingCr ? pending.slice(0, -1) : pending;
      const normalized = toProcess.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const parts = normalized.split("\n\n");
      pending = (parts.pop() ?? "") + (hasTrailingCr ? "\r" : "");

      for (const event of parts) {
        const candidate = parseSingleSseEvent(event);
        if (!candidate) continue;
        if (candidate.id === expectedId) {
          await reader.cancel();
          return candidate;
        }
        if (!fallback) {
          fallback = candidate;
        }
      }
    }

    pending += decoder.decode();
    if (pending.trim().length > 0) {
      const candidate = parseSingleSseEvent(
        pending.replace(/\r\n/g, "\n").replace(/\r/g, "\n"),
      );
      if (candidate) {
        if (candidate.id === expectedId) return candidate;
        if (!fallback) fallback = candidate;
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (fallback) {
    return fallback;
  }

  throw new McpToolDiscoveryError(
    "Upstream MCP SSE stream ended without a tools/list response",
  );
}

function parseSseJsonRpcPayload(
  rawText: string,
  expectedId: number,
): Record<string, unknown> {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let fallback: Record<string, unknown> | null = null;

  for (const event of normalized.split("\n\n")) {
    const candidate = parseSingleSseEvent(event);
    if (!candidate) continue;
    if (candidate.id === expectedId) {
      return candidate;
    }
    if (!fallback) {
      fallback = candidate;
    }
  }

  if (fallback) {
    return fallback;
  }

  throw new McpToolDiscoveryError(
    "Upstream MCP SSE stream ended without a tools/list response",
  );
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
