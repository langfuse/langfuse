import { z } from "zod/v4";

import { getGatewayProviderDefinition } from "@/src/features/ai-gateway/server/provider/registry";
import { parseOpenAiModelList } from "./openAi";
import {
  ANTHROPIC_API_VERSION,
  requestProviderJson,
  standardHttpError,
} from "./shared";
import type { GatewayModelCatalogEntry, ModelDiscoveryAdapter } from "../types";

// API contract: https://platform.claude.com/docs/en/api/models/list
const responseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      display_name: z.string(),
      created_at: z.iso.datetime(),
      // The list omits retired models by default; filtering them too keeps that guarantee if the default changes.
      lifecycle: z.string().optional().catch(undefined),
    }),
  ),
  has_more: z.boolean(),
  last_id: z.string().nullable().optional(),
});

export const anthropicModelDiscoveryAdapter: ModelDiscoveryAdapter = {
  async fetchCatalog({ credential, baseURL, extraHeaders, fetcher }) {
    const definition = getGatewayProviderDefinition("ANTHROPIC");
    const models: GatewayModelCatalogEntry[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < 100; page += 1) {
      const url = new URL(
        `${baseURL ?? definition.baseUrl}${definition.modelsPath}`,
      );
      url.searchParams.set("limit", "1000");
      if (cursor) url.searchParams.set("after_id", cursor);

      const result = await requestProviderJson({
        fetcher,
        url,
        credential,
        authType: definition.authType,
        defaultHeaders: { "anthropic-version": ANTHROPIC_API_VERSION },
        extraHeaders,
        fallbackToBearerOn401: Boolean(baseURL),
      });
      if (!result.success) return result;

      if (baseURL && page === 0 && result.response.status === 404) {
        return { success: true, models: [], modelListingDenied: true };
      }

      const error = standardHttpError(result.response);
      if (error) return { success: false, error };

      const parsed = responseSchema.safeParse(result.value);
      if (!parsed.success) {
        // Multi-protocol gateways behind a custom base URL often serve `/v1/models`
        // in the OpenAI shape without Anthropic pagination or display metadata.
        if (baseURL && page === 0) {
          const openAiCatalog = parseOpenAiModelList(result.value, "ANTHROPIC");
          if (openAiCatalog) return openAiCatalog;
        }
        return { success: false, error: "provider_error" };
      }
      models.push(
        ...parsed.data.data
          .filter((model) => model.lifecycle !== "retired")
          .map((model) => ({
            id: model.id,
            provider: "ANTHROPIC" as const,
            canonicalSlug: model.id,
            displayName: model.display_name,
            createdAt: model.created_at,
          })),
      );

      if (!parsed.data.has_more) {
        return { success: true, models };
      }
      if (!parsed.data.last_id) {
        return { success: false, error: "provider_error" };
      }
      cursor = parsed.data.last_id;
    }

    return { success: false, error: "provider_error" };
  },
};
