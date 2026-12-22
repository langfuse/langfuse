/* eslint-disable @typescript-eslint/no-use-before-define */
import { randomBytes } from "crypto";
import { Model, Prisma } from "../../";
import { instrumentAsync, logger, recordIncrement, redis } from "../";
import { LocalCache } from "../cache/localCache";
import { env } from "../../env";
import { Decimal } from "decimal.js";
import { prisma, type PrismaClient } from "../../db";
import type { PricingTierWithPrices } from "../pricing-tiers/types";
import {
  modelScopeRankSql,
  organizationModelsSql,
  visibleModelsSql,
} from "./modelVisibility";

export type ModelMatchProps = {
  projectId: string;
  model: string;
};

export type ModelWithPrices = {
  model: Model | null;
  pricingTiers: PricingTierWithPrices[];
};

export type OrganizationModelPriceMatch = {
  modelId: string;
  prices: Record<string, number>;
};

/**
 * Cache entries live in a namespace made of a global epoch (rotated when
 * default prices change) and a per-project epoch (rotated when the project's
 * visible models change). Clearing rotates an epoch; entries of the old
 * namespace are never read again and expire through their TTL.
 *
 * A missing epoch is a valid state, not a miss: when neither epoch exists the
 * key is `<prefix>:<projectId>:<model>`, so entries cached before epochs
 * existed stay hits. Reads therefore never create epochs, and an epoch must
 * outlive every entry written before it existed.
 */
type ModelMatchEpochs = { global: string | null; scope: string | null };
type ModelMatchEpochScope =
  | { type: "project"; id: string }
  | { type: "org"; id: string };
const ORG_PRICE_CACHE_MGET_CHUNK_SIZE = 500;

const PROJECT_EPOCH_TTL_SECONDS = Math.max(
  7 * 24 * 60 * 60,
  2 * env.LANGFUSE_CACHE_MODEL_MATCH_TTL_SECONDS,
);
const GLOBAL_EPOCH_TTL_SECONDS = Math.max(
  30 * 24 * 60 * 60,
  2 * env.LANGFUSE_CACHE_MODEL_MATCH_TTL_SECONDS,
);
const DEFAULT_LOCAL_CACHE_MODEL_MATCH_TTL_MS = 10_000;
const DEFAULT_LOCAL_CACHE_MODEL_MATCH_MAX = 20_000;
// This L1 cache is intentionally TTL-only. Cross-container consistency continues
// to come from Redis invalidation plus the short local TTL.
const modelMatchLocalCache = new LocalCache<ModelWithPrices>({
  namespace: "model_match",
  enabled: env.LANGFUSE_LOCAL_CACHE_MODEL_MATCH_ENABLED === "true",
  ttlMs: getPositiveNumberOrDefault(
    env.LANGFUSE_LOCAL_CACHE_MODEL_MATCH_TTL_MS,
    DEFAULT_LOCAL_CACHE_MODEL_MATCH_TTL_MS,
  ),
  max: getPositiveNumberOrDefault(
    env.LANGFUSE_LOCAL_CACHE_MODEL_MATCH_MAX,
    DEFAULT_LOCAL_CACHE_MODEL_MATCH_MAX,
  ),
});

const orgModelPriceLocalCache = new LocalCache<{
  match: OrganizationModelPriceMatch | null;
}>({
  namespace: "org_model_price",
  enabled: env.LANGFUSE_LOCAL_CACHE_MODEL_MATCH_ENABLED === "true",
  ttlMs: getPositiveNumberOrDefault(
    env.LANGFUSE_LOCAL_CACHE_MODEL_MATCH_TTL_MS,
    DEFAULT_LOCAL_CACHE_MODEL_MATCH_TTL_MS,
  ),
  max: getPositiveNumberOrDefault(
    env.LANGFUSE_LOCAL_CACHE_MODEL_MATCH_MAX,
    DEFAULT_LOCAL_CACHE_MODEL_MATCH_MAX,
  ),
});

