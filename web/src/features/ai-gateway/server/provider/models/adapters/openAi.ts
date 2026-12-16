import { z } from "zod/v4";

import { getGatewayProviderDefinition } from "@/src/features/ai-gateway/server/provider/registry";
import { requestJson, standardHttpError } from "./shared";
import type { ModelDiscoveryAdapter } from "../types";

const UNKNOWN_CREATED_AT = new Date(0).toISOString();
const MISSING_MODEL_READ_SCOPE =
  /missing scopes:\s*.*\b(?:api\.)?model\.read\b/i;
// Unix seconds. A missing or malformed value must not fail discovery.
const unixTimestampSchema = z
  .number()
  .int()
  .nonnegative()
  .max(253_402_300_799)
  .optional()
  .catch(undefined);

// API contract: https://developers.openai.com/api/reference/resources/models/methods/list
const responseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      created: unixTimestampSchema,
      // Classic Azure OpenAI resources (`<resource>.openai.azure.com/openai/v1`) send `created_at` instead of `created`.
      created_at: unixTimestampSchema,
      // `YYYY-MM-DD`, or null when no shutdown is scheduled. A malformed value must not fail discovery.
      shutdown_date: z.string().nullish().catch(null),
    }),
  ),
});

export const openAiModelDiscoveryAdapter: ModelDiscoveryAdapter = {
  async fetchCatalog({ credential, baseURL, extraHeaders, fetcher }) {
    const definition = getGatewayProviderDefinition("OPENAI");
    const result = await requestJson({
      fetcher,
      url: new URL(`${baseURL ?? definition.baseUrl}${definition.modelsPath}`),
      headers: { ...extraHeaders, Authorization: `Bearer ${credential}` },
    });
    if (!result.success) return result;

    if (
      isOpenAiModelListingDenied(result.response, result.value) ||
      (Boolean(baseURL) && result.response.status === 404)
    ) {
      return { success: true, models: [], modelListingDenied: true };
    }

    const error = standardHttpError(result.response);
    if (error) return { success: false, error };

    const catalog = parseOpenAiModelList(result.value, "OPENAI");
    return catalog ?? { success: false, error: "provider_error" };
  },
};

export function parseOpenAiModelList(
  value: unknown,
  provider: "OPENAI" | "ANTHROPIC",
) {
  const parsed = responseSchema.safeParse(value);
  if (!parsed.success) return null;
  const now = Date.now();
  const available = parsed.data.data
    .map((model) => ({
      model,
      shutdownAt: parseShutdownDate(model.shutdown_date),
    }))
    .filter(({ shutdownAt }) => shutdownAt === null || shutdownAt > now);
  const shutdowns = available.flatMap(({ shutdownAt }) =>
    shutdownAt === null ? [] : [shutdownAt],
  );
  return {
    success: true as const,
    models: available.map(({ model }) => ({
      id: model.id,
      provider,
      canonicalSlug: model.id,
      displayName: model.id,
      createdAt: toCreatedAt(model.created ?? model.created_at),
    })),
    expiresAt: shutdowns.length > 0 ? Math.min(...shutdowns) : undefined,
  };
}

/**
 * Restricted OpenAI keys without Models Read (`api.model.read`) authenticate
 * cleanly (invalid keys get 401) but receive 403 on `GET /v1/models`.
 */
export function isOpenAiModelListingDenied(
  response: Response,
  body: unknown,
): boolean {
  if (response.status !== 403) return false;
  const message = extractOpenAiErrorMessage(body);
  return message !== null && MISSING_MODEL_READ_SCOPE.test(message);
}

function extractOpenAiErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("error" in body)) return null;
  const { error } = body as { error?: unknown };
  if (typeof error === "string") return error;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return null;
}

function toCreatedAt(createdSeconds: number | undefined) {
  return createdSeconds === undefined
    ? UNKNOWN_CREATED_AT
    : new Date(createdSeconds * 1000).toISOString();
}

/** Providers keep listing models past their shutdown date. Returns null for a missing or unparsable date. */
export function parseShutdownDate(shutdownDate: string | null | undefined) {
  if (!shutdownDate) return null;
  const shutdownAt = Date.parse(`${shutdownDate}T00:00:00Z`);
  return Number.isNaN(shutdownAt) ? null : shutdownAt;
}
