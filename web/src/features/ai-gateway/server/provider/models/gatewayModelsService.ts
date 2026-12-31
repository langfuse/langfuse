import type { GatewayProvider, PrismaClient } from "@langfuse/shared/src/db";
import {
  findOrganizationModelPrices,
  logger,
  redis as defaultRedis,
} from "@langfuse/shared/src/server";
import type { Cluster, Redis } from "ioredis";

import type { GatewayPolicyRequestOptions } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import type { GatewayApiKeyAuthContext } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GATEWAY_VIRTUAL_MODEL_NAMESPACE } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelTargetValue";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { getBedrockModelApiFormats } from "@/src/features/ai-gateway/fns/getBedrockModelApiFormats";
import { isGatewayApiFamily } from "@/src/features/ai-gateway/fns/isGatewayApiFamily";
import { getVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/fns/virtualModels/getVirtualModelTargetApiFormats";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GATEWAY_PROVIDER_NAMES } from "@/src/features/ai-gateway/constants/gatewayProviders";
import {
  type GatewayApiFormat,
  gatewayApiFormats,
  providerSupportsApiFormat,
} from "@/src/features/ai-gateway/server/provider/registry";
import { getServerVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/server/virtualModels/getServerVirtualModelTargetApiFormats";
import { GatewayVirtualModelRepository } from "@/src/features/ai-gateway/server/virtualModels/gatewayVirtualModelRepository";
import { GatewayVirtualModelStoredStepsSchema } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  type GatewayModelCatalogEntry,
  GatewayModelCatalogService,
} from "./gatewayModelCatalogService";
import { GatewayModelsRepository } from "./gatewayModelsRepository";

export class GatewayModelsService {
  private readonly prisma: PrismaClient;
  private readonly repository: GatewayModelsRepository;
  private readonly virtualModelRepository: GatewayVirtualModelRepository;
  private readonly modelCatalogService: GatewayModelCatalogService;

  constructor(
    prisma: PrismaClient,
    redis: Redis | Cluster | null = defaultRedis,
  ) {
    this.prisma = prisma;
    this.repository = new GatewayModelsRepository(prisma);
    this.virtualModelRepository = new GatewayVirtualModelRepository(prisma);
    this.modelCatalogService = new GatewayModelCatalogService(prisma, redis);
  }

  async list(params: {
    context: GatewayApiKeyAuthContext;
    apiFormat: GatewayApiFormat;
    hopChain?: string;
  }) {
    const [connections, virtualModels] = await Promise.all([
      this.repository.getConnections({
        organizationId: params.context.organizationId,
        providers: GATEWAY_PROVIDER_NAMES.filter((provider) =>
          providerListsModelsFor(provider, params.apiFormat),
        ) as GatewayProvider[],
      }),
      this.virtualModelRepository.findAllForOrganization(
        params.context.organizationId,
      ),
    ]);
    const results = await Promise.all(
      connections.map(async (connection) => ({
        connection,
        catalog: await this.modelCatalogService.getModelCatalog({
          organizationId: params.context.organizationId,
          connectionId: connection.id,
          hopChain: params.hopChain,
        }),
      })),
    );
    const successfulResults = results.filter(
      (result) => result.catalog.success,
    );
    for (const { connection, catalog } of results) {
      if (!catalog.success) {
        logger.warn("Failed to discover models for AI Gateway connection", {
          organizationId: params.context.organizationId,
          connectionId: connection.id,
          connectionName: connection.name,
          error: catalog.error,
        });
      }
    }
    if (results.length > 0 && successfulResults.length === 0) {
      throw new GatewayControlPlaneError(
        "Gateway model discovery is temporarily unavailable",
        503,
        "model_discovery_unavailable",
      );
    }

    const policy = compileGatewayModelAccessPolicies(
      params.context.modelAccessPolicies,
    );
    const modelsNeedingPriceCheck = new Set<string>();
    const evaluated = successfulResults.map(({ connection, catalog }) => {
      if (!catalog.success) return { connection, models: [] };
      const reportsBilledCost = providerReportsBilledCost(connection.provider);
      const models = catalog.models.flatMap((model) => {
        if (!modelMatchesApiFormat(model, params.apiFormat)) {
          return [];
        }
        const slug = formatGatewayModelSlug(connection.name, model.id);
        if (!matchesGatewayPatterns(params.context.keyAllowedModels, slug)) {
          return [];
        }
        const verdict = policy.evaluate(slug);
        if (verdict === "denied") return [];
        const needsPrice = verdict === "needs_price" && !reportsBilledCost;
        if (needsPrice) modelsNeedingPriceCheck.add(model.id);
        const requestOptions = policy.resolveRequestOptions(slug, {
          isPriced: needsPrice || reportsBilledCost,
        });
        return [{ model, needsPrice, requestOptions }];
      });
      return { connection, models };
    });

    const catalogModelByTarget = new Map<string, GatewayModelCatalogEntry>();
    const catalogAvailableConnections = new Set<string>();
    for (const { connection, catalog } of successfulResults) {
      if (!catalog.success) continue;
      catalogAvailableConnections.add(connection.id);
      for (const model of catalog.models) {
        catalogModelByTarget.set(
          formatVirtualModelTargetValue(connection.id, model.id),
          model,
        );
      }
    }

    const {
      candidates: candidateVirtualModels,
      modelsNeedingPriceCheck: virtualModelsNeedingPriceCheck,
    } = collectCandidateVirtualModels({
      virtualModels,
      connections,
      apiFormat: params.apiFormat,
      keyAllowedModels: params.context.keyAllowedModels,
      policy,
      catalogModelByTarget,
      catalogAvailableConnections,
    });
    for (const modelId of virtualModelsNeedingPriceCheck) {
      modelsNeedingPriceCheck.add(modelId);
    }

    const orgPrices =
      modelsNeedingPriceCheck.size > 0
        ? await findOrganizationModelPrices({
            organizationId: params.context.organizationId,
            models: [...modelsNeedingPriceCheck],
            prismaClient: this.prisma,
          })
        : null;

    const virtualModelEntries = toVirtualModelCatalogEntries({
      candidates: candidateVirtualModels,
      apiFormat: params.apiFormat,
      orgPrices,
    });

    return {
      data: [
        ...evaluated.flatMap(({ connection, models }) =>
          models
            .filter(
              ({ model, needsPrice }) =>
                !needsPrice ||
                (orgPrices !== null && Object.hasOwn(orgPrices, model.id)),
            )
            .map(({ model, requestOptions }) => ({
              id: formatGatewayModelSlug(connection.name, model.id),
              provider: toCatalogFamily(model.provider, params.apiFormat),
              canonicalSlug: model.canonicalSlug,
              displayName: model.displayName,
              createdAt: model.createdAt,
              responses: toResponsesSupport({
                apiFormat: params.apiFormat,
                models: [model],
                requestOptions,
              }),
            })),
        ),
        ...virtualModelEntries,
      ].sort(compareModels),
      openAiListingIncomplete:
        (params.apiFormat === "openai.responses" &&
          results.some(
            ({ connection, catalog }) =>
              connection.provider === "OPENAI" &&
              (!catalog.success || catalog.modelListingDenied),
          )) ||
        undefined,
    };
  }
}

function collectCandidateVirtualModels(params: {
  virtualModels: Awaited<
    ReturnType<GatewayVirtualModelRepository["findAllForOrganization"]>
  >;
  connections: Awaited<ReturnType<GatewayModelsRepository["getConnections"]>>;
  apiFormat: GatewayApiFormat;
  keyAllowedModels: readonly string[] | null;
  policy: ReturnType<typeof compileGatewayModelAccessPolicies>;
  catalogModelByTarget: ReadonlyMap<string, GatewayModelCatalogEntry>;
  catalogAvailableConnections: ReadonlySet<string>;
}) {
  const connectionById = new Map(
    params.connections.map((connection) => [connection.id, connection]),
  );
  const modelsNeedingPriceCheck = new Set<string>();
  const candidates = params.virtualModels.flatMap((vm) => {
    const fullSlug = formatGatewayModelSlug(
      GATEWAY_VIRTUAL_MODEL_NAMESPACE,
      vm.slug,
    );
    if (!matchesGatewayPatterns(params.keyAllowedModels, fullSlug)) {
      return [];
    }
    const verdict = params.policy.evaluate(fullSlug);
    if (verdict === "denied") return [];
    const steps =
      GatewayVirtualModelStoredStepsSchema.safeParse(vm.steps).data ?? [];
    const compatibleTargets = steps.flatMap((step) =>
      step.targets.flatMap((target) => {
        const connection = connectionById.get(target.connectionId);
        if (!connection) return [];
        const catalogModel = params.catalogModelByTarget.get(
          formatVirtualModelTargetValue(connection.id, target.model),
        );
        const formats = getServerVirtualModelTargetApiFormats({
          provider: connection.provider,
          modelId: target.model,
          reportedFormats: catalogModel?.apiFormats,
          catalogAvailable: params.catalogAvailableConnections.has(
            connection.id,
          ),
        });
        return formatsMatchApiFamily(formats, params.apiFormat)
          ? [
              {
                canonicalSlug: target.model,
                ...catalogModel,
                id: target.model,
                provider: connection.provider,
                apiFormats: formats,
              },
            ]
          : [];
      }),
    );
    if (compatibleTargets.length === 0) return [];
    const needsPrice = verdict === "needs_price";
    if (needsPrice) {
      for (const target of compatibleTargets) {
        if (!providerReportsBilledCost(target.provider)) {
          modelsNeedingPriceCheck.add(target.id);
        }
      }
    }
    const requestOptions = params.policy.resolveRequestOptions(fullSlug, {
      isPriced: needsPrice,
    });
    return [{ vm, fullSlug, compatibleTargets, needsPrice, requestOptions }];
  });
  return { candidates, modelsNeedingPriceCheck };
}

function toVirtualModelCatalogEntries(params: {
  candidates: ReturnType<typeof collectCandidateVirtualModels>["candidates"];
  apiFormat: GatewayApiFormat;
  orgPrices: Record<string, unknown> | null;
}) {
  const catalogFamily =
    params.apiFormat === "anthropic.messages" ? "ANTHROPIC" : "OPENAI";
  return params.candidates
    .filter(({ compatibleTargets, needsPrice }) => {
      if (!needsPrice) return true;
      return compatibleTargets.some(
        (target) =>
          providerReportsBilledCost(target.provider) ||
          (params.orgPrices !== null &&
            Object.hasOwn(params.orgPrices, target.id)),
      );
    })
    .map(({ vm, fullSlug, compatibleTargets, requestOptions }) => ({
      id: fullSlug,
      provider: catalogFamily as GatewayModelCatalogEntry["provider"],
      canonicalSlug: fullSlug,
      displayName: fullSlug,
      createdAt: vm.createdAt.toISOString(),
      responses: toResponsesSupport({
        apiFormat: params.apiFormat,
        models: compatibleTargets,
        requestOptions,
      }),
    }));
}

/** How a client that needs the Responses API and tools, such as Codex, can use an entry; undefined when it cannot. */
function toResponsesSupport({
  apiFormat,
  models,
  requestOptions,
}: {
  apiFormat: GatewayApiFormat;
  /** The provider models behind the entry. */
  models: readonly (Omit<
    GatewayModelCatalogEntry,
    "displayName" | "createdAt" | "apiFormats"
  > & { apiFormats?: readonly GatewayApiFormat[] })[];
  requestOptions: GatewayPolicyRequestOptions;
}) {
  if (apiFormat !== "openai.responses") return undefined;
  const targets = models
    .filter(
      (model) =>
        model.supportsTools !== false &&
        getVirtualModelTargetApiFormats(
          model.provider,
          model.id,
          model.apiFormats,
        ).includes("openai.responses"),
    )
    .map((model) => ({
      provider: model.provider,
      model: model.canonicalSlug,
      reasoningLevels: model.reasoningLevels,
      defaultReasoningLevel: model.defaultReasoningLevel,
    }));
  if (targets.length === 0) return undefined;
  return {
    targets,
    requestLimits: {
      allow_fast_mode: requestOptions.allowFastMode,
      max_reasoning_level: requestOptions.maxReasoningLevel,
    },
  };
}

// Like `modelMatchesApiFormat`: OpenAI listings arrive as `openai.responses`,
// so a provider serving only Chat Completions must still be listed.
function providerListsModelsFor(
  provider: (typeof GATEWAY_PROVIDER_NAMES)[number],
  apiFormat: GatewayApiFormat,
) {
  if (apiFormat === "anthropic.messages") {
    return providerSupportsApiFormat(provider, apiFormat);
  }
  return gatewayApiFormats.some(
    (format) =>
      format !== "anthropic.messages" &&
      providerSupportsApiFormat(provider, format),
  );
}

function formatsMatchApiFamily(
  formats: readonly GatewayApiFormat[],
  apiFormat: GatewayApiFormat,
): boolean {
  if (apiFormat === "anthropic.messages") return formats.includes(apiFormat);
  // The gateway asks for OpenAI models with `openai.responses` on every OpenAI
  // route, so a model serving only Chat Completions must still be listed.
  return formats.some((format) => format !== "anthropic.messages");
}

function modelMatchesApiFormat(
  model: GatewayModelCatalogEntry,
  apiFormat: GatewayApiFormat,
) {
  const formats =
    model.apiFormats ??
    (model.provider === "BEDROCK" ? getBedrockModelApiFormats(model.id) : null);
  if (!formats) return true;
  return formatsMatchApiFamily(formats, apiFormat);
}

// The gateway renders and validates entries by API family, so Bedrock,
// OpenRouter, xAI, Vercel and Google AI Studio models are reported as the family whose route serves them.
function toCatalogFamily(
  provider: GatewayModelCatalogEntry["provider"],
  apiFormat: GatewayApiFormat,
) {
  if (isGatewayApiFamily(provider)) return provider;
  return apiFormat === "anthropic.messages" ? "ANTHROPIC" : "OPENAI";
}

function compareModels(
  left: GatewayModelCatalogEntry,
  right: GatewayModelCatalogEntry,
) {
  if (left.id < right.id) {
    return -1;
  }
  if (left.id > right.id) {
    return 1;
  }
  return 0;
}

/** @internal */
export const __test = { modelMatchesApiFormat };
