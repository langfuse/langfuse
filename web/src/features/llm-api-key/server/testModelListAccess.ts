import { STATUS_CODES } from "node:http";
import { z } from "zod/v4";

import { LLMAdapter } from "@langfuse/shared";
import {
  createSecureLlmFetch,
  toAnthropicBaseURL,
  trimTrailingSlashes,
} from "@langfuse/shared/src/server";

const DEFAULT_BASE_URLS = {
  [LLMAdapter.OpenAI]: "https://api.openai.com/v1",
  [LLMAdapter.Anthropic]: "https://api.anthropic.com/v1",
} as const;
const ANTHROPIC_API_VERSION = "2023-06-01";
const MODEL_LIST_TIMEOUT_MS = 10_000;
const MISSING_MODEL_READ_SCOPE =
  /missing scopes:\s*.*\b(?:api\.)?model\.read\b/i;
const modelListSchema = z.object({ data: z.array(z.unknown()) });
const providerErrorSchema = z.object({
  error: z.union([z.string(), z.object({ message: z.string() })]),
});

/**
 * Checks an OpenAI or Anthropic key by listing the endpoint's models, so the
 * test does not depend on the endpoint serving a fixed default model.
 * Throws a readable error when the endpoint rejects the key.
 */
export async function testModelListAccess(params: {
  adapter: ModelListAdapter;
  secretKey: string;
  baseURL?: string | null;
  extraHeaders?: Record<string, string>;
}) {
  const extraHeaders = params.extraHeaders ?? {};
  const secureFetch = createSecureLlmFetch({
    logContext: "LLM connection test",
    additionalSensitiveHeaders: ["x-api-key", ...Object.keys(extraHeaders)],
  });
  const url = `${getApiBaseURL(params.adapter, params.baseURL)}/models`;
  const listModels = (authHeaders: Record<string, string>) =>
    secureFetch(url, {
      method: "GET",
      headers: buildHeaders(authHeaders, extraHeaders),
      signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS),
    });

  let response = await listModels(
    getAuthHeaders(params.adapter, params.secretKey),
  );
  // Gateways in front of Anthropic models often expect a bearer token instead of `x-api-key`.
  if (
    params.adapter === LLMAdapter.Anthropic &&
    params.baseURL &&
    response.status === 401
  ) {
    const bearerResponse = await listModels({
      authorization: `Bearer ${params.secretKey}`,
      "anthropic-version": ANTHROPIC_API_VERSION,
    });
    if (bearerResponse.ok) response = bearerResponse;
  }

  const body: unknown = await response.json().catch(() => null);
  if (response.ok && modelListSchema.safeParse(body).success) return;
  if (
    isModelListingDenied({
      adapter: params.adapter,
      baseURL: params.baseURL,
      status: response.status,
      body,
    })
  ) {
    return;
  }
  throw new Error(describeFailure(response, body));
}

function getApiBaseURL(adapter: ModelListAdapter, baseURL?: string | null) {
  switch (adapter) {
    case LLMAdapter.OpenAI:
      return baseURL
        ? trimTrailingSlashes(baseURL)
        : DEFAULT_BASE_URLS[adapter];
    case LLMAdapter.Anthropic:
      return toAnthropicBaseURL(baseURL) ?? DEFAULT_BASE_URLS[adapter];
  }
}

function getAuthHeaders(
  adapter: ModelListAdapter,
  secretKey: string,
): Record<string, string> {
  switch (adapter) {
    case LLMAdapter.OpenAI:
      return { authorization: `Bearer ${secretKey}` };
    case LLMAdapter.Anthropic:
      return {
        "x-api-key": secretKey,
        "anthropic-version": ANTHROPIC_API_VERSION,
      };
  }
}

/** Extra headers override the defaults, as they do on completion calls. */
function buildHeaders(
  authHeaders: Record<string, string>,
  extraHeaders: Record<string, string>,
) {
  const headers = new Headers(authHeaders);
  for (const [name, value] of Object.entries(extraHeaders)) {
    headers.set(name, value);
  }
  return headers;
}

/**
 * The key authenticates but cannot list models: an OpenAI key without the
 * model read scope, or a custom endpoint without a `/models` route.
 */
function isModelListingDenied(params: {
  adapter: ModelListAdapter;
  baseURL?: string | null;
  status: number;
  body: unknown;
}) {
  if (params.status === 404) return Boolean(params.baseURL);
  if (params.status !== 403 || params.adapter !== LLMAdapter.OpenAI) {
    return false;
  }
  const message = getProviderErrorMessage(params.body);
  return message !== undefined && MISSING_MODEL_READ_SCOPE.test(message);
}

function describeFailure(response: Response, body: unknown) {
  const status =
    `${response.status} ${STATUS_CODES[response.status] ?? response.statusText}`.trim();
  if (response.ok) {
    return `Listing models returned ${status} without a model list. Check the base URL.`;
  }
  const message = getProviderErrorMessage(body);
  if (message === undefined) return `Listing models failed with ${status}`;
  return `Listing models failed with ${status}: ${message}`;
}

function getProviderErrorMessage(body: unknown) {
  const parsed = providerErrorSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { error } = parsed.data;
  return typeof error === "string" ? error : error.message;
}

type ModelListAdapter = LLMAdapter.OpenAI | LLMAdapter.Anthropic;
