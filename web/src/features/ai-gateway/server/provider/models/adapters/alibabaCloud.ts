import { z } from "zod/v4";

import {
  alibabaCloudModelsUrl,
  GatewayAlibabaCloudConfigSchema,
} from "@/src/features/ai-gateway/server/provider/alibabaCloud";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import { parseShutdownDate } from "./openAi";
import { requestJson, standardHttpError } from "./shared";
import type {
  GatewayModelCatalogEntry,
  ModelDiscoveryAdapter,
  ModelDiscoveryError,
} from "../types";

const UNKNOWN_CREATED_AT = new Date(0).toISOString();
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const CHAT_CAPABILITIES = ["TG", "Reasoning", "VU"] as const;
const EMBEDDING_CAPABILITIES = ["TR"] as const;
const CHAT_API_FORMATS: readonly GatewayApiFormat[] = [
  "openai.responses",
  "openai.chat-completions",
  "anthropic.messages",
];
const EMBEDDING_API_FORMATS: readonly GatewayApiFormat[] = [
  "openai.embeddings",
];

// Model Studio's decision models speak TypeSafe System One (`/compatible-mode/v1/systemone`)
// with max_output_tokens = 0 rather than OpenAI chat/responses/decisions or Anthropic Messages.
const SYSTEM_ONE_DECISION_MODEL = /^decision-model(?:-|$)/i;

// API contract: https://docs.modelstudio.console.alibabacloud.com/en/model-studio/list-models
const modelItemSchema = z.object({
  model: z.string(),
  name: z.string().nullish().catch(null),
  published_time: z.string().nullish().catch(null),
  model_info: z
    .object({
      max_output_tokens: z.number().int().nonnegative().nullish().catch(null),
    })
    .nullish()
    .catch(null),
  inference_offline_info: z
    .object({
      offline_time: z.string().nullish().catch(null),
    })
    .nullish()
    .catch(null),
});

const responseSchema = z.object({
  success: z.boolean(),
  output: z
    .object({
      total: z.number().int().nonnegative(),
      page_no: z.number().int().positive(),
      page_size: z.number().int().positive(),
      models: z.array(modelItemSchema),
    })
    .nullish(),
});

type AlibabaModelItem = z.infer<typeof modelItemSchema>;

type PageQueryResult =
  | { success: true; models: AlibabaModelItem[] }
  | { success: false; error: ModelDiscoveryError };

export const alibabaCloudModelDiscoveryAdapter: ModelDiscoveryAdapter = {
  async fetchCatalog({ credential, config, fetcher }) {
    const parsedConfig = GatewayAlibabaCloudConfigSchema.safeParse(config);
    if (!parsedConfig.success) {
      return { success: false, error: "provider_error" };
    }
    const baseModelsUrl = alibabaCloudModelsUrl(parsedConfig.data);
    const headers = { Authorization: `Bearer ${credential}` };

    const [chatResult, embeddingResult] = await Promise.all([
      fetchModelPages({
        fetcher,
        baseModelsUrl,
        headers,
        capabilities: CHAT_CAPABILITIES,
      }),
      fetchModelPages({
        fetcher,
        baseModelsUrl,
        headers,
        capabilities: EMBEDDING_CAPABILITIES,
      }),
    ]);

    if (!chatResult.success) return chatResult;
    if (!embeddingResult.success) return embeddingResult;

    const now = Date.now();
    const seenIds = new Set<string>();
    const entries: Array<{
      entry: GatewayModelCatalogEntry;
      offlineAt: number | null;
    }> = [];

    const appendModels = (
      items: AlibabaModelItem[],
      apiFormats: readonly GatewayApiFormat[],
    ) => {
      for (const item of items) {
        if (seenIds.has(item.model)) continue;
        seenIds.add(item.model);
        const offlineAt = parseOfflineTime(
          item.inference_offline_info?.offline_time,
        );
        if (offlineAt !== null && offlineAt <= now) continue;
        entries.push({
          entry: {
            id: item.model,
            provider: "ALIBABA_CLOUD",
            canonicalSlug: item.model,
            displayName: item.name || item.model,
            createdAt: toCreatedAt(item.published_time),
            apiFormats: [...apiFormats],
          },
          offlineAt,
        });
      }
    };

    appendModels(
      chatResult.models.filter((item) => !isNonGenerativeDecisionModel(item)),
      CHAT_API_FORMATS,
    );
    appendModels(embeddingResult.models, EMBEDDING_API_FORMATS);

    const expiries = entries.flatMap(({ offlineAt }) =>
      offlineAt === null ? [] : [offlineAt],
    );
    return {
      success: true,
      models: entries.map(({ entry }) => entry),
      expiresAt: expiries.length > 0 ? Math.min(...expiries) : undefined,
    };
  },
};

async function fetchModelPages(params: {
  fetcher: typeof fetch;
  baseModelsUrl: URL;
  headers: Record<string, string>;
  capabilities: readonly string[];
}): Promise<PageQueryResult> {
  const models: AlibabaModelItem[] = [];
  for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo += 1) {
    const url = new URL(params.baseModelsUrl);
    url.searchParams.set("language", "en-US");
    url.searchParams.set("page_no", String(pageNo));
    url.searchParams.set("page_size", String(PAGE_SIZE));
    for (const capability of params.capabilities) {
      url.searchParams.append("capabilities", capability);
    }

    const result = await requestJson({
      fetcher: params.fetcher,
      url,
      headers: params.headers,
    });
    if (!result.success) return result;
    const error = standardHttpError(result.response);
    if (error) return { success: false, error };

    const parsed = responseSchema.safeParse(result.value);
    if (!parsed.success || !parsed.data.success || !parsed.data.output) {
      return { success: false, error: "provider_error" };
    }
    const { models: pageModels, total } = parsed.data.output;
    models.push(...pageModels);
    if (pageModels.length === 0 || models.length >= total) {
      return { success: true, models };
    }
  }
  return { success: false, error: "provider_error" };
}

function isNonGenerativeDecisionModel(item: AlibabaModelItem) {
  return (
    SYSTEM_ONE_DECISION_MODEL.test(item.model) ||
    item.model_info?.max_output_tokens === 0
  );
}

function toCreatedAt(publishedTime: string | null | undefined) {
  if (!publishedTime) return UNKNOWN_CREATED_AT;
  const normalized = publishedTime.includes("T")
    ? publishedTime
    : `${publishedTime.replace(" ", "T")}Z`;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed)
    ? UNKNOWN_CREATED_AT
    : new Date(parsed).toISOString();
}

function parseOfflineTime(offlineTime: string | null | undefined) {
  if (!offlineTime) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(offlineTime)) {
    return parseShutdownDate(offlineTime);
  }
  const normalized = offlineTime.includes("T")
    ? offlineTime
    : `${offlineTime.replace(" ", "T")}Z`;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}