export async function findModel(p: ModelMatchProps): Promise<ModelWithPrices> {
  return instrumentAsync(
    {
      name: "model-match",
      traceScope: "model-match",
    },
    async (span) => {
      if (logger.isLevelEnabled("debug")) {
        logger.debug(
          formatModelMatchDebugMessage("Resolving model match", {
            projectId: p.projectId,
            model: p.model,
            localCacheEnabled:
              env.LANGFUSE_LOCAL_CACHE_MODEL_MATCH_ENABLED === "true",
            redisCacheEnabled:
              env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "true",
          }),
        );
      }
      const localCacheKey = buildRedisModelKey(p, NO_EPOCHS);
      const { source, value } = await modelMatchLocalCache.getOrLoad(
        localCacheKey,
        async () => {
          // Resolved before Postgres so a fill that races a clear is written
          // into the namespace the clear has just retired.
          const epochs =
            env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "true"
              ? await getModelMatchEpochs({
                  type: "project",
                  id: p.projectId,
                })
              : null;
          const redisKey = epochs ? buildRedisModelKey(p, epochs) : null;
          const cachedResult = redisKey
            ? await getModelWithPricesFromRedis(p, redisKey)
            : null;
          if (cachedResult) {
            return {
              value: cachedResult,
              source: "redis",
            };
          }

          const postgresModel = await findModelInPostgres(p);
          if (postgresModel) {
            const pricingTiers = await findPricingTiersForModel(
              postgresModel.id,
            );

            if (redisKey) {
              await addModelWithPricingTiersToRedis(
                redisKey,
                postgresModel,
                pricingTiers,
              );
            }

            return {
              value: { model: postgresModel, pricingTiers },
              source: "postgres",
            };
          }

          if (redisKey) {
            await addModelNotFoundTokenToRedis(redisKey);
          }

          return {
            value: { model: null, pricingTiers: [] },
            source: "none",
          };
        },
      );

      if (!value || value.model === null) {
        span.setAttribute("model_match_source", source ?? "none");
        if (
          source === "none" &&
          env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "true"
        ) {
          span.setAttribute("model_cache_set", "true");
        }

        if (logger.isLevelEnabled("debug")) {
          logger.debug(
            formatModelMatchDebugMessage(
              "Model match resolved without a model",
              {
                projectId: p.projectId,
                model: p.model,
                source: source ?? "none",
                pricingTierCount: 0,
              },
            ),
          );
        }

        return { model: null, pricingTiers: [] };
      }

      span.setAttribute("model_match_source", source ?? "unknown");
      span.setAttribute("matched_model_id", value.model.id);
      if (source === "postgres") {
        span.setAttribute(
          "model_cache_set",
          String(env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "true"),
        );
      }

      if (logger.isLevelEnabled("debug")) {
        logger.debug(
          formatModelMatchDebugMessage("Model match resolved", {
            projectId: p.projectId,
            model: p.model,
            source: source ?? "unknown",
            matchedModelId: value.model.id,
            matchedModelName: value.model.modelName,
            pricingTierCount: value.pricingTiers.length,
          }),
        );
      }
      return value;
    },
  );
}

const formatModelMatchDebugMessage = (
  message: string,
  metadata: Record<string, unknown>,
): string => {
  try {
    return `${message} ${JSON.stringify(metadata)}`;
  } catch {
    return `${message} [unserializable]`;
  }
};

