import { z } from "zod/v4";

import {
  type GatewayApiFormat,
  getGatewayProviderDefinition,
} from "@/src/features/ai-gateway/server/provider/registry";
import { requestJson, standardHttpError } from "./shared";
import type {
  GatewayModelCatalogEntry,
  ModelDiscoveryAdapter,
  ModelDiscoveryError,
} from "../types";

const UNKNOWN_CREATED_AT = new Date(0).toISOString();
const PAGE_SIZE = "200";
const MAX_PAGES = 20;
const MAX_ACCOUNT_PAGES = 5;
const MAX_ACCOUNTS = 5;
const ACCOUNT_DISCOVERY_TIMEOUT_MS = 3_000;
const SERVERLESS_FILTER = "supports_serverless=true";
const ACCOUNTS_PATH = "/v1/accounts";
const PUBLIC_FIREWORKS_ACCOUNT = "accounts/fireworks";
const ACCOUNT_NAME_PATTERN = /^accounts\/[A-Za-z0-9_-]+$/;
const RERANKER_MODEL_PATTERN = /rerank/i;

const CHAT_API_FORMATS: readonly GatewayApiFormat[] = [
  "openai.responses",
  "openai.chat-completions",
  "anthropic.messages",
];
const EMBEDDING_API_FORMATS: readonly GatewayApiFormat[] = [
  "openai.embeddings",
];

// API contract: `GET /v1/accounts/{account_id}/models` in
// https://docs.fireworks.ai/api-reference/list-models
const modelsResponseSchema = z.object({
  models: z.array(z.unknown()).optional().default([]),
  nextPageToken: z.string().nullish(),
});

// `google.type.Date`; zero fields denote an omitted component, so only a full
// calendar date schedules a shutdown.
const deprecationDateSchema = z
  .object({
    year: z.number().int().min(1).max(9999),
    month: z.number().int().min(1).max(12),
    day: z.number().int().min(1).max(31),
  })
  .nullish()
  .catch(null);

const modelSchema = z.object({
  name: z.string().min(1),
  displayName: z.string().nullish().catch(null),
  createTime: z.string().nullish().catch(null),
  state: z.string().nullish().catch(null),
  kind: z.string().nullish().catch(null),
  conversationConfig: z.unknown().nullish().catch(null),
  useHfApplyChatTemplate: z.boolean().nullish().catch(null),
  deprecationDate: deprecationDateSchema,
});

// API contracts: `GET /v1/accounts`, `GET /v1/accounts/{id}/deployments`,
// and `GET /v1/accounts/{id}/deployedModels`.
const accountsResponseSchema = z.object({
  accounts: z.array(z.unknown()).optional().default([]),
});

const accountSchema = z.object({
  name: z.string().regex(ACCOUNT_NAME_PATTERN),
});

const deploymentsResponseSchema = z.object({
  deployments: z.array(z.unknown()).optional().default([]),
  nextPageToken: z.string().nullish(),
});

const deploymentSchema = z.object({
  name: z.string().min(1),
  displayName: z.string().nullish().catch(null),
  baseModel: z.string().nullish().catch(null),
  createTime: z.string().nullish().catch(null),
  state: z.string().nullish().catch(null),
});

const deployedModelsResponseSchema = z.object({
  deployedModels: z.array(z.unknown()).optional().default([]),
  nextPageToken: z.string().nullish(),
});

const deployedModelSchema = z.object({
  name: z.string().min(1),
  displayName: z.string().nullish().catch(null),
  model: z.string().nullish().catch(null),
  default: z.boolean().nullish().catch(null),
  createTime: z.string().nullish().catch(null),
  state: z.string().nullish().catch(null),
});

// Lists Fireworks' public serverless models plus, best-effort, any ready
// dedicated deployments and deployed LoRAs in the key's account(s).
export const fireworksModelDiscoveryAdapter: ModelDiscoveryAdapter = {
  async fetchCatalog({ credential, baseURL, extraHeaders, fetcher }) {
    const definition = getGatewayProviderDefinition("FIREWORKS");
    const apiBaseUrl = baseURL ?? definition.baseUrl;
    const headers = { ...extraHeaders, Authorization: `Bearer ${credential}` };
    const [serverless, accountModels] = await Promise.all([
      fetchServerlessModels({
        modelsPath: definition.modelsPath,
        apiBaseUrl,
        headers,
        fetcher,
      }),
      fetchAccountDeployedModels({ apiBaseUrl, headers, fetcher }),
    ]);
    if (!serverless.success) return serverless;

    return {
      success: true,
      models: deduplicateModels([...serverless.models, ...accountModels]),
      expiresAt: serverless.expiresAt,
    };
  },
};

