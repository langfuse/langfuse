import { withTimeout } from "@langfuse/shared";
import type { GatewayIngestionMode } from "@langfuse/shared/src/db";
import { decrypt } from "@langfuse/shared/encryption";
import {
  decryptAndParseExtraHeaders,
  decryptSecretHeaders,
  instrumentAsync,
  logger,
} from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";
import {
  createEs256JwtSigner,
  type Es256JwtSigner,
} from "@/src/server/utils/jwt";

import { GATEWAY_VIRTUAL_MODEL_NAMESPACE } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
import { getEffectiveGatewayIngestionMode } from "@/src/features/ai-gateway/fns/gatewayIngestionModePolicy";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { resolveGatewayRateLimits } from "@/src/features/ai-gateway/fns/resolveGatewayRateLimits";
import {
  type GatewayApiKeyAuthContext,
  type GatewayVirtualModelResolvedStep,
  getResolvedRequestSteps,
} from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { resolveGatewayJwtKeys } from "@/src/features/ai-gateway/server/auth/gatewayJwtKeys";
import { GATEWAY_INGESTION_TOKEN_TTL_SECONDS } from "@/src/features/ai-gateway/server/auth/ingestionTokenVerifier";
import { GatewayControlPlaneError as GatewayResolveError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { resolveCachedExternalGuardrail } from "@/src/features/ai-gateway/server/guardrails/externalGuardrailProviders";
import { resolveGatewayBedrockConnectionAuth } from "@/src/features/ai-gateway/server/provider/bedrock";
import {
  type GatewayApiFormat,
  type GatewayCachedGuardrails,
  type GatewayProviderId,
  type GatewayResolveConnection,
  type GatewayResolveGuardrails,
  type GatewayResolvePricing,
  type GatewayResolveResponse,
  type GatewayResolveResponseV1,
  type GatewayResolveResponseV2,
  type GatewayResolveSteps,
  type GatewayResolveTargetRequestConfig,
  type GatewayResolveVersion,
  getGatewayUpstream,
  getGatewayUpstreamSecret,
} from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayVirtualModelConfig } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import { findGatewayModelPricing } from "@/src/features/ai-gateway/server/resolve/gatewayModelPricing";