function getPositiveNumberOrDefault(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const clearModelMatchLocalCache = (): void => {
  modelMatchLocalCache.clear();
  orgModelPriceLocalCache.clear();
};

const getModelWithPricesFromRedis = async (
  p: ModelMatchProps,
  key: string,
): Promise<ModelWithPrices | null> => {
  try {
    const redisValue = await redis?.get(key);
    if (!redisValue) {
      recordIncrement("langfuse.model_match.cache_miss", 1);
      return null;
    }

    recordIncrement("langfuse.model_match.cache_hit", 1);

    if (redisValue === NOT_FOUND_TOKEN) {
      return { model: null, pricingTiers: [] };
    }

    const parsed = JSON.parse(redisValue);

    if (parsed.model !== undefined && parsed.pricingTiers !== undefined) {
      const model = redisModelToPrismaModel(parsed.model);
      const pricingTiers: PricingTierWithPrices[] = parsed.pricingTiers.map(
        (tier: any) => ({
          ...tier,
          prices: Object.entries(tier.prices).map(([usageType, price]) => ({
            usageType,
            price: new Decimal(price as string),
          })),
        }),
      );

      return { model, pricingTiers };
    }

    // Unknown format
    logger.warn(
      `Unknown cache format for model match: ${JSON.stringify(parsed)}`,
    );
    return null;
  } catch (error) {
    logger.error(
      `Error getting model for ${JSON.stringify(p)} from Redis`,
      error,
    );
    return null;
  }
};

export async function findPricingTiersForModel(
  modelId: string,
): Promise<PricingTierWithPrices[]> {
  if (!modelId) return [];

  const tiers = await prisma.pricingTier.findMany({
    where: { modelId },
    include: {
      prices: {
        select: {
          usageType: true,
          price: true,
        },
      },
    },
    orderBy: { priority: "asc" },
  });

  return tiers.map((tier) => ({
    id: tier.id,
    name: tier.name,
    isDefault: tier.isDefault,
    priority: tier.priority,
    conditions: tier.conditions as any, // Cast from JsonValue to PricingTierCondition[]
    prices: tier.prices,
  }));
}

export async function findModelInPostgres(
  p: ModelMatchProps,
): Promise<Model | null> {
  return matchVisibleModel(visibleModelsSql(p.projectId), p.model);
}

/**
 * Resolves a model name against an organization's own and Langfuse's
 * definitions, as a project without project definitions would. Uncached: it
 * serves previews, and the match cache is keyed per project.
 */
export async function findModelForOrganization(p: {
  organizationId: string;
  model: string;
}): Promise<ModelWithPrices> {
  const model = await matchVisibleModel(
    organizationModelsSql(p.organizationId),
    p.model,
  );
  if (!model) return { model: null, pricingTiers: [] };
  return { model, pricingTiers: await findPricingTiersForModel(model.id) };
}

/**
 * Matches a batch of model names against an organization's own and Langfuse's
 * definitions. Checks the org-scoped Redis cache first and runs one Postgres
 * batch query only for cache misses. Unmatched models and definitions with no
 * prices on any tier are omitted so callers treat absence as unpriced.
 */
export async function findOrganizationModelPrices(p: {
  organizationId: string;
  models: readonly string[];
  prismaClient?: PrismaClient;
}): Promise<Record<string, OrganizationModelPriceMatch>> {
  const uniqueModels = [
    ...new Set(p.models.filter((model) => model.length > 0)),
  ];
  if (uniqueModels.length === 0) return {};

  const result = new Map<string, OrganizationModelPriceMatch>();
  const localMisses: string[] = [];
  for (const modelName of uniqueModels) {
    const localHit = orgModelPriceLocalCache.get(
      getOrgModelPriceLocalCacheKey(p.organizationId, modelName),
    );
    if (localHit !== undefined) {
      if (localHit.match !== null) {
        result.set(modelName, localHit.match);
      }
    } else {
      localMisses.push(modelName);
    }
  }
  if (localMisses.length === 0) return Object.fromEntries(result);

  // Resolved before Postgres so a fill that races a clear lands in the retired epoch.
  const epochs =
    env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "true"
      ? await getModelMatchEpochs({ type: "org", id: p.organizationId })
      : null;

  let missedModels = localMisses;
  if (epochs) {
    const cached = await getOrganizationModelPricesFromRedis({
      organizationId: p.organizationId,
      models: localMisses,
      epochs,
    });
    if (cached) {
      const redisMissSet = new Set(cached.misses);
      for (const modelName of localMisses) {
        if (redisMissSet.has(modelName)) continue;
        const match = cached.hits.get(modelName) ?? null;
        orgModelPriceLocalCache.set(
          getOrgModelPriceLocalCacheKey(p.organizationId, modelName),
          { match },
        );
        if (match !== null) {
          result.set(modelName, match);
        }
      }
      missedModels = cached.misses;
    }
  }

  if (missedModels.length === 0) return Object.fromEntries(result);

  const db = p.prismaClient ?? prisma;
  // Drive the lateral join from visible_models so Postgres compiles each
  // match_pattern once per model definition instead of once per requested name.
  const rows = await db.$queryRaw<
    Array<{
      requestedModel: string;
      modelId: string;
      prices: Record<string, unknown> | null;
      hasAnyPrice: boolean;
    }>
  >(Prisma.sql`
    WITH visible_models AS MATERIALIZED (
      SELECT
        m.id,
        m.match_pattern,
        ${modelScopeRankSql("m")} AS scope_rank,
        m.start_date,
        m.updated_at
      FROM models m
      WHERE ${organizationModelsSql(p.organizationId, "m")}
    ),
    matched AS (
      SELECT DISTINCT ON (r.model_name)
        r.model_name AS "requestedModel",
        vm.id AS "modelId"
      FROM visible_models vm
      JOIN LATERAL (
        SELECT u.model_name
        FROM unnest(${missedModels}::text[]) AS u(model_name)
        WHERE u.model_name ~ vm.match_pattern
      ) r ON true
      ORDER BY
        r.model_name,
        vm.scope_rank,
        vm.start_date DESC NULLS LAST,
        vm.updated_at DESC,
        vm.id
    )
    SELECT
      matched."requestedModel",
      matched."modelId",
      COALESCE(
        (
          SELECT JSONB_OBJECT_AGG(p.usage_type, p.price)
          FROM prices p
          WHERE p.pricing_tier_id = (
            SELECT pt.id
            FROM pricing_tiers pt
            WHERE pt.model_id = matched."modelId"
            ORDER BY pt.is_default DESC, pt.priority ASC
            LIMIT 1
          )
        ),
        '{}'::jsonb
      ) AS "prices",
      EXISTS (
        SELECT 1
        FROM pricing_tiers pt
        INNER JOIN prices p ON p.pricing_tier_id = pt.id
        WHERE pt.model_id = matched."modelId"
      ) AS "hasAnyPrice"
    FROM matched
  `);

  const postgresHits = new Map<string, OrganizationModelPriceMatch>();
  for (const row of rows) {
    if (!row.hasAnyPrice) continue;
    const priceEntries: [string, number][] = [];
    for (const [usageType, value] of Object.entries(row.prices ?? {})) {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) {
        priceEntries.push([usageType, numeric]);
      }
    }
    const match: OrganizationModelPriceMatch = {
      modelId: row.modelId,
      prices: Object.fromEntries(priceEntries),
    };
    postgresHits.set(row.requestedModel, match);
    result.set(row.requestedModel, match);
  }

  for (const modelName of missedModels) {
    orgModelPriceLocalCache.set(
      getOrgModelPriceLocalCacheKey(p.organizationId, modelName),
      { match: postgresHits.get(modelName) ?? null },
    );
  }

  if (epochs) {
    await setOrganizationModelPricesInRedis({
      organizationId: p.organizationId,
      models: missedModels,
      hits: postgresHits,
      epochs,
    });
  }

  return Object.fromEntries(result);
}

