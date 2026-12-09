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
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { matchesGatewayModelPatterns } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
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

export type GatewayApiKeyAuthContext = Omit<
  CachedResolveContext,
  "connections"
> & {
  connection: CachedResolveContext["connections"][number] | null;
  providerModel: string | null;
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
      assertCanInvokeGateway(
        this.prisma,
        apiKey ?? { userId: oauthToken!.userId },
        organizationId,
      ),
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
