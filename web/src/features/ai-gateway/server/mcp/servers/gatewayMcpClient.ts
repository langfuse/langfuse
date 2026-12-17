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

const GATEWAY_MCP_REQUEST_TIMEOUT_MS = 10_000;
export const GATEWAY_MCP_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const DELETE_TIMEOUT_MS = 2_000;
const MAX_NON_FALLBACK_400_BYTES = 64 * 1024;
const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  GATEWAY_MCP_PROTOCOL_VERSION,
  GATEWAY_MCP_LEGACY_PROTOCOL_VERSION,
];
const SUPPORTED_MCP_PROTOCOL_VERSION_SET = new Set(
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
);
const MCP_SESSION_ID_PATTERN = /^[\x21-\x7E]+$/;
const MCP_CLIENT_INFO = {
  name: "langfuse-ai-gateway",
  version: "1.0.0",
};

export type DecryptedMcpAuthHeader = {
  name: string;
  value: string;
};

class McpResponseTooLargeError extends Error {
  constructor() {
    super("Upstream MCP server response exceeded size limit");
    this.name = "McpResponseTooLargeError";
  }
}

class McpRedirectError extends Error {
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

export type McpClientFailure =
  | { kind: "blocked" }
  | { kind: "redirect"; message: string }
  | { kind: "timeout" }
  | { kind: "http"; status: number }
  | { kind: "rpc"; code: number; message: string }
  | { kind: "too_large" }
  | { kind: "invalid_response" }
  | { kind: "unreachable" };

function isTimeoutErrorLike(error: unknown, depth = 0): boolean {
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
      return isTimeoutErrorLike(error.cause, depth + 1);
    }
  }
  return false;
}

export function classifyMcpClientError(error: unknown): McpClientFailure {
  if (error instanceof LLMValidationError) {
    return { kind: "blocked" };
  }
  if (error instanceof McpRedirectError) {
    return { kind: "redirect", message: error.message };
  }
  if (error instanceof McpResponseTooLargeError) {
    return { kind: "too_large" };
  }
  if (error instanceof McpClientHttpError) {
    return { kind: "http", status: error.status };
  }
  if (SdkHttpError.isInstance(error)) {
    return { kind: "http", status: error.status };
  }
  if (InsufficientScopeError.isInstance(error)) {
    return { kind: "http", status: 403 };
  }
  if (isTimeoutErrorLike(error)) {
    return { kind: "timeout" };
  }
  if (
    error instanceof Error &&
    error.message.startsWith("Server's protocol version is not supported:")
  ) {
    return { kind: "http", status: 400 };
  }
  if (ProtocolError.isInstance(error)) {
    return { kind: "rpc", code: error.code, message: error.message };
  }
  if (SdkError.isInstance(error)) {
    return { kind: "invalid_response" };
  }
  return { kind: "unreachable" };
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
  const timeoutMs = params.timeoutMs ?? GATEWAY_MCP_REQUEST_TIMEOUT_MS;
  const totalTimeoutMs = params.totalTimeoutMs ?? timeoutMs;
  const maxResponseBytes =
    params.maxResponseBytes ?? GATEWAY_MCP_MAX_RESPONSE_BYTES;
  const controller = new AbortController();
  const abortTimer = setTimeout(() => {
    const err = new Error("Upstream MCP request timed out");
    err.name = "TimeoutError";
    controller.abort(err);
  }, totalTimeoutMs);

  let connected = false;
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

    // Best-effort DELETE teardown must use its own live signal because the SDK
    // closes its transport AbortController when initialization fails.
    const signal =
      method === "DELETE"
        ? AbortSignal.timeout(DELETE_TIMEOUT_MS)
        : AbortSignal.any([
            ...(init?.signal ? [init.signal] : []),
            controller.signal,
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

    // Preserve HTTP 429 during negotiation instead of falling back to legacy initialize.
    if (response.status === 429) {
      await response.body?.cancel().catch(() => {});
      failFatal(
        new McpClientHttpError(429, "Upstream MCP server returned HTTP 429"),
      );
    }

    // Once connected, preserve every non-2xx HTTP status directly so HTTP 400
    // JSON-RPC errors or 403 insufficient_scope challenges are never misclassified.
    if (connected && method !== "DELETE" && !response.ok) {
      await response.body?.cancel().catch(() => {});
      failFatal(
        new McpClientHttpError(
          response.status,
          `Upstream MCP server returned HTTP ${response.status}`,
        ),
      );
    }

    // During negotiation, never fall back to legacy initialize on gateway
    // self-loops (`loop_detected`), header-metadata errors (-32020/-32021),
    // or self-contradictory -32022 errors that already list 2026-07-28.
    if (!connected && response.status === 400) {
      const text = await readLimited400Text(
        response,
        MAX_NON_FALLBACK_400_BYTES,
      );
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

  // `redirectPolicy: "follow"` disables the SDK's same-origin redirect helper;
  // `wrappedFetch` and `getGatewayFetch({ followRedirects: false })` enforce
  // strict manual redirect rejection.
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
      signal: controller.signal,
      timeout: timeoutMs,
    });
    const negotiated = client.getNegotiatedProtocolVersion();
    if (!negotiated || !SUPPORTED_MCP_PROTOCOL_VERSION_SET.has(negotiated)) {
      throw new McpClientHttpError(
        400,
        `Upstream MCP server negotiated unsupported protocol version: ${negotiated ?? "unknown"}`,
      );
    }
    connected = true;
    return await run(client, { signal: controller.signal, timeout: timeoutMs });
  } catch (error) {
    if (fatal.error) throw fatal.error;
    throw error;
  } finally {
    clearTimeout(abortTimer);
    await transport.terminateSession().catch(() => {});
    controller.abort();
    await client.close().catch(() => {});
  }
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