function getOrgModelPriceLocalCacheKey(
  organizationId: string,
  modelName: string,
): string {
  return `${organizationId}:${modelName}`;
}

async function matchVisibleModel(
  visibility: Prisma.Sql,
  model: string,
): Promise<Model | null> {
  // either get the model from the existing observation
  // or match pattern on the user provided model name
  const modelCondition = model
    ? Prisma.sql`AND ${model} ~ match_pattern`
    : undefined;
  if (!modelCondition) return null;

  const sql = Prisma.sql`
    SELECT
      id,
      created_at AS "createdAt",
      updated_at AS "updatedAt",
      scope,
      project_id AS "projectId",
      organization_id AS "organizationId",
      model_name AS "modelName",
      match_pattern AS "matchPattern",
      start_date AS "startDate",
      input_price AS "inputPrice",
      output_price AS "outputPrice",
      total_price AS "totalPrice",
      unit,
      tokenizer_id AS "tokenizerId",
      tokenizer_config AS "tokenizerConfig"
    FROM
      models
    WHERE ${visibility}
    ${modelCondition}
    -- Scope wins over pattern specificity: any matching project model beats
    -- any matching organization model, which beats any Langfuse model.
    ORDER BY
      ${modelScopeRankSql()},
      start_date DESC NULLS LAST,
      updated_at DESC,
      id
    LIMIT 1
  `;

  const foundModels = await prisma.$queryRaw<Array<Model>>(sql);

  return foundModels[0] ?? null;
}

