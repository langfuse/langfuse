import {
  Client,
  InsufficientScopeError,
  ProtocolError,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { LLMValidationError } from "@langfuse/shared/src/server";

import {
  GATEWAY_MCP_LEGACY_PROTOCOL_VERSION,
  GATEWAY_MCP_PROTOCOL_VERSION,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { getGatewayFetch } from "@/src/features/ai-gateway/server/provider/getGatewayFetch";

export const GATEWAY_MCP_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const REQUEST_TIMEOUT_MS = 10_000;
const DELETE_TIMEOUT_MS = 2_000;
const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  GATEWAY_MCP_PROTOCOL_VERSION,
  GATEWAY_MCP_LEGACY_PROTOCOL_VERSION,
];
const MCP_SESSION_ID_PATTERN = /^[\x21-\x7E]+$/;
const MCP_CLIENT_INFO = {
  name: "langfuse-ai-gateway",
  version: "1.0.0",
};

export type DecryptedMcpAuthHeader = {
  name: string;
  value: string;
};

export type McpClientFailure =
  | { kind: "blocked" }
  | { kind: "redirect"; message: string }
  | { kind: "timeout" }
  | { kind: "http"; status: number }
  | { kind: "rpc"; code: number; message: string }
  | { kind: "too_large" }
  | { kind: "invalid_response" }
  | { kind: "unreachable" };

class McpClientError extends Error {
  constructor(
    readonly failure: McpClientFailure,
    message: string,
  ) {
    super(message);
    this.name = "McpClientError";
  }
}

export function classifyMcpClientError(error: unknown): McpClientFailure {
  if (error instanceof McpClientError) return error.failure;
  if (error instanceof LLMValidationError) return { kind: "blocked" };
  if (SdkHttpError.isInstance(error)) {
    return { kind: "http", status: error.status };
  }
  if (InsufficientScopeError.isInstance(error)) {
    return { kind: "http", status: 403 };
  }
  if (isTimeoutError(error)) return { kind: "timeout" };
  if (ProtocolError.isInstance(error)) {
    return { kind: "rpc", code: error.code, message: error.message };
  }
  if (SdkError.isInstance(error)) return { kind: "invalid_response" };
  return { kind: "unreachable" };
}

/**
 * Opens a short-lived dual-era (`2026-07-28` with automatic `2025-11-25`
 * fallback) MCP client via `@modelcontextprotocol/client` over `getGatewayFetch`
 * with SSRF protection, manual redirect rejection, bounded response bodies,
 * strict version allowlisting, and best-effort `DELETE` session teardown.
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
    requestOptions: {
      signal: AbortSignal;
      timeout: number;
      consumeRawResult: () => unknown;
    },
  ) => Promise<T>,
): Promise<T> {
  const authHeaders: Record<string, string> = params.authHeader
    ? { [params.authHeader.name]: params.authHeader.value }
    : {};
  const baseFetch =
    params.customFetchFn ??
    getGatewayFetch({
      baseURL: params.url,
      extraHeaders: authHeaders,
      logContext: params.logContext,
      followRedirects: false,
    });
  const timeoutMs = params.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const totalDeadline = AbortSignal.timeout(params.totalTimeoutMs ?? timeoutMs);
  const maxResponseBytes =
    params.maxResponseBytes ?? GATEWAY_MCP_MAX_RESPONSE_BYTES;

  let connected = false;
  let lastRawResult: unknown;
  const terminal: { error: Error | null } = { error: null };
  const recordTerminal = (err: Error) => {
    if (!terminal.error) terminal.error = err;
  };
  const fail = (failure: McpClientFailure, message: string): never => {
    const err = new McpClientError(failure, message);
    recordTerminal(err);
    throw err;
  };

  const wrappedFetch: typeof fetch = async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    // Skip idle standalone GET SSE streams during short-lived discovery/verification.
    if (method === "GET") return new Response(null, { status: 405 });
    if (method !== "DELETE" && terminal.error) throw terminal.error;
    if (method === "POST") lastRawResult = undefined;

    // Best-effort DELETE teardown uses its own live signal because the SDK
    // closes its transport AbortController when initialization fails.
    const signal =
      method === "DELETE"
        ? AbortSignal.timeout(DELETE_TIMEOUT_MS)
        : AbortSignal.any([
            ...(init?.signal ? [init.signal] : []),
            totalDeadline,
            AbortSignal.timeout(timeoutMs),
          ]);

    let response: Response;
    try {
      response = await baseFetch(input, {
        ...init,
        redirect: "manual",
        signal,
      });
    } catch (error) {
      if (error instanceof LLMValidationError) recordTerminal(error);
      throw error;
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      const message =
        "Configured MCP server URL returned a redirect; configure the final URL.";
      fail({ kind: "redirect", message }, message);
    }

    const rawSid = response.headers.get("mcp-session-id")?.trim() ?? "";
    if (rawSid.length > 0 && !MCP_SESSION_ID_PATTERN.test(rawSid)) {
      await response.body?.cancel().catch(() => {});
      fail(
        { kind: "http", status: 400 },
        "Upstream MCP server returned an invalid Mcp-Session-Id",
      );
    }

    // Fail fast on HTTP 429 during negotiation (no legacy fallback), and on any
    // non-2xx HTTP response once connected so 400/403 statuses stay intact.
    if (
      response.status === 429 ||
      (connected && method !== "DELETE" && !response.ok)
    ) {
      await response.body?.cancel().catch(() => {});
      fail(
        { kind: "http", status: response.status },
        `Upstream MCP server returned HTTP ${response.status}`,
      );
    }

    const bounded = limitResponseBytes(
      response,
      maxResponseBytes,
      signal,
      recordTerminal,
    );

    // During negotiation, skip legacy fallback on gateway self-loops, modern
    // header-metadata errors (-32020/-32021), or -32022 listing 2026-07-28.
    if (!connected && bounded.status === 400) {
      const text = await bounded.text();
      if (isNonFallback400(text)) {
        fail(
          { kind: "http", status: 400 },
          "Upstream MCP server returned HTTP 400",
        );
      }
      const contentType = response.headers.get("content-type");
      return new Response(text, {
        status: 400,
        headers: contentType ? { "content-type": contentType } : undefined,
      });
    }

    return bounded;
  };

  // `redirectPolicy: "follow"` disables the SDK's same-origin redirect helper;
  // `wrappedFetch` and `getGatewayFetch({ followRedirects: false })` reject all redirects.
  const transport = new StreamableHTTPClientTransport(new URL(params.url), {
    fetch: wrappedFetch,
    redirectPolicy: "follow",
    requestInit: { headers: authHeaders },
  });
  const client = new Client(MCP_CLIENT_INFO, {
    supportedProtocolVersions: SUPPORTED_MCP_PROTOCOL_VERSIONS,
    versionNegotiation: { mode: "auto" },
    inputRequired: { autoFulfill: false },
  });

  try {
    await client.connect(transport, {
      signal: totalDeadline,
      timeout: timeoutMs,
    });
    connected = true;
    // Capture the raw JSON-RPC result before Client's strict wire-schema decode
    // so tolerant callers (e.g. tools/list discovery) can still process valid
    // entries when one item fails strict SDK validation. Notifications never
    // clobber a captured result, and each POST resets the slot.
    const origOnMessage = transport.onmessage;
    transport.onmessage = (message) => {
      if ("id" in message) {
        if ("result" in message) {
          lastRawResult = message.result;
        } else if ("error" in message) {
          lastRawResult = undefined;
        }
      }
      origOnMessage?.(message);
    };
    const consumeRawResult = () => {
      const value = lastRawResult;
      lastRawResult = undefined;
      return value;
    };
    return await run(client, {
      signal: totalDeadline,
      timeout: timeoutMs,
      consumeRawResult,
    });
  } catch (error) {
    if (terminal.error) throw terminal.error;
    if (
      error instanceof Error &&
      error.message.startsWith("Server's protocol version is not supported:")
    ) {
      throw new McpClientError({ kind: "http", status: 400 }, error.message);
    }
    throw error;
  } finally {
    await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}

function isTimeoutError(error: unknown, depth = 0): boolean {
  if (depth > 4) return false;
  if (
    SdkError.isInstance(error) &&
    error.code === SdkErrorCode.RequestTimeout
  ) {
    return true;
  }
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return true;
    }
    if ("cause" in error && error.cause !== undefined) {
      return isTimeoutError(error.cause, depth + 1);
    }
  }
  return false;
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

function limitResponseBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  onOverflow: (err: McpClientError) => void,
): Response {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    response.body?.cancel().catch(() => {});
    const err = new McpClientError(
      { kind: "too_large" },
      "Upstream MCP server response exceeded size limit",
    );
    onOverflow(err);
    throw err;
  }
  if (!response.body) return response;

  let received = 0;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes) {
        const err = new McpClientError(
          { kind: "too_large" },
          "Upstream MCP server response exceeded size limit",
        );
        onOverflow(err);
        controller.error(err);
        return;
      }
      controller.enqueue(chunk);
    },
  });
  return new Response(response.body.pipeThrough(limiter, { signal }), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
