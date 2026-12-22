import type { ModelDiscoveryError } from "../types";

export const ANTHROPIC_API_VERSION = "2023-06-01";

export type JsonRequestResult =
  | { success: true; response: Response; value: unknown }
  | { success: false; error: "timeout" };

export async function requestJson(params: {
  fetcher: typeof fetch;
  url: URL;
  headers: Record<string, string>;
  timeoutMs?: number;
}): Promise<JsonRequestResult> {
  let response: Response;
  try {
    response = await params.fetcher(params.url, {
      method: "GET",
      headers: params.headers,
      signal: AbortSignal.timeout(params.timeoutMs ?? 10_000),
      redirect: "error",
    });
  } catch {
    return { success: false, error: "timeout" };
  }

  return {
    success: true,
    response,
    value: await response.json().catch(() => null),
  };
}

/**
 * Sends a GET request with the provider's primary auth header. When
 * `fallbackToBearerOn401` is set on an `x-api-key` provider (custom Anthropic
 * base URLs), a 401 retries once with Bearer auth for multi-protocol gateways
 * that serve `/models` with Bearer while accepting `x-api-key` on `/messages`.
 * Keeps the primary 401 unless the Bearer retry returns a usable 2xx response.
 */
export async function requestProviderJson(params: {
  fetcher: typeof fetch;
  url: URL;
  credential: string;
  authType: "bearer" | "x-api-key";
  defaultHeaders?: Record<string, string>;
  extraHeaders: Record<string, string>;
  fallbackToBearerOn401?: boolean;
  isUsable?: (body: unknown) => boolean;
  timeoutMs?: number;
}): Promise<JsonRequestResult> {
  const primary = await requestJson({
    fetcher: params.fetcher,
    url: params.url,
    headers: buildProviderHeaders({
      credential: params.credential,
      authType: params.authType,
      defaultHeaders: params.defaultHeaders,
      extraHeaders: params.extraHeaders,
    }),
    timeoutMs: params.timeoutMs,
  });

  if (
    !params.fallbackToBearerOn401 ||
    params.authType !== "x-api-key" ||
    !primary.success ||
    primary.response.status !== 401
  ) {
    return primary;
  }

  const fallback = await requestJson({
    fetcher: params.fetcher,
    url: params.url,
    headers: buildProviderHeaders({
      credential: params.credential,
      authType: "bearer",
      defaultHeaders: params.defaultHeaders,
      extraHeaders: params.extraHeaders,
    }),
    timeoutMs: params.timeoutMs,
  });

  if (
    fallback.success &&
    fallback.response.ok &&
    params.isUsable?.(fallback.value) !== false
  ) {
    return fallback;
  }
  return primary;
}

export function standardHttpError(
  response: Response,
): ModelDiscoveryError | null {
  if (response.status === 401 || response.status === 403) return "unauthorized";
  if (response.status === 429) return "rate_limited";
  return response.ok ? null : "provider_error";
}

function buildProviderHeaders(params: {
  credential: string;
  authType: "bearer" | "x-api-key";
  defaultHeaders?: Record<string, string>;
  extraHeaders: Record<string, string>;
}) {
  const headers: Record<string, string> = {};
  const extraLowerNames = new Set(
    Object.keys(params.extraHeaders).map((name) => name.toLowerCase()),
  );
  for (const [name, value] of Object.entries(params.defaultHeaders ?? {})) {
    if (!extraLowerNames.has(name.toLowerCase())) {
      headers[name] = value;
    }
  }
  Object.assign(headers, params.extraHeaders);
  if (params.authType === "x-api-key") {
    headers["x-api-key"] = params.credential;
  } else {
    headers.Authorization = `Bearer ${params.credential}`;
  }
  return headers;
}