const NOT_FOUND_TOKEN = "LANGFUSE_MODEL_MATCH_NOT_FOUND" as const;

const addModelNotFoundTokenToRedis = async (key: string) => {
  try {
    await redis?.set(
      key,
      NOT_FOUND_TOKEN,
      "EX",
      env.LANGFUSE_CACHE_MODEL_MATCH_TTL_SECONDS,
    );
  } catch (error) {
    logger.error(
      `Error adding model not found token for ${key} to Redis`,
      error,
    );
  }
};

const addModelWithPricingTiersToRedis = async (
  key: string,
  model: Model,
  pricingTiers: PricingTierWithPrices[],
) => {
  try {
    const cachedPricingTiers = pricingTiers.map((tier) => {
      return {
        ...tier,
        prices: Object.fromEntries(
          tier.prices.map((p) => [p.usageType, p.price]),
        ),
      };
    });

    await redis?.set(
      key,
      JSON.stringify({ model, pricingTiers: cachedPricingTiers }),
      "EX",
      env.LANGFUSE_CACHE_MODEL_MATCH_TTL_SECONDS,
    );
  } catch (error) {
    logger.error(
      `Error adding model with pricing tiers for ${key} to Redis`,
      error,
    );
  }
};

const NO_EPOCHS: ModelMatchEpochs = { global: null, scope: null };

const formatEpochSegment = (epochs: ModelMatchEpochs) =>
  `${epochs.global ?? "-"}.${epochs.scope ?? "-"}`;

const buildRedisModelKey = (p: ModelMatchProps, epochs: ModelMatchEpochs) => {
  // Encoded model names contain no ":", so the namespace segment is unambiguous.
  const uriEncodedModel = encodeURIComponent(p.model);
  const projectKey = `${getModelMatchKeyPrefix()}:${p.projectId}`;
  if (epochs.global === null && epochs.scope === null) {
    return `${projectKey}:${uriEncodedModel}`;
  }
  return `${projectKey}:${formatEpochSegment(epochs)}:${uriEncodedModel}`;
};

const buildRedisOrganizationPriceKey = (
  organizationId: string,
  model: string,
  epochs: ModelMatchEpochs,
) =>
  `${getModelMatchKeyPrefix()}:org:${organizationId}:${formatEpochSegment(epochs)}:${encodeURIComponent(model)}`;

/** Redis key under which a match for `p` is currently cached. */
export const getRedisModelKey = async (p: ModelMatchProps) => {
  const epochs = await getModelMatchEpochs({
    type: "project",
    id: p.projectId,
  });
  return epochs ? buildRedisModelKey(p, epochs) : null;
};

const getGlobalEpochKey = () => `${getModelMatchKeyPrefix()}:epoch:global`;

const getScopeEpochKey = (scope: ModelMatchEpochScope) =>
  `${getModelMatchKeyPrefix()}:epoch:${scope.type}:${scope.id}`;

const newEpochToken = () => randomBytes(6).toString("base64url");