async function fetchServerlessModels(params: {
  modelsPath: string;
  apiBaseUrl: string;
  headers: Record<string, string>;
  fetcher: typeof fetch;
}): Promise<ServerlessModelsResult> {
  const now = Date.now();
  const models: GatewayModelCatalogEntry[] = [];
  const expiries: number[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const pageResult = await fetchModelsPage({ ...params, pageToken });
    if (!pageResult.success) return pageResult;

    for (const rawModel of pageResult.models) {
      const mapped = toServerlessCatalogEntry(rawModel, now);
      if (!mapped) continue;
      models.push(mapped.entry);
      if (mapped.expiresAt !== null) expiries.push(mapped.expiresAt);
    }

    if (!pageResult.nextPageToken) {
      return {
        success: true,
        models,
        expiresAt: expiries.length > 0 ? Math.min(...expiries) : undefined,
      };
    }
    pageToken = pageResult.nextPageToken;
  }

  return { success: false, error: "provider_error" };
}

async function fetchModelsPage(params: {
  modelsPath: string;
  apiBaseUrl: string;
  headers: Record<string, string>;
  fetcher: typeof fetch;
  pageToken: string | undefined;
}): Promise<ModelsPageResult> {
  const url = new URL(params.modelsPath, params.apiBaseUrl);
  url.searchParams.set("filter", SERVERLESS_FILTER);
  url.searchParams.set("pageSize", PAGE_SIZE);
  if (params.pageToken) url.searchParams.set("pageToken", params.pageToken);

  const result = await requestJson({
    fetcher: params.fetcher,
    url,
    headers: params.headers,
  });
  if (!result.success) return result;

  const error = standardHttpError(result.response);
  if (error) return { success: false, error };

  const parsed = modelsResponseSchema.safeParse(result.value);
  if (!parsed.success) return { success: false, error: "provider_error" };

  return {
    success: true,
    models: parsed.data.models,
    nextPageToken: parsed.data.nextPageToken ?? undefined,
  };
}

// Account deployments and LoRAs are an addition to the serverless catalog, so
// restricted keys or proxies without control-plane account routes only omit them.
async function fetchAccountDeployedModels(params: {
  apiBaseUrl: string;
  headers: Record<string, string>;
  fetcher: typeof fetch;
}): Promise<GatewayModelCatalogEntry[]> {
  const accounts = await fetchAccountNames(params);
  if (accounts.length === 0) return [];

  const entries = await Promise.all(
    accounts.map((accountName) =>
      fetchSingleAccountModels({ ...params, accountName }),
    ),
  );
  return entries.flat();
}

async function fetchAccountNames(params: {
  apiBaseUrl: string;
  headers: Record<string, string>;
  fetcher: typeof fetch;
}): Promise<string[]> {
  const url = new URL(ACCOUNTS_PATH, params.apiBaseUrl);
  url.searchParams.set("pageSize", PAGE_SIZE);
  const result = await requestJson({
    fetcher: params.fetcher,
    url,
    headers: params.headers,
    timeoutMs: ACCOUNT_DISCOVERY_TIMEOUT_MS,
  });
  if (!result.success || !result.response.ok) return [];

  const parsed = accountsResponseSchema.safeParse(result.value);
  if (!parsed.success) return [];

  const names: string[] = [];
  for (const entry of parsed.data.accounts) {
    const account = accountSchema.safeParse(entry);
    if (!account.success || account.data.name === PUBLIC_FIREWORKS_ACCOUNT) {
      continue;
    }
    names.push(account.data.name);
    if (names.length >= MAX_ACCOUNTS) break;
  }
  return names;
}

async function fetchSingleAccountModels(params: {
  apiBaseUrl: string;
  accountName: string;
  headers: Record<string, string>;
  fetcher: typeof fetch;
}): Promise<GatewayModelCatalogEntry[]> {
  const [deployments, deployedModels] = await Promise.all([
    fetchReadyDeployments(params),
    fetchDeployedLoRAs(params),
  ]);
  return [...deployments, ...deployedModels];
}

async function fetchReadyDeployments(params: {
  apiBaseUrl: string;
  accountName: string;
  headers: Record<string, string>;
  fetcher: typeof fetch;
}): Promise<GatewayModelCatalogEntry[]> {
  const entries: GatewayModelCatalogEntry[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_ACCOUNT_PAGES; page += 1) {
    const url = new URL(
      `/v1/${params.accountName}/deployments`,
      params.apiBaseUrl,
    );
    url.searchParams.set("pageSize", PAGE_SIZE);
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const result = await requestJson({
      fetcher: params.fetcher,
      url,
      headers: params.headers,
      timeoutMs: ACCOUNT_DISCOVERY_TIMEOUT_MS,
    });
    if (!result.success || !result.response.ok) return entries;

    const parsed = deploymentsResponseSchema.safeParse(result.value);
    if (!parsed.success) return entries;

    for (const raw of parsed.data.deployments) {
      const deployment = deploymentSchema.safeParse(raw);
      if (!deployment.success || deployment.data.state !== "READY") continue;
      entries.push({
        id: deployment.data.name,
        provider: "FIREWORKS",
        canonicalSlug: deployment.data.baseModel || deployment.data.name,
        displayName: deployment.data.displayName || deployment.data.name,
        createdAt: toCreatedAt(deployment.data.createTime),
      });
    }

    if (!parsed.data.nextPageToken) return entries;
    pageToken = parsed.data.nextPageToken;
  }

  return entries;
}

