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
import { OAUTH_GRANT_KEY_PREFIX } from "@/src/features/oauth/server/config";
import {
  getPoliciesForApiKey,
  getPoliciesForUser,
} from "@/src/features/auth/policy/contextResolver";
import {
  findOrganizationModelPrices,
  getOrganizationPlanServerSide,
} from "@langfuse/shared/src/server";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
  GATEWAY_VIRTUAL_MODEL_MAX_SLUG_LENGTH,
  GATEWAY_VIRTUAL_MODEL_NAMESPACE,
  GATEWAY_VIRTUAL_MODEL_SLUG_PATTERN,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { getServerVirtualModelTargetApiFormats } from "@/src/features/ai-gateway/server/virtualModels/getServerVirtualModelTargetApiFormats";
import { isGatewayEnabledForOrganization } from "@/src/features/ai-gateway/server/availability";
import { GatewayControlPlaneError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { GATEWAY_PROVIDER_NAMES } from "@/src/features/ai-gateway/constants/gatewayProviders";
import {
  type GatewayApiFormat,
  type GatewayMetadata,
  GatewayMetadataSchema,
  GatewayProviderConfigSchema,
  providerSupportsApiFormat,
} from "@/src/features/ai-gateway/server/provider/registry";
import { normalizeGatewaySpendBudgetAlertThresholds } from "@/src/features/ai-gateway/fns/spendLimits/normalizeGatewaySpendBudgetAlertThresholds";
import { parseGatewayAllowedModels } from "@/src/features/ai-gateway/fns/parseGatewayAllowedModels";
import { GatewayGuardrailService } from "@/src/features/ai-gateway/server/guardrails/gatewayGuardrailService";
import { parseAssignedModelAccessPolicies } from "@/src/features/ai-gateway/server/modelAccess/gatewayModelAccessPolicyService";
import {
  GatewayPolicyService,
  parseAssignedAccessPolicies,
} from "@/src/features/ai-gateway/server/policies/gatewayPolicyService";
import { GatewayMcpEffectivePolicySchema } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import { parseAssignedRateLimitPolicies } from "@/src/features/ai-gateway/server/rateLimits/gatewayRateLimitService";
import {
  GatewayModelRoutingService,
  parseGatewayModelSlug,
} from "@/src/features/ai-gateway/server/routing/gatewayModelRoutingService";
import {
  type CachedResolveContext,
  type CachedVirtualModel,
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
import { GatewayTeamRepository } from "@/src/features/ai-gateway/server/team/gatewayTeamRepository";
import type { GatewayPolicyRequestOptions } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import {
  type GatewayVirtualModelConfig,
  type GatewayVirtualModelStepStrategy,
  GatewayVirtualModelStoredStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

type GatewayVirtualModelResolvedTarget = {
  connection: CachedResolveContext["connections"][number];
  providerModel: string;
  weight: number;
  requestConfig?: GatewayVirtualModelConfig;
};

export type GatewayVirtualModelResolvedStep = {
  strategy: GatewayVirtualModelStepStrategy;
  targets: GatewayVirtualModelResolvedTarget[];
};

type GatewayVirtualModelRoute = {
  id: string;
  slug: string;
  steps: GatewayVirtualModelResolvedStep[];
};

function singleTargetSteps(
  connection: CachedResolveContext["connections"][number],
  providerModel: string,
): GatewayVirtualModelResolvedStep[] {
  return [
    {
      strategy: "weighted",
      targets: [{ connection, providerModel, weight: 100 }],
    },
  ];
}

export function getResolvedRequestSteps(
  context: Pick<
    GatewayApiKeyAuthContext,
    "connection" | "providerModel" | "virtualModelRoute"
  >,
): GatewayVirtualModelResolvedStep[] {
  if (context.virtualModelRoute) {
    return context.virtualModelRoute.steps;
  }
  if (context.connection && context.providerModel) {
    return singleTargetSteps(context.connection, context.providerModel);
  }
  return [];
}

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
  private readonly team: GatewayTeamRepository;
  private readonly guardrails: GatewayGuardrailService;
  private readonly policies: GatewayPolicyService;
  private readonly cache: GatewayResolveCache;
  private readonly modelRoutingService = new GatewayModelRoutingService();

  constructor(
    private readonly prisma: PrismaClient,
    config: GatewayApiKeyAuthenticatorConfig = {},
  ) {
    this.repository = new GatewayResolveRepository(prisma);
    this.spendLimits = new GatewaySpendLimitRepository(prisma);
    this.team = new GatewayTeamRepository(prisma);
    this.guardrails = new GatewayGuardrailService(prisma);
    this.policies = new GatewayPolicyService(prisma);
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
    const resolved = await this.resolveRequestTargets({
      context,
      policyMatcher,
      model: params.model,
      apiFormat: params.apiFormat,
    });
    const primaryTarget = resolved.steps[0]?.targets[0] ?? null;

    const accessState: EvaluatedModelAccess =
      primaryTarget && resolved.policySlug
        ? evaluateModelAccessPolicy({
            slug: resolved.policySlug,
            keyAllowedModels: context.keyAllowedModels,
            policyMatcher,
            reportsBilledCost: resolved.steps.every((step) =>
              step.targets.every((target) =>
                providerReportsBilledCost(target.connection.provider),
              ),
            ),
          })
        : {
            requestOptions: GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS,
            requiresModelPriceCheck: false,
            deferredPricedRequestOptions: undefined,
          };

    const authContext: GatewayApiKeyAuthContext = {
      ...context,
      connection: primaryTarget?.connection ?? null,
      providerModel: primaryTarget?.providerModel ?? resolved.fallbackModel,
      virtualModelRoute:
        resolved.virtualModel && primaryTarget
          ? {
              id: resolved.virtualModel.id,
              slug: resolved.virtualModel.slug,
              steps: resolved.steps,
            }
          : null,
      ...accessState,
    };
    if (!params.deferModelPriceCheck) {
      await this.verifyModelPrice(authContext);
    }
    return authContext;
  }

  /**
   * Verifies `onlyPricedModels` (or resolves deferred mixed-pricing request
   * options) when deferred from `authenticateRequest`. Starts immediately so
   * `/resolve` can run it alongside rate limiting.
   */
  verifyModelPrice(context: GatewayApiKeyAuthContext): Promise<void> {
    if (
      !context.requiresModelPriceCheck &&
      !context.deferredPricedRequestOptions
    ) {
      return Promise.resolve();
    }
    const steps = getResolvedRequestSteps(context);
    if (steps.length === 0) return Promise.resolve();

    const check = this.applyTargetPriceCheck(context, steps);
    // Avoid an unhandled rejection if rate limiting rejects before callers await this.
    check.catch(() => {});
    return check;
  }

  private async resolveVirtualModel(
    organizationId: string,
    slug: string,
  ): Promise<CachedVirtualModel | null> {
    if (
      slug.length > GATEWAY_VIRTUAL_MODEL_MAX_SLUG_LENGTH ||
      !GATEWAY_VIRTUAL_MODEL_SLUG_PATTERN.test(slug)
    ) {
      return null;
    }
    const cached = await this.cache.getVirtualModel({ organizationId, slug });
    if (cached.hit) return cached.virtualModel;

    const rows =
      await this.repository.findVirtualModelsForOrganization(organizationId);
    const isTruncated =
      rows.length > GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION;
    const virtualModels: CachedVirtualModel[] = rows.flatMap((row) => {
      const steps = parseAndNormalizeVirtualModelSteps(row.steps);
      return steps && steps.length > 0
        ? [{ id: row.id, slug: row.slug, steps }]
        : [];
    });
    if (!isTruncated) {
      await this.cache.setVirtualModels({
        organizationId,
        virtualModels,
      });
    }
    const found = virtualModels.find((vm) => vm.slug === slug);
    if (found || !isTruncated) return found ?? null;

    const exact = await this.repository.findVirtualModelBySlug({
      organizationId,
      slug,
    });
    const exactSteps = exact
      ? parseAndNormalizeVirtualModelSteps(exact.steps)
      : undefined;
    return exact && exactSteps && exactSteps.length > 0
      ? { id: exact.id, slug: exact.slug, steps: exactSteps }
      : null;
  }

  private async resolveRequestTargets(params: {
    context: CachedResolveContext;
    policyMatcher: ReturnType<typeof compileGatewayModelAccessPolicies>;
    model: string;
    apiFormat: GatewayApiFormat;
  }): Promise<{
    policySlug: string | null;
    steps: GatewayVirtualModelResolvedStep[];
    fallbackModel: string | null;
    virtualModel: { id: string; slug: string } | null;
  }> {
    const { context, policyMatcher, model, apiFormat } = params;
    const parsedSlug = parseGatewayModelSlug(model);
    if (
      parsedSlug &&
      parsedSlug.connectionName.toLowerCase() ===
        GATEWAY_VIRTUAL_MODEL_NAMESPACE
    ) {
      const virtualModelSlug = parsedSlug.providerModel.toLowerCase();
      const fullSlug = formatGatewayModelSlug(
        GATEWAY_VIRTUAL_MODEL_NAMESPACE,
        virtualModelSlug,
      );
      const hasLegacyRouteConnection = context.connections.some(
        (connection) =>
          connection.name.toLowerCase() === GATEWAY_VIRTUAL_MODEL_NAMESPACE,
      );
      if (!hasLegacyRouteConnection) {
        // Enforce policy before any Redis/DB lookup so denied keys cannot probe
        // slugs or drive lookups for arbitrary `route:<random>` values.
        assertModelSlugAllowed({
          slug: fullSlug,
          keyAllowedModels: context.keyAllowedModels,
          policyMatcher,
        });
      }
      const virtualModel = await this.resolveVirtualModel(
        context.organizationId,
        virtualModelSlug,
      );
      if (virtualModel) {
        if (hasLegacyRouteConnection) {
          assertModelSlugAllowed({
            slug: fullSlug,
            keyAllowedModels: context.keyAllowedModels,
            policyMatcher,
          });
        }
        return {
          policySlug: fullSlug,
          steps: buildVirtualModelRouteSteps(
            virtualModel.steps,
            context.connections,
            apiFormat,
          ),
          fallbackModel: null,
          virtualModel: { id: virtualModel.id, slug: virtualModel.slug },
        };
      }
      if (!hasLegacyRouteConnection) {
        throw new GatewayControlPlaneError("Virtual model not found", 404);
      }
    }

    const route = this.modelRoutingService.resolve(
      model,
      context.connections,
      apiFormat,
      context.keyAllowedModels,
      policyMatcher,
    );
    if (!route) {
      throw new GatewayControlPlaneError("Invalid gateway model", 400);
    }
    if (!route.connection) {
      return {
        policySlug: null,
        steps: [],
        fallbackModel: route.providerModel,
        virtualModel: null,
      };
    }
    return {
      policySlug: formatGatewayModelSlug(
        route.connection.name,
        route.providerModel,
      ),
      steps: singleTargetSteps(route.connection, route.providerModel),
      fallbackModel: route.providerModel,
      virtualModel: null,
    };
  }

  private async applyTargetPriceCheck(
    context: GatewayApiKeyAuthContext,
    steps: GatewayVirtualModelResolvedStep[],
  ): Promise<void> {
    const nonBilledModels = [
      ...new Set(
        steps.flatMap((step) =>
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
      const filteredSteps = steps
        .map((step) => ({
          strategy: step.strategy,
          targets: step.targets.filter(isTargetPriced),
        }))
        .filter((step) => step.targets.length > 0);
      const primary = filteredSteps[0]?.targets[0];
      if (!primary) {
        throw new GatewayControlPlaneError(
          "Model is not allowed for this provider connection",
          403,
          "model_not_allowed",
        );
      }
      if (context.virtualModelRoute) {
        context.virtualModelRoute.steps = filteredSteps;
      }
      context.connection = primary.connection;
      context.providerModel = primary.providerModel;
      return;
    }

    if (context.deferredPricedRequestOptions) {
      const allPriced = steps.every((step) =>
        step.targets.every(isTargetPriced),
      );
      if (allPriced) {
        context.requestOptions = context.deferredPricedRequestOptions;
      }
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

    // Leaving an organization deletes a user's OAuth tokens by cascade, which
    // no cache eviction sees, so a cached token is checked to still exist.
    if (
      cached?.apiKeyId.startsWith(OAUTH_GRANT_KEY_PREFIX) &&
      !(await this.repository.oauthTokenExists(params.fastHashedSecretKey))
    ) {
      await this.cache.invalidateApiKey(params.fastHashedSecretKey);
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
    const lookup = {
      fastHashedSecretKey: params.fastHashedSecretKey,
      providers: supportedProviders(params.apiFormat),
    };
    // An OAuth access token is only looked for once no API key matches, so
    // API keys pay nothing for it. It acts as its user: no key budget, key
    // metadata or key model patterns apply, only the user's and organization's.
    const apiKey = await this.repository.resolveContext(lookup);
    const oauthToken = apiKey
      ? null
      : await this.repository.resolveOAuthContext(lookup);
    const row =
      apiKey ??
      (oauthToken && {
        ...oauthToken,
        gatewayAssociation: null,
        gatewaySpendLimits: [],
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
      assignedPolicies,
      ,
      { groupTotalLimits, winningGroupMemberDefault },
      userGroups,
    ] = await Promise.all([
      this.guardrails.resolveForKey({
        organizationId,
        apiKeyId: row.id,
        userId: row.userId,
      }),
      this.policies.resolveAssignedForKey({
        organizationId,
        apiKeyId: row.id,
        userId: row.userId,
        includeGroups: hasGroupsEntitlement,
      }),
      // Any organization key may call the gateway when its roles grant
      // gateway:invoke.
      assertCanInvokeGateway(
        this.prisma,
        apiKey ?? { userId: oauthToken!.userId },
        organizationId,
      ),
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
      row.userId && hasGroupsEntitlement
        ? this.team.listUserGroups({ organizationId, userId: row.userId })
        : Promise.resolve([]),
    ]);
    const context: CachedResolveContext = {
      organizationId,
      apiKeyId: row.id,
      userId: row.userId,
      apiKeyName: row.note || null,
      userName: row.user?.name || null,
      userEmail: row.user?.email || null,
      userGroups,
      keyMetadata: toKeyMetadata(row.gatewayAssociation?.metadata),
      keyAllowedModels: parseGatewayAllowedModels(
        row.gatewayAssociation?.allowedModels ?? null,
      ),
      modelAccessPolicies: parseAssignedModelAccessPolicies(assignedPolicies),
      mcpAccessPolicies: parseAssignedAccessPolicies(
        assignedPolicies,
        "MCP_ACCESS",
        GatewayMcpEffectivePolicySchema,
      ),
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
      rateLimitPolicies: parseAssignedRateLimitPolicies(assignedPolicies),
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

type EvaluatedModelAccess = {
  requestOptions: GatewayPolicyRequestOptions;
  requiresModelPriceCheck: boolean;
  deferredPricedRequestOptions: GatewayPolicyRequestOptions | undefined;
};

function assertModelSlugAllowed(params: {
  slug: string;
  keyAllowedModels: readonly string[] | null;
  policyMatcher: ReturnType<typeof compileGatewayModelAccessPolicies>;
}) {
  if (!matchesGatewayPatterns(params.keyAllowedModels, params.slug)) {
    throw new GatewayControlPlaneError(
      "Model is not allowed for this provider connection",
      403,
      "model_not_allowed",
    );
  }
  const verdict = params.policyMatcher.evaluate(params.slug);
  if (verdict === "denied") {
    throw new GatewayControlPlaneError(
      "Model is not allowed for this provider connection",
      403,
      "model_not_allowed",
    );
  }
  return verdict;
}

function evaluateModelAccessPolicy(params: {
  slug: string;
  keyAllowedModels: readonly string[] | null;
  policyMatcher: ReturnType<typeof compileGatewayModelAccessPolicies>;
  reportsBilledCost: boolean;
}): EvaluatedModelAccess {
  const verdict = assertModelSlugAllowed(params);
  if (verdict === "needs_price" && !params.reportsBilledCost) {
    return {
      requestOptions: params.policyMatcher.resolveRequestOptions(params.slug, {
        isPriced: true,
      }),
      requiresModelPriceCheck: true,
      deferredPricedRequestOptions: undefined,
    };
  }
  if (params.reportsBilledCost) {
    return {
      requestOptions: params.policyMatcher.resolveRequestOptions(params.slug, {
        isPriced: true,
      }),
      requiresModelPriceCheck: false,
      deferredPricedRequestOptions: undefined,
    };
  }
  const unpricedOptions = params.policyMatcher.resolveRequestOptions(
    params.slug,
    { isPriced: false },
  );
  const pricedOptions = params.policyMatcher.resolveRequestOptions(
    params.slug,
    { isPriced: true },
  );
  const optionsDiffer =
    unpricedOptions.allowFastMode !== pricedOptions.allowFastMode ||
    unpricedOptions.maxReasoningLevel !== pricedOptions.maxReasoningLevel;
  return {
    requestOptions: unpricedOptions,
    requiresModelPriceCheck: false,
    deferredPricedRequestOptions: optionsDiffer ? pricedOptions : undefined,
  };
}

function buildVirtualModelRouteSteps(
  virtualModelSteps: CachedVirtualModel["steps"],
  connections: CachedResolveContext["connections"],
  apiFormat: GatewayApiFormat,
): GatewayVirtualModelResolvedStep[] {
  const connectionById = new Map(
    connections.map((connection) => [connection.id, connection]),
  );
  const steps: GatewayVirtualModelResolvedStep[] = [];
  for (const step of virtualModelSteps) {
    const targets: GatewayVirtualModelResolvedTarget[] = [];
    for (const target of step.targets) {
      const connection = connectionById.get(target.connectionId);
      if (!connection) continue;
      if (
        !getServerVirtualModelTargetApiFormats({
          provider: connection.provider,
          modelId: target.model,
          catalogAvailable: false,
        }).includes(apiFormat)
      ) {
        continue;
      }
      targets.push({
        connection,
        providerModel: target.model,
        weight: target.weight,
        ...(target.config ? { requestConfig: target.config } : {}),
      });
    }
    if (targets.length > 0) {
      steps.push({ strategy: step.strategy, targets });
    }
  }
  return steps;
}

function parseAndNormalizeVirtualModelSteps(
  raw: unknown,
): CachedVirtualModel["steps"] | undefined {
  const steps = GatewayVirtualModelStoredStepsSchema.safeParse(raw).data;
  if (!steps) return undefined;
  return steps.map((step) => ({
    strategy: step.strategy,
    targets: step.targets.map((target) => ({
      connectionId: target.connectionId,
      model: target.model,
      weight: target.weight,
      ...(target.config && Object.keys(target.config).length > 0
        ? { config: target.config }
        : {}),
    })),
  }));
}

/** assertCanInvokeGateway denies the caller when its roles do not grant gateway:invoke on the organization: a key's stored roles, or the user's roles for a user key and for an OAuth token. */
async function assertCanInvokeGateway(
  prisma: PrismaClient,
  caller:
    | { id: string; scope: ApiKeyScope; userId: string | null }
    | { userId: string },
  organizationId: string,
) {
  const tenant = OrganizationId(organizationId);
  const allowed = authorize(
    {
      policies:
        "scope" in caller
          ? await getPoliciesForApiKey(prisma, {
              apiKeyId: caller.id,
              userId: caller.userId,
              scope: caller.scope,
            })
          : [await getPoliciesForUser(prisma, caller.userId)],
    },
    tenant,
    "gateway:invoke",
    tenant,
  ).success;
  if (!allowed) {
    throw new GatewayControlPlaneError(
      "scope" in caller
        ? "API key is not allowed to invoke the gateway"
        : "This user is not allowed to invoke the gateway",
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
  return GATEWAY_PROVIDER_NAMES.filter((provider) =>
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