/** Returns null when Redis is unavailable, so callers skip the cache. */
const getModelMatchEpochs = async (
  scope: ModelMatchEpochScope,
): Promise<ModelMatchEpochs | null> => {
  if (!redis) return null;

  try {
    // Both keys share the prefix hash tag, so MGET is valid on a cluster.
    const [global, scopeEpoch] = await redis.mget(
      getGlobalEpochKey(),
      getScopeEpochKey(scope),
    );
    return { global: global ?? null, scope: scopeEpoch ?? null };
  } catch (error) {
    logger.error(
      `Error reading ${scope.type} model cache epochs for ${scope.id}`,
      error,
    );
    return null;
  }
};

const parseCachedOrganizationModelPrice = (
  raw: string,
): OrganizationModelPriceMatch | null => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("modelId" in parsed) ||
      typeof parsed.modelId !== "string" ||
      !("prices" in parsed) ||
      !parsed.prices ||
      typeof parsed.prices !== "object" ||
      Array.isArray(parsed.prices)
    ) {
      return null;
    }
    const priceEntries: [string, number][] = [];
    for (const [usageType, value] of Object.entries(parsed.prices)) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return null;
      priceEntries.push([usageType, numeric]);
    }
    return {
      modelId: parsed.modelId,
      prices: Object.fromEntries(priceEntries),
    };
  } catch {
    return null;
  }
};

const getOrganizationModelPricesFromRedis = async (params: {
  organizationId: string;
  models: readonly string[];
  epochs: ModelMatchEpochs;
}): Promise<{
  hits: Map<string, OrganizationModelPriceMatch>;
  misses: string[];
} | null> => {
  if (!redis) return null;

  try {
    const hits = new Map<string, OrganizationModelPriceMatch>();
    const misses: string[] = [];
    for (
      let offset = 0;
      offset < params.models.length;
      offset += ORG_PRICE_CACHE_MGET_CHUNK_SIZE
    ) {
      const chunk = params.models.slice(
        offset,
        offset + ORG_PRICE_CACHE_MGET_CHUNK_SIZE,
      );
      const keys = chunk.map((model) =>
        buildRedisOrganizationPriceKey(
          params.organizationId,
          model,
          params.epochs,
        ),
      );
      const values = await redis.mget(...keys);
      for (let i = 0; i < chunk.length; i++) {
        const model = chunk[i]!;
        const value = values[i];
        if (value == null) {
          misses.push(model);
          continue;
        }
        if (value === NOT_FOUND_TOKEN) continue;
        const parsed = parseCachedOrganizationModelPrice(value);
        if (parsed) {
          hits.set(model, parsed);
        } else {
          misses.push(model);
        }
      }
    }
    return { hits, misses };
  } catch (error) {
    logger.error(
      `Error reading organization model prices from Redis for ${params.organizationId}`,
      error,
    );
    return null;
  }
};

const setOrganizationModelPricesInRedis = async (params: {
  organizationId: string;
  models: readonly string[];
  hits: ReadonlyMap<string, OrganizationModelPriceMatch>;
  epochs: ModelMatchEpochs;
}): Promise<void> => {
  if (!redis || params.models.length === 0) return;

  try {
    const ttl = env.LANGFUSE_CACHE_MODEL_MATCH_TTL_SECONDS;
    // All keys share the prefix hash tag, so one pipeline is valid on a cluster.
    const pipeline = redis.pipeline();
    for (const model of params.models) {
      const key = buildRedisOrganizationPriceKey(
        params.organizationId,
        model,
        params.epochs,
      );
      const hit = params.hits.get(model);
      const payload = hit ? JSON.stringify(hit) : NOT_FOUND_TOKEN;
      pipeline.set(key, payload, "EX", ttl);
    }
    const results = await pipeline.exec();
    const pipelineError = results?.find(([error]) => error != null)?.[0];
    if (pipelineError) throw pipelineError;
  } catch (error) {
    logger.error(
      `Error caching organization model prices in Redis for ${params.organizationId}`,
      error,
    );
  }
};

const getModelMatchKeyPrefix = () => {
  if (env.REDIS_CLUSTER_ENABLED === "true") {
    // Use hash tags for Redis cluster compatibility
    // This ensures all model cache keys are placed on the same hash slot
    return "{model-price-tiers}";
  }
  return "model-price-tiers";
};

