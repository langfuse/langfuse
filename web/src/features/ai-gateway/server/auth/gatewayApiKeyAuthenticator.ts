import { CloudConfigSchema, hasEntitlementBasedOnPlan } from "@langfuse/shared";
import type {
  ApiKeyScope,
  GatewayProvider,
  GatewaySpendLimitInterval,
  GatewaySpendLimitScope,
  Prisma,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { OrganizationId } from "@langfuse/shared/rbac";

import { authorize } from "@/src/features/rbac/authorize";
import { getPoliciesForApiKey } from "@/src/features/auth/policy/contextResolver";
import {
  findOrganizationModelPrices,
  getOrganizationPlanServerSide,
} from "@langfuse/shared/src/server";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { formatGatewayVirtualModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayVirtualModelSlug";
import { matchesGatewayModelPatterns } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { parseGatewayVirtualModelSlug } from "@/src/features/ai-gateway/fns/parseGatewayVirtualModelSlug";
import { parseGatewayVirtualModelSteps } from "@/src/features/ai-gateway/fns/parseGatewayVirtualModelSteps";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { isGatewayEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import {
  type GatewayApiFormat,
  type GatewayMetadata,
  GatewayMetadataSchema,
  GatewayProviderConfigSchema,
  gatewayProviders,
  providerSupportsApiFormat,
} from "@/src/features/ai-gateway/server/provider/registry";
import { normalizeGatewaySpendBudgetAlertThresholds } from "@/src/features/ai-gateway/fns/spendLimits/normalizeGatewaySpendBudgetAlertThresholds";
import { parseGatewayAllowedModels } from "@/src/features/ai-gateway/fns/parseGatewayAllowedModels";
import { GatewayGuardrailService } from "@/src/features/ai-gateway/server/guardrails/gatewayGuardrailService";
import { GatewayModelAccessPolicyService } from "@/src/features/ai-gateway/server/modelAccess/gatewayModelAccessPolicyService";
import { GatewayModelRoutingService } from "@/src/features/ai-gateway/server/routing/gatewayModelRoutingService";
import {
  type CachedResolveContext,
  GATEWAY_RESOLVE_KEY_NON_EXISTENT,
  GatewayResolveCache,
} from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GatewayResolveRepository } from "@/src/features/ai-gateway/server/resolve/gatewayResolveRepository";
import {
  GATEWAY_DEFAULT_SPEND_LIMIT_ID_SEPARATOR,
  GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES,
} from "@/src/features/ai-gateway/server/spendLimits/gatewayDefaultSpendLimits";
import { GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE } from "@/src/features/ai-gateway/server/spendLimits/gatewayOrganizationSpendLimitScope";
import { GatewaySpendLimitRepository } from "@/src/features/ai-gateway/server/spendLimits/gatewaySpendLimitRepository";
import type { GatewayPolicyRequestOptions } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import type { GatewayVirtualModelStepStrategy } from "@/src/features/ai-gateway/types/gatewayVirtualModel";

type GatewayVirtualModelResolvedTarget = {
  connection: CachedResolveContext["connections"][number];
  providerModel: string;
  weight: number;
};

type GatewayVirtualModelResolvedStep = {
  strategy: GatewayVirtualModelStepStrategy;
  targets: GatewayVirtualModelResolvedTarget[];
};

type GatewayVirtualModelRoute = {
  id: string;
  slug: string;
  steps: GatewayVirtualModelResolvedStep[];
};

export type GatewayApiKeyAuthContext = Omit<
  CachedResolveContext,
  "connections"
> & {
  connection: CachedResolveContext["connections"][number] | null;
  providerModel: string | null;
  virtualModelRoute?: GatewayVirtualModelRoute | null;
  requestOptions: GatewayPolicyRequestOptions;
  /** True when the caller's policy requires a price check that was deferred to run alongside rate limiting. */
  requiresModelPriceCheck?: boolean;
  /** Options to apply after `verifyModelPrice` confirms the model has a price, when mixed priced/unpriced policies differ. */
  deferredPricedRequestOptions?: GatewayPolicyRequestOptions;
};

type GatewayApiKeyAuthenticatorConfig = {
  resolveCache?: GatewayResolveCache;
};

export class GatewayApiKeyAuthenticator {
  private readonly repository: GatewayResolveRepository;
  private readonly spendLimits: GatewaySpendLimitRepository;
  private readonly guardrails: GatewayGuardrailService;
  private readonly modelAccessPolicies: GatewayModelAccessPolicyService;
  private readonly cache: GatewayResolveCache;
  private readonly modelRoutingService = new GatewayModelRoutingService();

  constructor(
    private readonly prisma: PrismaClient,
    config: GatewayApiKeyAuthenticatorConfig = {},
  ) {
    this.repository = new GatewayResolveRepository(prisma);
    this.spendLimits = new GatewaySpendLimitRepository(prisma);
    this.guardrails = new GatewayGuardrailService(prisma);
    this.modelAccessPolicies = new GatewayModelAccessPolicyService(prisma);
    this.cache = config.resolveCache ?? new GatewayResolveCache();
  }

  async authenticateRequest(params: {
    fastHashedSecretKey: string;
    apiFormat: GatewayApiFormat;
    model: string;
    /** Defer the `onlyPricedModels` check so /resolve can run it in parallel with rate limiting. */
    deferModelPriceCheck?: boolean;
  }): Promise<GatewayApiKeyAuthContext> {
    const context = await this.authenticateKey(params);
    const policyMatcher = compileGatewayModelAccessPolicies(
      context.modelAccessPolicies,
    );
    const virtualModelSlug = parseGatewayVirtualModelSlug(params.model);
    if (virtualModelSlug !== null) {
      return this.authenticateVirtualModelRequest({
        context,
        policyMatcher,
        virtualModelSlug,
        deferModelPriceCheck: params.deferModelPriceCheck,
      });
    }
    const route = this.modelRoutingService.resolve(
      params.model,
      context.connections,
      params.apiFormat,
      context.keyAllowedModels,
      policyMatcher,
    );
    if (!route) {
      throw new GatewayControlPlaneError("Invalid gateway model", 400);
    }
    let requiresModelPriceCheck = false;
    let requestOptions: GatewayPolicyRequestOptions =
      GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS;
    let deferredPricedRequestOptions: GatewayPolicyRequestOptions | undefined;
    // Policies govern which models a caller may use, and a key's own patterns
    // narrow them further; a denial reads the same either way.
    if (route.connection) {
      const slug = formatGatewayModelSlug(
        route.connection.name,
        route.providerModel,
      );
      if (!matchesGatewayModelPatterns(context.keyAllowedModels, slug)) {
        throw new GatewayControlPlaneError(
          "Model is not allowed for this provider connection",
          403,
          "model_not_allowed",
        );
      }
      const policyVerdict = policyMatcher.evaluate(slug);
      if (policyVerdict === "denied") {
        throw new GatewayControlPlaneError(
          "Model is not allowed for this provider connection",
          403,
          "model_not_allowed",
        );
      }
      const isBilledCostProvider = providerReportsBilledCost(
        route.connection.provider,
      );
      if (policyVerdict === "needs_price" && !isBilledCostProvider) {
        requestOptions = policyMatcher.resolveRequestOptions(slug, {
          isPriced: true,
        });
        if (params.deferModelPriceCheck) {
          requiresModelPriceCheck = true;
        } else {
          await this.assertModelPriced(
            context.organizationId,
            route.providerModel,
          );
        }
      } else if (isBilledCostProvider) {
        requestOptions = policyMatcher.resolveRequestOptions(slug, {
          isPriced: true,
        });
      } else {
        const unpricedOptions = policyMatcher.resolveRequestOptions(slug, {
          isPriced: false,
        });
        const pricedOptions = policyMatcher.resolveRequestOptions(slug, {
          isPriced: true,
        });
        if (
          unpricedOptions.allowFastMode === pricedOptions.allowFastMode &&
          unpricedOptions.maxReasoningLevel === pricedOptions.maxReasoningLevel
        ) {
          requestOptions = unpricedOptions;
        } else if (params.deferModelPriceCheck) {
          requestOptions = unpricedOptions;
          deferredPricedRequestOptions = pricedOptions;
        } else {
          const isPriced = await this.isModelPriced(
            context.organizationId,
            route.providerModel,
          );
          requestOptions = isPriced ? pricedOptions : unpricedOptions;
        }
      }
    }

    return {
      ...context,
      providerModel: route.providerModel,
      connection: route.connection,
      requestOptions,
      requiresModelPriceCheck,
      deferredPricedRequestOptions,
    };
  }

  /**
   * Verifies `onlyPricedModels` (or resolves deferred mixed-pricing request
   * options) when deferred from `authenticateRequest`. Starts immediately so
   * `/resolve` can run it alongside rate limiting.
   */
  verifyModelPrice(context: GatewayApiKeyAuthContext): Promise<void> {
    if (context.virtualModelRoute) {
      if (
        !context.requiresModelPriceCheck &&
        !context.deferredPricedRequestOptions
      ) {
        return Promise.resolve();
      }
      const check = this.verifyVirtualModelPrice(context);
      check.catch(() => {});
      return check;
    }
    if (!context.providerModel) return Promise.resolve();
    if (context.requiresModelPriceCheck) {
      const check = this.assertModelPriced(
        context.organizationId,
        context.providerModel,
      );
      // Avoid an unhandled rejection if rate limiting rejects before callers await this.
      check.catch(() => {});
      return check;
    }
    if (context.deferredPricedRequestOptions) {
      const pricedOptions = context.deferredPricedRequestOptions;
      const check = this.isModelPriced(
        context.organizationId,
        context.providerModel,
      ).then((isPriced) => {
        if (isPriced) context.requestOptions = pricedOptions;
      });
      check.catch(() => {});
      return check;
    }
    return Promise.resolve();
  }

  private async authenticateVirtualModelRequest(params: {
    context: CachedResolveContext;
    policyMatcher: ReturnType<typeof compileGatewayModelAccessPolicies>;
    virtualModelSlug: string;
    deferModelPriceCheck?: boolean;
  }): Promise<GatewayApiKeyAuthContext> {
    const { context, policyMatcher, virtualModelSlug } = params;
    const fullSlug = formatGatewayVirtualModelSlug(virtualModelSlug);
    if (!matchesGatewayModelPatterns(context.keyAllowedModels, fullSlug)) {
      throw new GatewayControlPlaneError(
        "Model is not allowed for this provider connection",
        403,
        "model_not_allowed",
      );
    }
    const policyVerdict = policyMatcher.evaluate(fullSlug);
    if (policyVerdict === "denied") {
      throw new GatewayControlPlaneError(
        "Model is not allowed for this provider connection",
        403,
        "model_not_allowed",
      );
    }

    const virtualModel = (context.virtualModels ?? []).find(
      (candidate) => candidate.slug === virtualModelSlug,
    );
    if (!virtualModel) {
      throw new GatewayControlPlaneError("Virtual model not found", 404);
    }

    const connectionById = new Map(
      context.connections.map((connection) => [connection.id, connection]),
    );
    const steps: GatewayVirtualModelResolvedStep[] = [];
    for (const step of virtualModel.steps) {
      const targets: GatewayVirtualModelResolvedTarget[] = [];
      for (const target of step.targets) {
        const connection = connectionById.get(target.connectionId);
        if (!connection) continue;
        targets.push({
          connection,
          providerModel: target.model,
          weight: target.weight,
        });
      }
      if (targets.length > 0) {
        steps.push({ strategy: step.strategy, targets });
      }
    }

    const primaryTarget = steps[0]?.targets[0] ?? null;
    if (!primaryTarget) {
      return {
        ...context,
        connection: null,
        providerModel: null,
        virtualModelRoute: null,
        requestOptions: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
      };
    }

    const virtualModelRoute: GatewayVirtualModelRoute = {
      id: virtualModel.id,
      slug: virtualModel.slug,
      steps,
    };

    const allTargetsReportBilledCost = steps.every((step) =>
      step.targets.every((target) =>
        providerReportsBilledCost(target.connection.provider),
      ),
    );
    let requiresModelPriceCheck = false;
    let requestOptions: GatewayPolicyRequestOptions =
      GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS;
    let deferredPricedRequestOptions: GatewayPolicyRequestOptions | undefined;

    if (policyVerdict === "needs_price" && !allTargetsReportBilledCost) {
      requestOptions = policyMatcher.resolveRequestOptions(fullSlug, {
        isPriced: true,
      });
      if (params.deferModelPriceCheck) {
        requiresModelPriceCheck = true;
      } else {
        const authContext: GatewayApiKeyAuthContext = {
          ...context,
          connection: primaryTarget.connection,
          providerModel: primaryTarget.providerModel,
          virtualModelRoute,
          requestOptions,
          requiresModelPriceCheck: true,
        };
        await this.verifyVirtualModelPrice(authContext);
        return authContext;
      }
    } else if (allTargetsReportBilledCost) {
      requestOptions = policyMatcher.resolveRequestOptions(fullSlug, {
        isPriced: true,
      });
    } else {
      const unpricedOptions = policyMatcher.resolveRequestOptions(fullSlug, {
        isPriced: false,
      });
      const pricedOptions = policyMatcher.resolveRequestOptions(fullSlug, {
        isPriced: true,
      });
      if (
        unpricedOptions.allowFastMode === pricedOptions.allowFastMode &&
        unpricedOptions.maxReasoningLevel === pricedOptions.maxReasoningLevel
      ) {
        requestOptions = unpricedOptions;
      } else if (params.deferModelPriceCheck) {
        requestOptions = unpricedOptions;
        deferredPricedRequestOptions = pricedOptions;
      } else {
        const authContext: GatewayApiKeyAuthContext = {
          ...context,
          connection: primaryTarget.connection,
          providerModel: primaryTarget.providerModel,
          virtualModelRoute,
          requestOptions: unpricedOptions,
          deferredPricedRequestOptions: pricedOptions,
        };
        await this.verifyVirtualModelPrice(authContext);
        return authContext;
      }
    }

    return {
      ...context,
      connection: primaryTarget.connection,
      providerModel: primaryTarget.providerModel,
      virtualModelRoute,
      requestOptions,
      requiresModelPriceCheck,
      deferredPricedRequestOptions,
    };
  }

  private async verifyVirtualModelPrice(
    context: GatewayApiKeyAuthContext,
  ): Promise<void> {
    const route = context.virtualModelRoute;
    if (!route) return;
    const nonBilledModels = [
      ...new Set(
        route.steps.flatMap((step) =>
          step.targets
            .filter(
              (target) =>
                !providerReportsBilledCost(target.connection.provider),
            )
            .map((target) => target.providerModel),
        ),
      ),
    ];
    const orgPrices =
      nonBilledModels.length > 0
        ? await findOrganizationModelPrices({
            organizationId: context.organizationId,
            models: nonBilledModels,
            prismaClient: this.prisma,
          })
        : {};
    const isTargetPriced = (target: GatewayVirtualModelResolvedTarget) =>
      providerReportsBilledCost(target.connection.provider) ||
      Object.hasOwn(orgPrices, target.providerModel);

    if (context.requiresModelPriceCheck) {
      const filteredSteps: GatewayVirtualModelResolvedStep[] = [];
      for (const step of route.steps) {
        const pricedTargets = step.targets.filter(isTargetPriced);
        if (pricedTargets.length > 0) {
          filteredSteps.push({
            strategy: step.strategy,
            targets: pricedTargets,
          });
        }
      }
      const primary = filteredSteps[0]?.targets[0];
      if (!primary) {
        throw new GatewayControlPlaneError(
          "Model is not allowed for this provider connection",
          403,
          "model_not_allowed",
        );
      }
      route.steps = filteredSteps;
      context.connection = primary.connection;
      context.providerModel = primary.providerModel;
      return;
    }

    if (context.deferredPricedRequestOptions) {
      const allPriced = route.steps.every((step) =>
        step.targets.every(isTargetPriced),
      );
      if (allPriced) {
        context.requestOptions = context.deferredPricedRequestOptions;
      }
    }
  }

  private async isModelPriced(
    organizationId: string,
    providerModel: string,
  ): Promise<boolean> {
    const prices = await findOrganizationModelPrices({
      organizationId,
      models: [providerModel],
      prismaClient: this.prisma,
    });
    return Object.hasOwn(prices, providerModel);
  }

  private async assertModelPriced(
    organizationId: string,
    providerModel: string,
  ): Promise<void> {
    if (!(await this.isModelPriced(organizationId, providerModel))) {
      throw new GatewayControlPlaneError(
        "Model is not allowed for this provider connection",
        403,
        "model_not_allowed",
      );
    }
  }

  async authenticateModelsRequest(params: {
    fastHashedSecretKey: string;
    apiFormat: GatewayApiFormat;
  }): Promise<GatewayApiKeyAuthContext> {
    const context = await this.authenticateKey(params);
    return {
      ...context,
      providerModel: null,
      connection: null,
      requestOptions: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
    };
  }

  async authenticateKey(params: {
    fastHashedSecretKey: string;
    apiFormat: GatewayApiFormat;
  }): Promise<CachedResolveContext> {
    const cacheParams = {
      fastHashedSecretKey: params.fastHashedSecretKey,
      apiFormat: params.apiFormat,
    };
    const cached = await this.cache.get(cacheParams);
    if (cached === GATEWAY_RESOLVE_KEY_NON_EXISTENT) {
      throw new GatewayControlPlaneError("Invalid gateway key", 401);
    }

    const context = cached ?? (await this.loadAndCacheContext(cacheParams));

    // Re-check on cache hits so removing an organization from the allowlist
    // takes effect without waiting for the cache TTL.
    if (!isGatewayEnabledForOrganization(context.organizationId)) {
      throw new GatewayControlPlaneError(
        "Gateway is not enabled for this organization",
        403,
      );
    }
    return context;
  }

  private async loadAndCacheContext(params: {
    fastHashedSecretKey: string;
    apiFormat: GatewayApiFormat;
  }): Promise<CachedResolveContext> {
    const row = await this.repository.resolveContext({
      fastHashedSecretKey: params.fastHashedSecretKey,
      providers: supportedProviders(params.apiFormat),
    });

    const organizationId = row?.orgId;
    const organization = row?.organization;
    if (!row || !organizationId || !organization) {
      await this.cache.set({
        fastHashedSecretKey: params.fastHashedSecretKey,
        apiFormat: params.apiFormat,
        context: GATEWAY_RESOLVE_KEY_NON_EXISTENT,
      });
      throw new GatewayControlPlaneError("Invalid gateway key", 401);
    }

    const gatewayConfig = organization.gatewayConfig;
    const project = gatewayConfig?.defaultIngestionProject;
    const projectIsUsable =
      Boolean(project) &&
      !project?.deletedAt &&
      project?.orgId === organizationId;
    const cloudConfig = organization.cloudConfig
      ? CloudConfigSchema.safeParse(organization.cloudConfig).data
      : undefined;
    const hasGroupsEntitlement = hasEntitlementBasedOnPlan({
      plan: getOrganizationPlanServerSide(cloudConfig),
      entitlement: GATEWAY_GROUPS_ENTITLEMENT,
    });
    const userOwnSpendLimits = row.userId
      ? (row.user?.gatewaySpendLimits ?? []).filter(
          (limit) => limit.organizationId === organizationId,
        )
      : [];
    // Needs the key's organization and user, so it follows the key lookup, but
    // runs alongside the permission check rather than after it.
    const [
      guardrails,
      modelAccessPolicies,
      ,
      { groupTotalLimits, winningGroupMemberDefault },
    ] = await Promise.all([
      this.guardrails.resolveForKey({
        organizationId,
        apiKeyId: row.id,
        userId: row.userId,
      }),
      this.modelAccessPolicies.resolveForKey({
        organizationId,
        apiKeyId: row.id,
        userId: row.userId,
        includeGroups: hasGroupsEntitlement,
      }),
      // Any organization key may call the gateway when its roles grant
      // gateway:invoke.
      assertCanInvokeGateway(this.prisma, row, organizationId),
      row.userId && hasGroupsEntitlement
        ? this.spendLimits.resolveGroupLimitsForUser({
            organizationId,
            userId: row.userId,
            hasOwnUserLimit: userOwnSpendLimits.length > 0,
          })
        : Promise.resolve({
            groupTotalLimits: [],
            winningGroupMemberDefault: null,
          }),
    ]);
    const context: CachedResolveContext = {
      organizationId,
      apiKeyId: row.id,
      userId: row.userId,
      apiKeyName: row.note || null,
      userName: row.user?.name || null,
      userEmail: row.user?.email || null,
      keyMetadata: toKeyMetadata(row.gatewayAssociation?.metadata),
      keyAllowedModels: parseGatewayAllowedModels(
        row.gatewayAssociation?.allowedModels ?? null,
      ),
      modelAccessPolicies,
      // Additive layers: key budget, user budget (explicit USER > winning
      // GROUP_MEMBER_DEFAULT > USER_DEFAULT), all shared GROUP totals, and
      // the organization budget. Whichever is reached first blocks the request.
      spendLimits: [
        ...toResolveSpendLimits({
          own: row.gatewaySpendLimits,
          // Organization keys without a gateway association aren't listed as gateway keys, so no key default applies to them.
          defaults: row.gatewayAssociation
            ? organization.gatewaySpendLimits
            : [],
          scope: "API_KEY",
          subjectId: row.id,
          subjectCreatedAt: row.createdAt,
        }),
        ...(row.userId
          ? toResolveSpendLimits({
              own: userOwnSpendLimits,
              groupLimit: winningGroupMemberDefault,
              defaults: organization.gatewaySpendLimits,
              scope: "USER",
              subjectId: row.userId,
              subjectCreatedAt: row.user?.createdAt ?? null,
            })
          : []),
        ...groupTotalLimits.map((limit) => toResolveSpendLimit(limit, "group")),
        ...organization.gatewaySpendLimits
          .filter(
            (limit) => limit.scope === GATEWAY_ORGANIZATION_SPEND_LIMIT_SCOPE,
          )
          .map((limit) => toResolveSpendLimit(limit, "organization")),
      ],
      guardrails,
      ingestionProjectId: projectIsUsable
        ? (gatewayConfig?.defaultIngestionProjectId ?? null)
        : null,
      ingestionMode: gatewayConfig?.ingestionMode ?? null,
      plan: getOrganizationPlanServerSide(cloudConfig),
      rateLimitOverrides: cloudConfig?.rateLimitOverrides ?? [],
      connections: organization.gatewayAiConnections.map((connection) => ({
        ...connection,
        config:
          GatewayProviderConfigSchema.safeParse(connection.config).data ?? null,
      })),
      virtualModels: (organization.gatewayVirtualModels ?? []).flatMap((vm) => {
        const steps = parseGatewayVirtualModelSteps(vm.steps);
        return steps.length > 0 ? [{ id: vm.id, slug: vm.slug, steps }] : [];
      }),
    };

    await this.cache.set({
      fastHashedSecretKey: params.fastHashedSecretKey,
      apiFormat: params.apiFormat,
      context,
      expiresAt: row.expiresAt,
    });
    return context;
  }
}

/** assertCanInvokeGateway denies the key when its stored roles, or for a user key its user's roles, do not grant gateway:invoke on the organization. */
async function assertCanInvokeGateway(
  prisma: PrismaClient,
  apiKey: { id: string; scope: ApiKeyScope; userId: string | null },
  organizationId: string,
) {
  const tenant = OrganizationId(organizationId);
  const allowed = authorize(
    {
      policies: await getPoliciesForApiKey(prisma, {
        apiKeyId: apiKey.id,
        userId: apiKey.userId,
        scope: apiKey.scope,
      }),
    },
    tenant,
    "gateway:invoke",
    tenant,
  ).success;
  if (!allowed) {
    throw new GatewayControlPlaneError(
      "API key is not allowed to invoke the gateway",
      403,
    );
  }
}

type ResolvedSpendLimit = {
  id: string;
  scope: GatewaySpendLimitScope;
  interval: GatewaySpendLimitInterval;
  limitUsd: Prisma.Decimal;
  alertThresholds: number[];
  countingStartedAt: Date;
  activeSince?: Date;
};

/**
 * A key's or user's own limits, or else a winning group budget (for users), or
 * else the organization's default for it. Inherited limits are sent under an id
 * naming the key or user, because the gateway keys its counters by limit id and
 * each of them must count separately.
 */
function toResolveSpendLimits(params: {
  own: ResolvedSpendLimit[];
  groupLimit?: ResolvedSpendLimit | null;
  defaults: ResolvedSpendLimit[];
  scope: keyof typeof GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES;
  subjectId: string;
  subjectCreatedAt: Date | null;
}): CachedResolveContext["spendLimits"] {
  const fallback =
    params.groupLimit ??
    params.defaults.find(
      (limit) =>
        limit.scope === GATEWAY_DEFAULT_SPEND_LIMIT_SCOPES[params.scope],
    );
  const limits =
    params.own.length > 0 || !fallback
      ? params.own
      : [
          {
            ...fallback,
            id: `${fallback.id}${GATEWAY_DEFAULT_SPEND_LIMIT_ID_SEPARATOR}${params.subjectId}`,
            activeSince:
              params.subjectCreatedAt &&
              params.subjectCreatedAt > fallback.countingStartedAt
                ? params.subjectCreatedAt
                : undefined,
          },
        ];
  const scope = params.scope === "API_KEY" ? "api_key" : "user";
  return limits.map((limit) => toResolveSpendLimit(limit, scope));
}

function toResolveSpendLimit(
  limit: ResolvedSpendLimit,
  scope: CachedResolveContext["spendLimits"][number]["scope"],
) {
  return {
    id: limit.id,
    scope,
    interval: limit.interval.toLowerCase() as Lowercase<typeof limit.interval>,
    limit_usd: limit.limitUsd.toNumber(),
    counting_started_at: limit.countingStartedAt.getTime(),
    active_since: limit.activeSince?.getTime(),
    alert_thresholds: normalizeGatewaySpendBudgetAlertThresholds(
      limit.alertThresholds,
    ),
  };
}

function supportedProviders(apiFormat: GatewayApiFormat): GatewayProvider[] {
  return gatewayProviders.filter((provider) =>
    providerSupportsApiFormat(provider, apiFormat),
  ) as GatewayProvider[];
}

// The column is JSON, so a key written before validation existed can hold a
// scalar, an array, or nested objects. Only a flat object of scalars can be
// attributed per event.
function toKeyMetadata(value: unknown): GatewayMetadata {
  const parsed = GatewayMetadataSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}