async function fetchDeployedLoRAs(params: {
  apiBaseUrl: string;
  accountName: string;
  headers: Record<string, string>;
  fetcher: typeof fetch;
}): Promise<GatewayModelCatalogEntry[]> {
  const entries: GatewayModelCatalogEntry[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_ACCOUNT_PAGES; page += 1) {
    const url = new URL(
      `/v1/${params.accountName}/deployedModels`,
      params.apiBaseUrl,
    );
    url.searchParams.set("pageSize", PAGE_SIZE);
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const result = await requestJson({
      fetcher: params.fetcher,
      url,
      headers: params.headers,
      timeoutMs: ACCOUNT_DISCOVERY_TIMEOUT_MS,
    });
    if (!result.success || !result.response.ok) return entries;

    const parsed = deployedModelsResponseSchema.safeParse(result.value);
    if (!parsed.success) return entries;

    for (const raw of parsed.data.deployedModels) {
      const deployed = deployedModelSchema.safeParse(raw);
      if (!deployed.success || deployed.data.state !== "DEPLOYED") continue;
      const id =
        deployed.data.default && deployed.data.model
          ? deployed.data.model
          : deployed.data.name;
      entries.push({
        id,
        provider: "FIREWORKS",
        canonicalSlug: deployed.data.model || deployed.data.name,
        displayName: deployed.data.displayName || id,
        createdAt: toCreatedAt(deployed.data.createTime),
      });
    }

    if (!parsed.data.nextPageToken) return entries;
    pageToken = parsed.data.nextPageToken;
  }

  return entries;
}

function toServerlessCatalogEntry(
  rawEntry: unknown,
  now: number,
): { entry: GatewayModelCatalogEntry; expiresAt: number | null } | null {
  const model = modelSchema.safeParse(rawEntry);
  if (!model.success || model.data.state === "UPLOADING") return null;

  const apiFormats = getModelApiFormats(model.data);
  if (!apiFormats) return null;

  const expiresAt = parseDeprecationDate(model.data.deprecationDate);
  if (expiresAt !== null && expiresAt <= now) return null;

  return {
    entry: {
      id: model.data.name,
      provider: "FIREWORKS",
      canonicalSlug: model.data.name,
      displayName: model.data.displayName || model.data.name,
      createdAt: toCreatedAt(model.data.createTime),
      apiFormats: [...apiFormats],
    },
    expiresAt,
  };
}

function getModelApiFormats(
  model: FireworksModel,
): readonly GatewayApiFormat[] | null {
  if (RERANKER_MODEL_PATTERN.test(model.name)) return null;
  if (model.kind === "EMBEDDING_MODEL") return EMBEDDING_API_FORMATS;
  const isChatModel =
    (model.conversationConfig !== null &&
      typeof model.conversationConfig === "object") ||
    model.useHfApplyChatTemplate === true;
  if (model.kind !== "DRAFT_ADDON" && isChatModel) {
    return CHAT_API_FORMATS;
  }
  return null;
}

function deduplicateModels(
  models: GatewayModelCatalogEntry[],
): GatewayModelCatalogEntry[] {
  const seen = new Set<string>();
  const unique: GatewayModelCatalogEntry[] = [];
  for (const model of models) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    unique.push(model);
  }
  return unique;
}

function parseDeprecationDate(
  date: FireworksModel["deprecationDate"],
): number | null {
  if (!date) return null;
  const timestamp = Date.UTC(date.year, date.month - 1, date.day);
  const parsed = new Date(timestamp);
  if (
    parsed.getUTCFullYear() !== date.year ||
    parsed.getUTCMonth() !== date.month - 1 ||
    parsed.getUTCDate() !== date.day
  ) {
    return null;
  }
  return timestamp;
}

function toCreatedAt(createTime: string | null | undefined) {
  if (!createTime) return UNKNOWN_CREATED_AT;
  const timestamp = Date.parse(createTime);
  return Number.isNaN(timestamp)
    ? UNKNOWN_CREATED_AT
    : new Date(timestamp).toISOString();
}

type FireworksModel = z.infer<typeof modelSchema>;

type ModelsPageResult =
  | { success: true; models: unknown[]; nextPageToken: string | undefined }
  | { success: false; error: ModelDiscoveryError };

type ServerlessModelsResult =
  | {
      success: true;
      models: GatewayModelCatalogEntry[];
      expiresAt: number | undefined;
    }
  | { success: false; error: ModelDiscoveryError };