export const redisModelToPrismaModel = (
  redisModel: Omit<Model, "scope" | "organizationId"> & {
    scope?: Model["scope"];
    organizationId?: Model["organizationId"];
  },
): Model => {
  return {
    ...redisModel,
    // Entries cached before the scope or organization columns existed only ever held project or Langfuse rows.
    scope: redisModel.scope ?? (redisModel.projectId ? "PROJECT" : "LANGFUSE"),
    organizationId: redisModel.organizationId ?? null,
    createdAt: new Date(redisModel.createdAt),
    updatedAt: new Date(redisModel.updatedAt),
    inputPrice:
      redisModel.inputPrice !== null && redisModel.inputPrice !== undefined
        ? new Decimal(redisModel.inputPrice)
        : null,
    outputPrice:
      redisModel.outputPrice !== null && redisModel.outputPrice !== undefined
        ? new Decimal(redisModel.outputPrice)
        : null,
    totalPrice:
      redisModel.totalPrice !== null && redisModel.totalPrice !== undefined
        ? new Decimal(redisModel.totalPrice)
        : null,
    startDate:
      redisModel.startDate !== null && redisModel.startDate !== undefined
        ? new Date(redisModel.startDate)
        : null,
  };
};

/**
 * A failed clear is not thrown, so the committed change it follows is not
 * reported as failed; the stale matches it leaves live until their TTL. Count
 * failures so they can be alerted on.
 */
const recordCacheClearFailure = (
  scope: "project" | "organization" | "global",
) => recordIncrement("langfuse.model_match.cache_clear_failed", 1, { scope });

export async function clearModelCacheForProject(
  projectId: string,
): Promise<void> {
  if (env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "false" || !redis) {
    return;
  }

  try {
    await redis.set(
      getScopeEpochKey({ type: "project", id: projectId }),
      newEpochToken(),
      "EX",
      PROJECT_EPOCH_TTL_SECONDS,
    );
  } catch (error) {
    recordCacheClearFailure("project");
    logger.error(
      `Error clearing model cache for project ${projectId}: ${error}`,
    );
  }
}

/**
 * Clears cached matches of the organization and every project in it. Call
 * after changing an organization's model definitions.
 */
export async function clearModelCacheForOrganization(
  orgId: string,
): Promise<void> {
  orgModelPriceLocalCache.clear();
  if (env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "false" || !redis) {
    return;
  }

  try {
    const projects = await prisma.project.findMany({
      where: { orgId },
      select: { id: true },
    });

    // Epoch keys share the prefix hash tag, so one pipeline is valid on a cluster.
    const pipeline = redis.pipeline();
    pipeline.set(
      getScopeEpochKey({ type: "org", id: orgId }),
      newEpochToken(),
      "EX",
      PROJECT_EPOCH_TTL_SECONDS,
    );
    for (const { id } of projects) {
      pipeline.set(
        getScopeEpochKey({ type: "project", id }),
        newEpochToken(),
        "EX",
        PROJECT_EPOCH_TTL_SECONDS,
      );
    }
    const results = await pipeline.exec();
    const pipelineError = results?.find(([error]) => error != null)?.[0];
    if (pipelineError) throw pipelineError;
  } catch (error) {
    recordCacheClearFailure("organization");
    logger.error(
      `Error clearing model cache for organization ${orgId}: ${error}`,
    );
  }
}

/**
 * Retires every cached match. Runs on each worker start, so concurrent starts
 * may rotate the epoch more than once; each rotation only costs cache misses.
 */
export async function clearFullModelCache() {
  if (env.LANGFUSE_CACHE_MODEL_MATCH_ENABLED === "false" || !redis) {
    return;
  }

  try {
    await redis.set(
      getGlobalEpochKey(),
      newEpochToken(),
      "EX",
      GLOBAL_EPOCH_TTL_SECONDS,
    );
    logger.info("Cleared full model cache.");
  } catch (error) {
    recordCacheClearFailure("global");
    logger.error(`Error clearing full model cache: ${error}`);
  }
}
