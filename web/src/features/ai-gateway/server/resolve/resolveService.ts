import type { GatewayIngestionMode } from "@langfuse/shared/src/db";
import { parseBedrockIamRole } from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import {
  decryptAndParseExtraHeaders,
  instrumentAsync,
  logger,
} from "@langfuse/shared/src/server";

import { env } from "@/src/env.mjs";
import {
  createEs256JwtSigner,
  type Es256JwtSigner,
} from "@/src/server/utils/jwt";

import { getEffectiveGatewayIngestionMode } from "@/src/features/ai-gateway/fns/gatewayIngestionModePolicy";
import type { GatewayApiKeyAuthContext } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { resolveGatewayJwtKeys } from "@/src/features/ai-gateway/server/auth/gatewayJwtKeys";
import { GATEWAY_INGESTION_TOKEN_TTL_SECONDS } from "@/src/features/ai-gateway/server/auth/ingestionTokenVerifier";
import { GatewayControlPlaneError as GatewayResolveError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";
import { decodeCachedExternalCredential } from "@/src/features/ai-gateway/server/guardrails/externalGuardrailProviders";
import {
  assumeGatewayBedrockRoleCredentials,
  GatewayBedrockConfigSchema,
  toGatewayResolveSigV4Auth,
} from "@/src/features/ai-gateway/server/provider/bedrock";
import {
  type GatewayApiFormat,
  type GatewayCachedGuardrails,
  type GatewayProviderId,
  type GatewayResolveGuardrails,
  type GatewayResolveResponse,
  getGatewayUpstream,
  getGatewayUpstreamSecret,
} from "@/src/features/ai-gateway/server/provider/registry";
import { findGatewayModelPricing } from "@/src/features/ai-gateway/server/resolve/gatewayModelPricing";

export { GatewayControlPlaneError as GatewayResolveError } from "@/src/features/ai-gateway/server/gatewayControlPlaneError";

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
   * Starts the pricing lookup for `resolve`. It needs only the authenticated
   * context, so callers can run it while they rate-limit the request.
   */
  findPricing(
    context: GatewayApiKeyAuthContext,
  ): Promise<GatewayResolveResponse["pricing"]> {
    const { ingestionProjectId, providerModel } = context;
    // Skip requests `resolve` rejects with 403 or 404, so a client looping on
    // an unroutable model cannot turn each rejection into a pricing query.
    if (
      !getIngestionMode(context) ||
      !context.connection ||
      getEnforcedSpendLimits(context).length === 0 ||
      !ingestionProjectId ||
      !providerModel
    ) {
      return Promise.resolve(null);
    }
    const pricing = findGatewayModelPricing({
      projectId: ingestionProjectId,
      providerModel,
    });
    // A request rejected before `resolve` awaits this would otherwise leave
    // the rejection unhandled; `resolve` still rethrows it.
    pricing.catch(() => {});
    return pricing;
  }

  async resolve(params: {
    context: GatewayApiKeyAuthContext;
    apiFormat: GatewayApiFormat;
    pricing: ReturnType<GatewayResolveService["findPricing"]>;
  }): Promise<GatewayResolveResponse> {
    return instrumentAsync({ name: "gateway-resolve" }, async (span) => {
      span.setAttribute(
        "langfuse.organization.id",
        params.context.organizationId,
      );
      const { context } = params;
      const { ingestionProjectId } = context;
      const ingestionMode = getIngestionMode(context);
      // NONE mode delivers nothing to Langfuse, so it needs neither an
      // ingestion project nor ingestion signing keys.
      const deliversToLangfuse = ingestionMode !== "NONE";

      if (!ingestionMode || (deliversToLangfuse && !ingestionProjectId)) {
        throw new GatewayResolveError(
          "Gateway ingestion project is unavailable",
          403,
        );
      }
      if (!context.connection || !context.providerModel) {
        throw new GatewayResolveError(
          "No enabled gateway connection supports this API format",
          404,
        );
      }
      const decryptedCredential = decrypt(
        context.connection.encryptedCredential,
      );
      const upstream = getGatewayUpstream({
        provider: context.connection.provider,
        apiFormat: params.apiFormat,
        config: context.connection.config,
        baseURL: context.connection.baseURL,
        credential: decryptedCredential,
      });
      const spendLimits = getEnforcedSpendLimits(context);
      const [pricing, connectionAuth, resolvedGuardrails] = await Promise.all([
        params.pricing,
        this.resolveConnectionAuth({
          organizationId: context.organizationId,
          connectionId: context.connection.id,
          provider: context.connection.provider,
          config: context.connection.config,
          credential: decryptedCredential,
          externalId: context.connection.externalId,
          authType: upstream.authType,
        }),
        resolveGuardrails(context.guardrails, context.organizationId),
      ]);
      return {
        version: 1 as const,
        connection: {
          id: context.connection.id,
          name: context.connection.name,
          provider:
            context.connection.provider.toLowerCase() as GatewayProviderId,
          provider_model: context.providerModel,
          api_format: params.apiFormat,
          base_url: upstream.baseUrl,
          extra_headers:
            decryptAndParseExtraHeaders(context.connection.extraHeaders) ?? {},
          auth: connectionAuth,
        },
        attribution: {
          organization_id: context.organizationId,
          project_id: ingestionProjectId,
          key_id: context.apiKeyId,
          user_id: context.userId,
          key_name: context.apiKeyName,
          user_name: context.userName,
          user_email: context.userEmail,
          key_metadata: context.keyMetadata,
          provider_connection_id: context.connection.id,
        },
        ingestion_mode:
          ingestionMode.toLowerCase() as GatewayResolveResponse["ingestion_mode"],
        ingestion:
          deliversToLangfuse && ingestionProjectId
            ? this.createIngestionResponse({
                mode: ingestionMode,
                organizationId: context.organizationId,
                projectId: ingestionProjectId,
              })
            : null,
        spend_limits: spendLimits,
        ...resolvedGuardrails,
        pricing,
      };
    });
  }

  // Vertex AI and Bedrock IAM role connections exchange credentials on cache
  // misses. A revoked key/role and an upstream outage both fail here, and the
  // gateway reports either as unavailable rather than blaming the caller's key.
  private async resolveConnectionAuth(params: {
    organizationId: string;
    connectionId: string;
    provider: Parameters<typeof getGatewayUpstreamSecret>[0]["provider"];
    config: unknown;
    credential: string;
    externalId: string | null;
    authType: "bearer" | "x-api-key";
  }): Promise<GatewayResolveResponse["connection"]["auth"]> {
    if (params.provider === "BEDROCK") {
      const iamRole = parseBedrockIamRole(params.credential);
      if (iamRole) {
        try {
          if (!params.externalId) {
            throw new Error("Bedrock IAM role connection has no external ID");
          }
          const { region } = GatewayBedrockConfigSchema.parse(params.config);
          const credentials = await assumeGatewayBedrockRoleCredentials({
            organizationId: params.organizationId,
            roleArn: iamRole.roleArn,
            externalId: params.externalId,
            scope: "invoke",
          });
          return toGatewayResolveSigV4Auth({ credentials, region });
        } catch (error) {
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

    try {
      const secret = await getGatewayUpstreamSecret({
        provider: params.provider,
        credential: params.credential,
      });
      return params.authType === "bearer"
        ? ({ type: "Bearer", token: secret } as const)
        : ({
            type: "x-api-key",
            header: "x-api-key",
            value: secret,
          } as const);
    } catch (error) {
      if (params.provider !== "VERTEX") throw error;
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

  private createIngestionResponse(params: {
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
}

// Applied after the resolve cache, so an entry cached as NONE still captures
// on Cloud.
function getIngestionMode(context: GatewayApiKeyAuthContext) {
  return (
    context.ingestionMode &&
    getEffectiveGatewayIngestionMode(context.ingestionMode)
  );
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
  if (guardrail.type === "regex") {
    const { scope: _, ...wire } = guardrail;
    return wire;
  }
  if (guardrail.type === "fail_closed") {
    const { scope: _, ...wire } = guardrail;
    return wire;
  }
  try {
    if (guardrail.type === "bedrock") {
      const {
        scope: _,
        encrypted_credential,
        encrypted_external_id,
        ...fields
      } = guardrail;
      const decrypted = decrypt(encrypted_credential);
      const iamRole = parseBedrockIamRole(decrypted);
      if (iamRole) {
        if (!encrypted_external_id) {
          throw new Error("Bedrock IAM role guardrail has no external ID");
        }
        const credentials = await assumeGatewayBedrockRoleCredentials({
          organizationId,
          roleArn: iamRole.roleArn,
          externalId: encrypted_external_id,
          scope: "guardrail",
        });
        return {
          ...fields,
          patterns: [] as [],
          auth: toGatewayResolveSigV4Auth({
            credentials,
            region: guardrail.region,
          }),
        };
      }
      return {
        ...fields,
        patterns: [] as [],
        api_key: decodeCachedExternalCredential("bedrock", decrypted),
      };
    }
    const { scope: _, encrypted_credential, ...fields } = guardrail;
    return {
      ...fields,
      patterns: [] as [],
      api_key: decodeCachedExternalCredential(
        guardrail.type,
        decrypt(encrypted_credential),
      ),
    };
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