export { GatewayControlPlaneError as GatewayResolveError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";

const FALLBACK_CONNECTION_AUTH_TIMEOUT_MS = 3_500;

let cachedGatewayIngestionTokenSigner:
  | {
      privateKey: string;
      keyId: string;
      issuer: string;
      audience: string;
      signer: Es256JwtSigner;
    }
  | undefined;

function getGatewayIngestionTokenSigner() {
  const { privateKey, keyId } = resolveGatewayJwtKeys({
    privateKey: env.LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY,
    publicKey: env.LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY,
    keyId: env.LANGFUSE_AI_GATEWAY_JWT_KEY_ID,
  });
  if (!privateKey || !keyId) return undefined;

  const config = {
    privateKey,
    keyId,
    issuer: env.LANGFUSE_AI_GATEWAY_JWT_ISSUER,
    audience: env.LANGFUSE_AI_GATEWAY_JWT_AUDIENCE,
  };
  if (
    !cachedGatewayIngestionTokenSigner ||
    cachedGatewayIngestionTokenSigner.privateKey !== config.privateKey ||
    cachedGatewayIngestionTokenSigner.keyId !== config.keyId ||
    cachedGatewayIngestionTokenSigner.issuer !== config.issuer ||
    cachedGatewayIngestionTokenSigner.audience !== config.audience
  ) {
    cachedGatewayIngestionTokenSigner = {
      ...config,
      signer: createEs256JwtSigner(config),
    };
  }
  return cachedGatewayIngestionTokenSigner.signer;
}

export class GatewayResolveService {
  /**
   * Starts the pricing lookup(s) for `resolve`. It needs only the authenticated
   * context, so callers can run it in parallel with rate limiting for both
   * direct models and virtual model targets.
   */
  findPricing(
    context: GatewayApiKeyAuthContext,
  ): Promise<ReadonlyMap<string, GatewayResolvePricing>> {
    const { ingestionProjectId } = context;
    // Skip requests `resolve` rejects with 403 or 404, so a client looping on
    // an unroutable model cannot turn each rejection into a pricing query.
    if (
      !getIngestionMode(context) ||
      !context.connection ||
      getEnforcedSpendLimits(context).length === 0 ||
      !ingestionProjectId
    ) {
      return Promise.resolve(new Map());
    }
    const modelsToPrice = [
      ...new Set(
        getResolvedRequestSteps(context).flatMap((step) =>
          step.targets.map((target) => target.providerModel),
        ),
      ),
    ];
    if (modelsToPrice.length === 0) {
      return Promise.resolve(new Map());
    }
    const pricing = Promise.all(
      modelsToPrice.map(async (providerModel) => {
        const match = await findGatewayModelPricing({
          projectId: ingestionProjectId,
          providerModel,
        });
        return [providerModel, match] as const;
      }),
    ).then((entries) => new Map(entries));
    // A request rejected before `resolve` awaits this would otherwise leave
    // the rejection unhandled; `resolve` still rethrows it.
    pricing.catch(() => {});
    return pricing;
  }

  resolve(params: {
    context: GatewayApiKeyAuthContext;
    apiFormat: GatewayApiFormat;
    pricing:
      | ReturnType<GatewayResolveService["findPricing"]>
      | Promise<GatewayResolvePricing>;
    resolveVersion?: 1;
  }): Promise<GatewayResolveResponseV1>;
  resolve(params: {
    context: GatewayApiKeyAuthContext;
    apiFormat: GatewayApiFormat;
    pricing:
      | ReturnType<GatewayResolveService["findPricing"]>
      | Promise<GatewayResolvePricing>;
    resolveVersion: 2;
  }): Promise<GatewayResolveResponseV2>;
  resolve(params: {
    context: GatewayApiKeyAuthContext;
    apiFormat: GatewayApiFormat;
    pricing:
      | ReturnType<GatewayResolveService["findPricing"]>
      | Promise<GatewayResolvePricing>;
    resolveVersion: GatewayResolveVersion;
  }): Promise<GatewayResolveResponse>;
  async resolve(params: {
    context: GatewayApiKeyAuthContext;
    apiFormat: GatewayApiFormat;
    pricing:
      | ReturnType<GatewayResolveService["findPricing"]>
      | Promise<GatewayResolvePricing>;
    resolveVersion?: GatewayResolveVersion;
  }): Promise<GatewayResolveResponse> {
    return instrumentAsync({ name: "gateway-resolve" }, async (span) => {
      span.setAttribute(
        "langfuse.organization.id",
        params.context.organizationId,
      );
      const { context } = params;
      const { ingestionMode, ingestionProjectId, deliversToLangfuse } =
        requireGatewayIngestionConfig(context);
      if (!context.connection || !context.providerModel) {
        throw new GatewayResolveError(
          "No enabled gateway connection supports this API format",
          404,
        );
      }
      const spendLimits = getEnforcedSpendLimits(context);
      const steps = getResolvedRequestSteps(context);
      const [resolvedTarget, resolvedGuardrails] = await Promise.all([
        this.resolveTargetSteps({
          context,
          steps,
          virtualModel: context.virtualModelRoute
            ? {
                id: context.virtualModelRoute.id,
                slug: context.virtualModelRoute.slug,
              }
            : null,
          apiFormat: params.apiFormat,
          spendLimits,
          pricingPromise: params.pricing,
        }),
        resolveGuardrails(context.guardrails, context.organizationId),
      ]);
      const resolveVersion = params.resolveVersion ?? 1;
      const policySlug = resolvedTarget.virtualModel
        ? formatGatewayModelSlug(
            GATEWAY_VIRTUAL_MODEL_NAMESPACE,
            resolvedTarget.virtualModel.slug,
          )
        : formatGatewayModelSlug(
            resolvedTarget.primaryConnection.name,
            resolvedTarget.primaryConnection.provider_model,
          );
      // Rate limits run in every ingestion mode, including NONE (like guardrails).
      const rateLimits = resolveGatewayRateLimits({
        policies: context.rateLimitPolicies,
        policySlug,
        apiKeyId: context.apiKeyId,
        userId: context.userId,
        userGroupIds: context.userGroups.map((group) => group.id),
        connectionId: resolvedTarget.primaryConnection.id,
        providerModel: resolvedTarget.primaryConnection.provider_model,
        virtualModelId: resolvedTarget.virtualModel?.id ?? null,
      });
      const base = {
        attribution: {
          ...buildGatewayResolveBaseAttribution(context, ingestionProjectId),
          provider_connection_id: resolvedTarget.primaryConnection.id,
        },
        ...buildGatewayResolveIngestionPayload({
          organizationId: context.organizationId,
          ingestionMode,
          ingestionProjectId,
          deliversToLangfuse,
        }),
        spend_limits: spendLimits,
        rate_limits: rateLimits,
        ...resolvedGuardrails,
        request_limits: {
          allow_fast_mode: context.requestOptions.allowFastMode,
          max_reasoning_level: context.requestOptions.maxReasoningLevel,
        },
      };
      if (resolveVersion === 2) {
        return {
          version: 2 as const,
          ...base,
          steps: resolvedTarget.steps,
          ...(resolvedTarget.virtualModel
            ? { virtual_model: resolvedTarget.virtualModel }
            : {}),
        };
      }
      return {
        version: 1 as const,
        connection: resolvedTarget.primaryConnection,
        ...base,
        pricing: resolvedTarget.primaryPricing,
      };
    });
  }

  private async resolveConnectionBase(params: {
    organizationId: string;
    connection: NonNullable<GatewayApiKeyAuthContext["connection"]>;
    apiFormat: GatewayApiFormat;
  }): Promise<Omit<GatewayResolveConnection, "provider_model">> {
    const { connection, apiFormat } = params;
    const decryptedCredential = decrypt(connection.encryptedCredential);
    const upstream = getGatewayUpstream({
      provider: connection.provider,
      apiFormat,
      config: connection.config,
      baseURL: connection.baseURL,
      credential: decryptedCredential,
    });
    const auth = await this.resolveConnectionAuth({
      organizationId: params.organizationId,
      connectionId: connection.id,
      provider: connection.provider,
      config: connection.config,
      baseURL: connection.baseURL,
      credential: decryptedCredential,
      externalId: connection.externalId,
      authType: upstream.authType,
    });
    return {
      id: connection.id,
      name: connection.name,
      provider: connection.provider.toLowerCase() as GatewayProviderId,
      api_format: apiFormat,
      base_url: upstream.baseUrl,
      extra_headers: decryptAndParseExtraHeaders(connection.extraHeaders) ?? {},
      auth,
    };
  }

  private async resolveTargetSteps(params: {
    context: GatewayApiKeyAuthContext;
    steps: GatewayVirtualModelResolvedStep[];
    virtualModel: { id: string; slug: string } | null;
    apiFormat: GatewayApiFormat;
    spendLimits: GatewayResolveResponse["spend_limits"];
    pricingPromise:
      | ReturnType<GatewayResolveService["findPricing"]>
      | Promise<GatewayResolvePricing>;
  }): Promise<{
    virtualModel: { id: string; slug: string } | null;
    steps: GatewayResolveSteps;
    primaryConnection: GatewayResolveConnection;
    primaryPricing: GatewayResolvePricing;
  }> {
    const {
      context,
      steps: routeSteps,
      virtualModel,
      apiFormat,
      spendLimits,
    } = params;
    const uniqueConnections = new Map<
      string,
      NonNullable<GatewayApiKeyAuthContext["connection"]>
    >();
    for (const step of routeSteps) {
      for (const target of step.targets) {
        uniqueConnections.set(target.connection.id, target.connection);
      }
    }

    const primaryConnectionIds = new Set(
      (routeSteps[0]?.targets ?? []).map((target) => target.connection.id),
    );
    const settledConnectionsPromise = Promise.allSettled(
      [...uniqueConnections.values()].map(async (connection) => {
        const resolveBase = this.resolveConnectionBase({
          organizationId: context.organizationId,
          connection,
          apiFormat,
        });
        // Bound non-primary fallback credential exchanges so a hanging fallback
        // token endpoint (Vertex/Bedrock-IAM/Azure) cannot stall a healthy primary
        // past the gateway's 5s /resolve timeout.
        const resolved =
          virtualModel && !primaryConnectionIds.has(connection.id)
            ? await withTimeout(
                resolveBase,
                FALLBACK_CONNECTION_AUTH_TIMEOUT_MS,
                `Fallback connection auth timed out after ${FALLBACK_CONNECTION_AUTH_TIMEOUT_MS}ms`,
              )
            : await resolveBase;
        return [connection.id, resolved] as const;
      }),
    );

    const needsPricing =
      spendLimits.length > 0 && Boolean(context.ingestionProjectId);

    const [settledConnections, prefetchedPricing] = await Promise.all([
      settledConnectionsPromise,
      params.pricingPromise,
    ]);
    const pricingByModel: ReadonlyMap<string, GatewayResolvePricing> =
      prefetchedPricing instanceof Map
        ? prefetchedPricing
        : new Map([
            [routeSteps[0]!.targets[0]!.providerModel, prefetchedPricing],
          ]);
    const connectionById = new Map<
      string,
      Omit<GatewayResolveConnection, "provider_model">
    >();
    let firstAuthError: unknown;
    for (const outcome of settledConnections) {
      if (outcome.status === "fulfilled") {
        const [id, resolved] = outcome.value;
        connectionById.set(id, resolved);
      } else {
        if (firstAuthError === undefined) {
          firstAuthError = outcome.reason;
        }
        if (virtualModel) {
          logger.warn(
            "Skipping virtual model target whose connection auth failed",
            {
              organizationId: context.organizationId,
              virtualModelId: virtualModel.id,
              error:
                outcome.reason instanceof Error
                  ? outcome.reason.message
                  : String(outcome.reason),
            },
          );
        }
      }
    }

    const allSteps: GatewayResolveSteps = routeSteps
      .map((step) => ({
        strategy: step.strategy,
        targets: step.targets.flatMap((target) => {
          const baseConnection = connectionById.get(target.connection.id);
          if (!baseConnection) return [];
          const requestConfig = toWireTargetRequestConfig(target.requestConfig);
          return [
            {
              connection: {
                ...baseConnection,
                provider_model: target.providerModel,
              },
              pricing: pricingByModel.get(target.providerModel) ?? null,
              weight: target.weight,
              ...(requestConfig ? { request_config: requestConfig } : {}),
            },
          ];
        }),
      }))
      .filter((step) => step.targets.length > 0);

    if (allSteps.length === 0) {
      if (firstAuthError instanceof Error) {
        throw firstAuthError;
      }
      throw new GatewayResolveError(
        "The connection's credential could not be exchanged for an access token",
        503,
      );
    }

    const steps = needsPricing
      ? allSteps
          .map((step) => ({
            ...step,
            targets: step.targets.filter((target) => {
              const connection = uniqueConnections.get(target.connection.id);
              const reportsBilled = connection
                ? providerReportsBilledCost(connection.provider)
                : false;
              const hasPricing = Boolean(
                target.pricing?.tiers.some(
                  (tier) => Object.keys(tier.prices).length > 0,
                ),
              );
              return reportsBilled || hasPricing;
            }),
          }))
          .filter((step) => step.targets.length > 0)
      : allSteps;

    if (steps.length === 0) {
      const firstStep = allSteps[0]!;
      const unpricedTarget = firstStep.targets[0]!;
      return {
        virtualModel,
        steps: [
          {
            strategy: firstStep.strategy,
            targets: [{ ...unpricedTarget, pricing: null }],
          },
        ],
        primaryConnection: unpricedTarget.connection,
        primaryPricing: null,
      };
    }

    const firstTarget = steps[0]!.targets[0]!;
    return {
      virtualModel,
      steps,
      primaryConnection: firstTarget.connection,
      primaryPricing: firstTarget.pricing,
    };
  }

  // Vertex AI, Bedrock IAM role, and Azure Entra ID connections exchange
  // credentials on cache misses. A revoked credential and an upstream outage
  // both fail here, and the gateway reports either as unavailable rather than
  // blaming the caller's key.
  private async resolveConnectionAuth(params: {
    organizationId: string;
    connectionId: string;
    provider: Parameters<typeof getGatewayUpstreamSecret>[0]["provider"];
    config: unknown;
    baseURL: string | null;
    credential: string;
    externalId: string | null;
    authType: "bearer" | "x-api-key";
  }): Promise<GatewayResolveConnection["auth"]> {
    try {
      if (params.provider === "BEDROCK") {
        const sigv4Auth = await resolveGatewayBedrockConnectionAuth(params);
        if (sigv4Auth) return sigv4Auth;
      }
      const secret = await getGatewayUpstreamSecret({
        provider: params.provider,
        credential: params.credential,
        baseURL: params.baseURL,
      });
      return params.authType === "bearer"
        ? ({ type: "Bearer", token: secret } as const)
        : ({
            type: "x-api-key",
            header: "x-api-key",
            value: secret,
          } as const);
    } catch (error) {
      if (
        params.provider !== "VERTEX" &&
        params.provider !== "BEDROCK" &&
        params.provider !== "AZURE"
      ) {
        throw error;
      }
      logger.warn("Gateway connection credential exchange failed", {
        connectionId: params.connectionId,
        provider: params.provider,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new GatewayResolveError(
        "The connection's credential could not be exchanged for an access token",
        503,
      );
    }
  }
}

export function buildGatewayResolveBaseAttribution(
  context: Pick<
    GatewayApiKeyAuthContext,
    | "organizationId"
    | "apiKeyId"
    | "userId"
    | "apiKeyName"
    | "userName"
    | "userEmail"
    | "userGroups"
    | "keyMetadata"
  >,
  ingestionProjectId: string | null,
) {
  return {
    organization_id: context.organizationId,
    project_id: ingestionProjectId,
    key_id: context.apiKeyId,
    user_id: context.userId,
    key_name: context.apiKeyName,
    user_name: context.userName,
    user_email: context.userEmail,
    user_groups: context.userGroups,
    key_metadata: context.keyMetadata,
  };
}

export function buildGatewayResolveIngestionPayload(params: {
  organizationId: string;
  ingestionMode: GatewayIngestionMode;
  ingestionProjectId: string | null;
  deliversToLangfuse: boolean;
}) {
  return {
    ingestion_mode:
      params.ingestionMode.toLowerCase() as GatewayResolveResponse["ingestion_mode"],
    ingestion:
      params.deliversToLangfuse && params.ingestionProjectId
        ? createGatewayIngestionGrant({
            mode: params.ingestionMode,
            organizationId: params.organizationId,
            projectId: params.ingestionProjectId,
          })
        : null,
  };
}

function createGatewayIngestionGrant(params: {
  mode: GatewayIngestionMode;
  organizationId: string;
  projectId: string;
}) {
  const signer = getGatewayIngestionTokenSigner();
  if (!signer) {
    throw new GatewayResolveError(
      "Gateway ingestion signing is not configured",
      503,
    );
  }
  return {
    access_token: signer.sign({
      expiresInSeconds: GATEWAY_INGESTION_TOKEN_TTL_SECONDS,
      claims: {
        version: 1,
        organization_id: params.organizationId,
        project_id: params.projectId,
        ingestion_mode:
          params.mode.toLowerCase() as GatewayResolveResponse["ingestion_mode"],
        scope: "gateway-ingest",
      },
    }),
    token_type: "Bearer" as const,
    expires_at:
      Math.floor(Date.now() / 1000) + GATEWAY_INGESTION_TOKEN_TTL_SECONDS,
  };
}

function toWireTargetRequestConfig(
  config: GatewayVirtualModelConfig | undefined,
): GatewayResolveTargetRequestConfig | undefined {
  if (!config) return undefined;
  let wireHeaders: GatewayResolveTargetRequestConfig["headers"];
  if (config.headers) {
    const decryptedSet = config.headers.set
      ? decryptSecretHeaders(config.headers.set)
      : undefined;
    const flatSetEntries = decryptedSet
      ? Object.entries(decryptedSet).map(
          ([name, headerObj]) => [name, headerObj.value] as const,
        )
      : [];
    const set =
      flatSetEntries.length > 0
        ? Object.fromEntries(flatSetEntries)
        : undefined;
    const remove =
      config.headers.remove && config.headers.remove.length > 0
        ? config.headers.remove
        : undefined;
    if (set || remove) {
      wireHeaders = {
        ...(set ? { set } : {}),
        ...(remove ? { remove } : {}),
      };
    }
  }
  const wire: GatewayResolveTargetRequestConfig = {
    ...(config.overrideParams
      ? { override_params: config.overrideParams }
      : {}),
    ...(config.dropParams ? { drop_params: config.dropParams } : {}),
    ...(config.timeoutMs !== undefined ? { timeout_ms: config.timeoutMs } : {}),
    ...(config.retries !== undefined && config.retries > 0
      ? { retries: config.retries }
      : {}),
    ...(wireHeaders ? { headers: wireHeaders } : {}),
  };
  return Object.keys(wire).length > 0 ? wire : undefined;
}

// Applied after the resolve cache, so an entry cached as NONE still captures
// on Cloud.
function getIngestionMode(
  context: Pick<GatewayApiKeyAuthContext, "ingestionMode">,
) {
  return (
    context.ingestionMode &&
    getEffectiveGatewayIngestionMode(context.ingestionMode)
  );
}

export function requireGatewayIngestionConfig(
  context: Pick<
    GatewayApiKeyAuthContext,
    "ingestionMode" | "ingestionProjectId"
  >,
) {
  const ingestionMode = getIngestionMode(context);
  const { ingestionProjectId } = context;
  // NONE mode delivers nothing to Langfuse, so it needs neither an
  // ingestion project nor ingestion signing keys.
  const deliversToLangfuse = ingestionMode !== "NONE";
  if (!ingestionMode || (deliversToLangfuse && !ingestionProjectId)) {
    throw new GatewayResolveError(
      "Gateway ingestion project is unavailable",
      403,
    );
  }
  return { ingestionMode, ingestionProjectId, deliversToLangfuse };
}

// NONE mode records no spend, so it enforces no limits.
function getEnforcedSpendLimits(context: GatewayApiKeyAuthContext) {
  return getIngestionMode(context) === "NONE" ? [] : context.spendLimits;
}

function toInputWireScope(
  scope: GatewayCachedGuardrails[number]["scope"],
): "last_turn" | "entire_input" | null {
  switch (scope ?? "last_turn") {
    case "last_turn":
    case "last_turn_and_output":
      return "last_turn";
    case "entire_input":
    case "entire_input_and_output":
      return "entire_input";
    case "output":
      return null;
  }
}

function cachedScopeChecksOutput(
  scope: GatewayCachedGuardrails[number]["scope"],
): boolean {
  return (
    scope === "output" ||
    scope === "last_turn_and_output" ||
    scope === "entire_input_and_output"
  );
}

async function resolveGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
): Promise<{
  guardrails: GatewayResolveGuardrails;
  response_guardrails: GatewayResolveGuardrails;
}> {
  const resolvedList = await Promise.all(
    cached.map((guardrail) => resolveGuardrail(guardrail, organizationId)),
  );
  const guardrails: GatewayResolveGuardrails = [];
  const response_guardrails: GatewayResolveGuardrails = [];
  for (let index = 0; index < cached.length; index++) {
    const guardrail = cached[index]!;
    const resolved = resolvedList[index]!;
    const inputScope = toInputWireScope(guardrail.scope);
    if (inputScope !== null) {
      guardrails.push({ ...resolved, scope: inputScope });
    }
    if (cachedScopeChecksOutput(guardrail.scope)) {
      response_guardrails.push(resolved);
    }
  }
  return { guardrails, response_guardrails };
}

async function resolveGuardrail(
  guardrail: GatewayCachedGuardrails[number],
  organizationId: string,
): Promise<GatewayResolveGuardrails[number]> {
  if (guardrail.type === "regex" || guardrail.type === "fail_closed") {
    const { scope: _, ...wire } = guardrail;
    return wire;
  }
  try {
    return await resolveCachedExternalGuardrail(guardrail, organizationId);
  } catch (error) {
    logger.error(
      "External guardrail credential could not be resolved; failing closed",
      {
        guardrailId: guardrail.id,
        organizationId,
        error: error instanceof Error ? error.message : String(error),
      },
    );
    return {
      id: guardrail.id,
      name: guardrail.name,
      type: "fail_closed" as const,
      action: guardrail.action,
      patterns: [] as [],
    };
  }
}
